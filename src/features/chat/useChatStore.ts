import { create } from 'zustand';
import { buildContext } from '@/core/context-builder/build';
import { applyMacros } from '@/core/context-builder/macros';
import { countTokens } from '@/core/tokenizer';
import { executeTool, toolSpecs } from '@/core/tools';
import { db } from '@/db/schema';
import { useSettings } from '@/features/settings/useSettings';
import { useToast } from '@/features/nav/useToast';
import { t } from '@/i18n';
import { holdAwake, releaseAwake } from '@/lib/keepAwake';
import { nextShown, safeSlice } from '@/lib/smooth';
import { parseNoxeCommand, type NoxeCommand } from '@/core/memory';
import { pickSpeaker, roundOrder, type GMsg } from '@/core/group';
import { executeNoxeCommand, scheduleMemoryUpdate } from '@/features/memory/service';
import { setGenActive } from '@/lib/genState';
import { isReady, transportFor } from '@/lib/transport';
import { uid } from '@/lib/uid';
import { effectiveCaps } from '@/providers/capabilities';
import { ChatError, SESSION_EXPIRED_TEXT, sessionExpired, toChatError } from '@/providers/openai-compat/errors';
import { useAccount } from '@/lib/account';
import { toApiMessages } from '@/providers/openai-compat/messages';
import { streamChat, type StreamResult, type StreamStatus } from '@/providers/openai-compat/stream';
import type { ApiMessage } from '@/providers/openai-compat/types';
import type { CharacterRecord, Chat, Role, ToolStep, Usage, Variant } from '@/types';
import { emptyCtx, loadCtx, makeBuildInput, type ChatCtx, type Item } from './context';

export type GenStatus = StreamStatus | { kind: 'tool'; name: string } | null;

interface ChatState {
  chat: Chat | null;
  items: Item[];
  ctx: ChatCtx;
  speakerId?: string;
  generating: boolean;
  status: GenStatus;
  lastUsage?: Usage;
  init: () => Promise<void>;
  openChat: (id: string) => Promise<void>;
  newChat: () => Promise<void>;
  startChat: (characterIds: string[]) => Promise<void>;
  ensureChat: () => Promise<Chat>;
  updateChat: (patch: Partial<Chat>) => Promise<void>;
  deleteChat: (id: string) => Promise<void>;
  reloadCtx: () => Promise<void>;
  setSpeaker: (id: string) => void;
  send: (text: string, images?: string[]) => Promise<void>;
  reply: () => Promise<void>;
  /** «Круг»: каждый персонаж чата отвечает по одному разу (групповой RP). */
  round: () => Promise<void>;
  regenerate: (messageId: string) => Promise<void>;
  swipe: (messageId: string, dir: -1 | 1) => Promise<void>;
  editMessage: (messageId: string, text: string, mode: 'replace' | 'new') => Promise<void>;
  deleteMessage: (messageId: string) => Promise<void>;
  branchFrom: (messageId: string) => Promise<void>;
  stop: () => void;
}

let controller: AbortController | null = null;
/** Синхронная блокировка: `generating` в сторе выставляется только после нескольких await, и двойной тап
 *  по «свайпу» успевал запустить две генерации на одно сообщение (общие controller/target затирали друг друга). */
let lock = false;
/** «Стоп» во время круга останавливает и текущую реплику, и оставшиеся. */
let roundStop = false;
let clock = 0;
const tick = () => (clock = Math.max(Date.now(), clock + 1));

function makeItem(
  chatId: string,
  role: Role,
  content: string,
  kind: Item['message']['kind'] = 'normal',
  characterId?: string,
): Item {
  const messageId = uid();
  const variantId = uid();
  const message = { id: messageId, chatId, role, kind, characterId, activeVariantId: variantId, createdAt: tick() };
  const variant: Variant = { id: variantId, messageId, content, createdAt: tick() };
  return { message, variant, siblings: [variant] };
}

/** Пересобирает Item после изменения списка вариантов / активного варианта. */
function itemWith(it: Item, siblings: Variant[], activeId: string): Item {
  const variant = siblings.find((v) => v.id === activeId) ?? siblings[siblings.length - 1]!;
  return { message: { ...it.message, activeVariantId: variant.id }, variant, siblings };
}

async function persist(...items: Item[]) {
  if (!items.length) return;
  await db.transaction('rw', db.messages, db.variants, async () => {
    await db.messages.bulkPut(items.map((i) => i.message));
    await db.variants.bulkPut(items.flatMap((i) => i.siblings));
  });
}

async function loadItems(chatId: string): Promise<Item[]> {
  const messages = (await db.messages.where('chatId').equals(chatId).sortBy('createdAt')).filter((m) => !m.deletedAt);
  if (!messages.length) return [];
  const all = await db.variants.where('messageId').anyOf(messages.map((m) => m.id)).toArray();
  const byMessage = new Map<string, Variant[]>();
  for (const v of all) {
    const arr = byMessage.get(v.messageId) ?? [];
    arr.push(v);
    byMessage.set(v.messageId, arr);
  }
  return messages.flatMap((message) => {
    const siblings = (byMessage.get(message.id) ?? []).sort((a, b) => a.createdAt - b.createdAt);
    const variant = siblings.find((v) => v.id === message.activeVariantId) ?? siblings[siblings.length - 1];
    return variant ? [{ message, variant, siblings }] : [];
  });
}

const stripSpeaker = (text: string, name?: string) =>
  name && text.startsWith(`${name}:`) ? text.slice(name.length + 1).trimStart() : text;

export const useChatStore = create<ChatState>((set, get) => {
  const patchVariant = (id: string, patch: Partial<Variant>) =>
    set((s) => ({
      items: s.items.map((it) => {
        if (!it.siblings.some((v) => v.id === id)) return it;
        const siblings = it.siblings.map((v) => (v.id === id ? { ...v, ...patch } : v));
        return itemWith(it, siblings, it.message.activeVariantId);
      }),
    }));

  // Плавный вывод: сеть отдаёт текст кусками, а на экран он «подтекает» равномерно, по кадрам (см. lib/smooth).
  let target = { id: '', text: '' };
  let shownLen = 0;
  let raf = 0;
  let lastFrame = 0;
  const frame = (now: number) => {
    raf = 0;
    const dt = lastFrame ? now - lastFrame : 16;
    lastFrame = now;
    shownLen = nextShown(shownLen, target.text.length, dt);
    patchVariant(target.id, { content: safeSlice(target.text, shownLen) });
    if (shownLen < target.text.length) raf = requestAnimationFrame(frame);
    else lastFrame = 0;
  };
  const queueContent = (id: string, content: string) => {
    if (target.id !== id) shownLen = 0;
    target = { id, text: content };
    shownLen = Math.min(shownLen, content.length); // текст мог стать короче (повтор после обрыва)
    if (!raf) raf = requestAnimationFrame(frame);
  };
  const flushContent = () => {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    lastFrame = 0;
    if (target.id) {
      shownLen = target.text.length;
      patchVariant(target.id, { content: target.text });
    }
  };
  /** Даёт экрану доиграть «хвост» текста (не дольше 1.5 с и не в фоне, где кадры не рисуются), затем показывает всё. */
  const drainContent = () =>
    new Promise<void>((resolve) => {
      const started = Date.now();
      const check = () => {
        const done = shownLen >= target.text.length;
        if (done || document.hidden || Date.now() - started > 1500) {
          flushContent();
          resolve();
        } else setTimeout(check, 40);
      };
      check();
    });

  const pushError = async (chatId: string, text: string, retryOf?: string) => {
    const item = makeItem(chatId, 'system', text, 'error');
    if (retryOf) item.message.retryOf = retryOf;
    await persist(item);
    set((s) => ({ items: [...s.items, item] }));
  };

  const createChat = async (characterIds: string[] = []): Promise<Chat> => {
    const s = useSettings.getState().settings;
    const names = (await db.characters.bulkGet(characterIds)).flatMap((c) => (c ? [c.name] : []));
    const chat: Chat = {
      id: uid(),
      title: names.join(', ') || 'Новый чат',
      characterIds,
      personaId: s.defaultPersonaId || undefined,
      updatedAt: Date.now(),
    };
    await db.chats.put(chat);
    set({ chat, items: [], ctx: await loadCtx(chat), speakerId: characterIds[0] });
    return chat;
  };

  /** Убирает вариант, который не удалось сгенерировать (пустой ответ). */
  const discardVariant = async (messageId: string, variantId: string, fallbackId?: string) => {
    const it = get().items.find((i) => i.message.id === messageId);
    if (!it) return;
    await db.variants.delete(variantId);
    const rest = it.siblings.filter((v) => v.id !== variantId);
    if (!rest.length) {
      await db.messages.delete(messageId);
      set((s) => ({ items: s.items.filter((i) => i.message.id !== messageId) }));
      return;
    }
    const active = rest.find((v) => v.id === fallbackId) ?? rest[rest.length - 1]!;
    await db.messages.update(messageId, { activeVariantId: active.id });
    set((s) => ({ items: s.items.map((i) => (i.message.id === messageId ? itemWith(i, rest, active.id) : i)) }));
  };

  /** Один запрос к модели с циклом tool calling. Результат пишется в уже созданный (пустой) вариант. */
  const runGeneration = async (p: {
    chat: Chat;
    ctx: ChatCtx;
    speaker?: CharacterRecord;
    history: Item[];
    messageId: string;
    variantId: string;
    group: boolean;
    fallbackId?: string;
    /** Генерация — это перегенерация этого сообщения: «Повторить» после ошибки создаст ещё один вариант. */
    regenOf?: string;
  }) => {
    const s = useSettings.getState().settings;
    const caps = effectiveCaps(s.model, s.capsOverride);
    const built = buildContext(
      makeBuildInput({ settings: s, chat: p.chat, ctx: p.ctx, items: p.history, speakerId: p.speaker?.id }),
    );
    const preset = p.ctx.preset;
    const params = {
      temperature: preset?.params.temperature ?? s.temperature,
      topP: preset?.params.topP,
      maxTokens: preset?.params.maxTokens,
    };
    const enabled = s.toolsEnabled && caps.supportsTools ? s.enabledTools : [];
    const specs = toolSpecs(enabled);
    const api: ApiMessage[] = toApiMessages(built.messages, caps.supportsVision);

    controller = new AbortController();
    const signal = controller.signal;
    setGenActive(true);
    set({ generating: true, status: { kind: 'connecting' } });
    target = { id: '', text: '' };
    shownLen = 0;

    // iPhone усыпляет свёрнутую страницу и может оборвать соединение. Запоминаем, что страницу сворачивали,
    // и если ответ оборвался — тихо запрашиваем его заново, а не показываем ошибку.
    let wasHidden = document.visibilityState === 'hidden';
    const onVis = () => {
      if (document.visibilityState === 'hidden') wasHidden = true;
    };
    document.addEventListener('visibilitychange', onVis);
    holdAwake(); // пока генерируется, экран не гаснет
    let lastSave = 0;

    let shown = '';
    let prefix = '';
    const steps: ToolStep[] = [];
    let usage: Usage | undefined;
    let failure: ChatError | undefined;
    const addUsage = (u?: Usage) => {
      if (u)
        usage = {
          promptTokens: (usage?.promptTokens ?? 0) + u.promptTokens,
          completionTokens: (usage?.completionTokens ?? 0) + u.completionTokens,
        };
    };

    try {
      for (let round = 0; ; round++) {
        const limitReached = round >= s.toolsMaxIterations;
        const final = specs.length === 0 || limitReached;
        const streamRound = async (): Promise<StreamResult> => {
          for (let recover = 0; ; recover++) {
            try {
              const r = await streamChat({
                ...transportFor(s),
                model: s.model,
                messages: api,
                params,
                tools: specs.length ? specs : undefined,
                toolChoice: limitReached ? 'none' : undefined,
                signal,
                onStatus: (st) => set({ status: st }),
                onDelta: (_d, full) => {
                  shown = prefix + full;
                  queueContent(p.variantId, shown);
                  // Периодически сохраняем черновик ответа: если iOS выгрузит приложение, текст не потеряется.
                  const now = Date.now();
                  if (now - lastSave > 2500) {
                    lastSave = now;
                    void db.variants.update(p.variantId, { content: shown });
                  }
                },
              });
              // У нормального ответа есть finish_reason; если страницу сворачивали, а его нет — поток оборвался тихо.
              if (!wasHidden || r.finishReason || r.toolCalls?.length) return r;
              throw new ChatError('network', 'Соединение оборвалось', { retryable: true });
            } catch (e) {
              const err = toChatError(e, signal);
              // Обрыв потока (сеть, таймаут, временная ошибка провайдера) — просим ответ заново, а не показываем ошибку.
              if (err.kind === 'aborted' || !err.retryable || recover >= 2) throw err;
              if (!wasHidden) await new Promise((r) => setTimeout(r, 1500 * (recover + 1)));
            }
            wasHidden = false;
            shown = prefix;
            queueContent(p.variantId, shown);
            set({ status: { kind: 'retry', attempt: recover + 1, delayMs: 0 } });
          }
        };
        let res = await streamRound();
        if (!res.content.trim() && !res.toolCalls?.length && !signal.aborted) res = await streamRound(); // пустой ответ — частая болезнь бесплатных моделей
        addUsage(res.usage);
        shown = prefix + res.content;
        if (final || !res.toolCalls?.length) break;

        // Раунд инструментов: добавляем вызовы, исполняем, возвращаем результаты и спрашиваем модель снова.
        api.push({ role: 'assistant', content: res.content || null, tool_calls: res.toolCalls });
        if (res.content) prefix += `${res.content}\n\n`;
        for (const call of res.toolCalls) {
          if (signal.aborted) throw new ChatError('aborted', 'Генерация остановлена');
          set({ status: { kind: 'tool', name: call.function.name } });
          const step: ToolStep = { id: call.id, name: call.function.name, args: call.function.arguments };
          steps.push(step);
          patchVariant(p.variantId, { toolSteps: [...steps] });
          const out = await executeTool(call.function.name, call.function.arguments, {
            signal,
            lang: s.searchLang,
            searchProvider: s.searchProvider,
            tavilyKey: s.tavilyKey,
            enabled,
          });
          step.result = out.text;
          step.error = out.error;
          patchVariant(p.variantId, { toolSteps: [...steps] });
          api.push({ role: 'tool', tool_call_id: call.id, content: out.text });
        }
        set({ status: { kind: 'connecting' } });
      }
      if (!shown && !steps.length) failure = new ChatError('unknown', 'Модель вернула пустой ответ');
    } catch (e) {
      failure = toChatError(e, signal);
    }

    document.removeEventListener('visibilitychange', onVis);
    releaseAwake();
    if (failure) flushContent();
    else await drainContent();
    const aborted = failure?.kind === 'aborted';
    const content = p.group ? stripSpeaker(shown, p.speaker?.name) : shown;
    usage ??= { promptTokens: built.usage.total, completionTokens: countTokens(content) };

    if (content || steps.length) {
      const cur = get()
        .items.find((i) => i.message.id === p.messageId)
        ?.siblings.find((v) => v.id === p.variantId);
      if (cur) {
        const done: Variant = {
          ...cur,
          content,
          usage,
          toolSteps: steps.length ? steps : undefined,
          partial: !!failure,
        };
        await db.variants.put(done);
        patchVariant(done.id, done);
      }
    } else {
      await discardVariant(p.messageId, p.variantId, p.fallbackId);
    }

    controller = null;
    setGenActive(false);
    set({ generating: false, status: null, lastUsage: usage });
    if (sessionExpired(failure)) {
      useAccount.getState().clear(); // сессия на сервере закончилась — интерфейс не должен считать нас вошедшими
      failure = new ChatError('auth', SESSION_EXPIRED_TEXT, { status: 401 });
    }
    if (failure && !aborted) await pushError(p.chat.id, failure.message, p.regenOf);
    else if (!failure && !aborted) scheduleMemoryUpdate(p.chat.id);
  };

  /** Создаёт (опционально) сообщение пользователя и пустой ответ ассистента, затем запускает генерацию. */
  /** История в виде, понятном модулю очерёдности (ошибки и заметки не считаются). */
  const groupHistory = (items: Item[]): GMsg[] =>
    items
      .filter((i) => i.message.kind === 'normal' && i.message.role !== 'system')
      .map((i) => ({ role: i.message.role as 'user' | 'assistant', content: i.variant.content, characterId: i.message.characterId }));

  const begin = async (chat: Chat, ctx: ChatCtx, prev: Item[], userItem?: Item, forceSpeakerId?: string) => {
    const s = useSettings.getState().settings;
    // Групповой чат: в режиме «Авто» говорящего выбирает очерёдность (упоминание по имени, иначе самый молчаливый).
    let speakerId = forceSpeakerId;
    if (!speakerId && chat.groupMode === 'auto' && ctx.characters.length > 1)
      speakerId = pickSpeaker(ctx.characters, groupHistory(userItem ? [...prev, userItem] : prev));
    if (speakerId) set({ speakerId });
    const speaker = ctx.characters.find((c) => c.id === (speakerId ?? get().speakerId)) ?? ctx.characters[0];
    const asst = makeItem(chat.id, 'assistant', '', 'normal', speaker?.id);
    asst.message.parentId = userItem?.message.id ?? prev[prev.length - 1]?.message.id ?? null;
    asst.variant.partial = true;
    asst.variant.model = s.model;

    const history = userItem ? [...prev, userItem] : prev;
    const body = userItem?.variant.content ?? '';
    const title = chat.title === 'Новый чат' && body ? body.slice(0, 40) : chat.title;
    const nextChat = { ...chat, title, updatedAt: Date.now() };
    await persist(...(userItem ? [userItem] : []), asst);
    await db.chats.put(nextChat);
    set((st) => ({ chat: nextChat, items: [...st.items, ...(userItem ? [userItem] : []), asst] }));
    await runGeneration({
      chat: nextChat,
      ctx,
      speaker,
      history,
      messageId: asst.message.id,
      variantId: asst.variant.id,
      group: ctx.characters.length > 1,
    });
  };

  /** Убирает «хвост» из сообщений об ошибках, чтобы они не копились при повторных попытках. */
  const dropTrailingErrors = async () => {
    const trailing: Item[] = [];
    const all = get().items;
    for (let k = all.length - 1; k >= 0 && all[k]!.message.kind === 'error'; k--) trailing.push(all[k]!);
    if (!trailing.length) return;
    const ids = trailing.map((i) => i.message.id);
    await db.transaction('rw', db.messages, db.variants, async () => {
      await db.messages.bulkDelete(ids);
      await db.variants.where('messageId').anyOf(ids).delete();
    });
    set((st) => ({ items: st.items.filter((i) => !ids.includes(i.message.id)) }));
  };

  const notReady = async (chatId: string) => {
    const s = useSettings.getState().settings;
    if (isReady(s)) return false;
    await pushError(chatId, t('err.noKey'));
    return true;
  };

  /** Команда /Noxe: выполняется локально, ответ — заметка в чате, которая в контекст модели НЕ попадает. */
  const runCommand = async (chat: Chat, body: string, cmd: NoxeCommand) => {
    const head = `\`${body}\`\n\n`;
    const note = makeItem(chat.id, 'system', `${head}_Выполняю…_`, 'note');
    await persist(note);
    set((s) => ({ items: [...s.items, note] }));
    const result = await executeNoxeCommand(chat.id, cmd);
    const done: Variant = { ...note.variant, content: head + result };
    await db.variants.put(done);
    patchVariant(done.id, done);
    // Память могла измениться — перечитываем контекст.
    await get().reloadCtx();
  };

  const sendImpl = async (text: string, images: string[]) => {
    const body = text.trim();
    if (!body && !images.length) return replyImpl();
    const cmd = parseNoxeCommand(body);
    if (cmd) return runCommand(await get().ensureChat(), body, cmd);
    const chat = await get().ensureChat();
    await get().reloadCtx();
    if (await notReady(chat.id)) return;
    const userItem = makeItem(chat.id, 'user', body);
    if (images.length) userItem.variant.attachments = images;
    await begin(chat, get().ctx, get().items, userItem);
  };

  /** Ответ без нового сообщения пользователя: «пусть ответит следующий персонаж» или «повторить после ошибки». */
  const replyImpl = async () => {
    const chat = get().chat;
    if (!chat) return;
    await get().reloadCtx();
    await dropTrailingErrors();
    if (await notReady(chat.id)) return;
    await begin(chat, get().ctx, get().items);
  };

  /** Круг реплик: по одной от каждого персонажа. Останавливается при ошибке, «Стоп» или смене чата. */
  const roundImpl = async () => {
    const chat = get().chat;
    if (!chat || get().ctx.characters.length < 2) return;
    await get().reloadCtx();
    await dropTrailingErrors();
    if (await notReady(chat.id)) return;
    roundStop = false;
    const order = roundOrder(get().ctx.characters, groupHistory(get().items));
    for (const id of order) {
      if (roundStop || get().chat?.id !== chat.id) break;
      await begin(get().chat ?? chat, get().ctx, get().items, undefined, id);
      if (get().items[get().items.length - 1]?.message.kind === 'error') break;
    }
  };

  /** Перегенерация = НОВЫЙ ВАРИАНТ того же сообщения (никогда не новое сообщение). */
  const regenerateImpl = async (messageId: string) => {
    const { chat, items } = get();
    const idx = items.findIndex((i) => i.message.id === messageId);
    const it = items[idx];
    if (!chat || !it || it.message.role !== 'assistant' || it.message.kind !== 'normal') return;
    if (items.slice(idx + 1).some((i) => i.message.kind === 'normal')) return; // только последнее сообщение
    await get().reloadCtx();
    await dropTrailingErrors(); // старые ошибки не копятся и не мешают новой попытке
    if (await notReady(chat.id)) return;
    const s = useSettings.getState().settings;
    const { ctx } = get();
    const speaker = ctx.characters.find((c) => c.id === it.message.characterId) ?? ctx.characters[0];
    const nv: Variant = { id: uid(), messageId, content: '', partial: true, model: s.model, createdAt: tick() };
    const prevId = it.message.activeVariantId;
    await db.variants.put(nv);
    await db.messages.update(messageId, { activeVariantId: nv.id });
    set((st) => ({
      items: st.items.map((i) => (i.message.id === messageId ? itemWith(i, [...i.siblings, nv], nv.id) : i)),
    }));
    await runGeneration({
      chat,
      ctx,
      speaker,
      // В контекст идут только активные варианты предыдущих сообщений; остальные варианты модель не видит.
      history: items.slice(0, idx).filter((i) => i.message.kind === 'normal'),
      messageId,
      variantId: nv.id,
      group: ctx.characters.length > 1,
      fallbackId: prevId,
      regenOf: messageId,
    });
  };

  return {
    chat: null,
    items: [],
    ctx: emptyCtx,
    generating: false,
    status: null,

    init: async () => {
      const latest = (await db.chats.orderBy('updatedAt').reverse().toArray()).find((c) => !c.deletedAt);
      if (latest) await get().openChat(latest.id);
      else await get().reloadCtx();
    },

    openChat: async (id) => {
      if (get().generating) return;
      const chat = await db.chats.get(id);
      if (!chat || chat.deletedAt) return;
      set({ chat, items: await loadItems(id), ctx: await loadCtx(chat), speakerId: chat.characterIds[0] });
    },

    newChat: async () => {
      if (get().generating) return;
      await createChat();
    },

    startChat: async (characterIds) => {
      if (get().generating) return;
      const chat = await createChat(characterIds);
      const { ctx } = get();
      const first = ctx.characters[0];
      if (first?.card.first_mes) {
        const greeting = makeItem(
          chat.id,
          'assistant',
          applyMacros(first.card.first_mes, { char: first.name, user: ctx.persona?.name || 'User' }),
          'normal',
          first.id,
        );
        await persist(greeting);
        set({ items: [greeting] });
      }
    },

    ensureChat: async () => get().chat ?? createChat(),

    updateChat: async (patch) => {
      const base = await get().ensureChat();
      const chat = { ...base, ...patch, updatedAt: Date.now() };
      await db.chats.put(chat);
      set({ chat });
      await get().reloadCtx();
    },

    deleteChat: async (id) => {
      await db.chats.update(id, { deletedAt: Date.now() });
      if (get().chat?.id === id) set({ chat: null, items: [], ctx: emptyCtx, speakerId: undefined });
      useToast.getState().show(t('toast.chatDeleted'), () => db.chats.update(id, { deletedAt: null }).then(() => undefined));
    },

    reloadCtx: async () => {
      set({ ctx: await loadCtx(get().chat) });
    },

    setSpeaker: (id) => set({ speakerId: id }),

    stop: () => {
      roundStop = true;
      controller?.abort();
    },

    round: async () => {
      if (get().generating || lock) return;
      lock = true;
      try {
        await roundImpl();
      } finally {
        lock = false;
      }
    },

    send: async (text, images = []) => {
      if (get().generating || lock) return;
      lock = true;
      try {
        await sendImpl(text, images);
      } finally {
        lock = false;
      }
    },

    reply: async () => {
      if (get().generating || lock) return;
      lock = true;
      try {
        await replyImpl();
      } finally {
        lock = false;
      }
    },

    regenerate: async (messageId) => {
      if (get().generating || lock) return;
      lock = true;
      try {
        await regenerateImpl(messageId);
      } finally {
        lock = false;
      }
    },

    swipe: async (messageId, dir) => {
      if (get().generating || lock) return;
      const it = get().items.find((i) => i.message.id === messageId);
      if (!it) return;
      const cur = it.siblings.findIndex((v) => v.id === it.message.activeVariantId);
      const next = cur + dir;
      if (next < 0) return;
      if (next >= it.siblings.length) {
        // Свайп «за последний вариант» у последнего ответа = новая генерация (как в SillyTavern).
        if (it.message.role === 'assistant') await get().regenerate(messageId);
        return;
      }
      const target = it.siblings[next]!;
      await db.messages.update(messageId, { activeVariantId: target.id });
      set((st) => ({
        items: st.items.map((i) => (i.message.id === messageId ? itemWith(i, i.siblings, target.id) : i)),
      }));
    },

    editMessage: async (messageId, text, mode) => {
      if (get().generating) return;
      const it = get().items.find((i) => i.message.id === messageId);
      if (!it) return;
      if (mode === 'replace') {
        const v: Variant = { ...it.variant, content: text, partial: false };
        await db.variants.put(v);
        patchVariant(v.id, v);
        return;
      }
      const nv: Variant = {
        id: uid(),
        messageId,
        content: text,
        attachments: it.variant.attachments,
        model: it.variant.model,
        createdAt: tick(),
      };
      await db.variants.put(nv);
      await db.messages.update(messageId, { activeVariantId: nv.id });
      set((st) => ({
        items: st.items.map((i) => (i.message.id === messageId ? itemWith(i, [...i.siblings, nv], nv.id) : i)),
      }));
    },

    deleteMessage: async (messageId) => {
      if (get().generating) return;
      const chatId = get().chat?.id;
      await db.messages.update(messageId, { deletedAt: Date.now() });
      set((s) => ({ items: s.items.filter((i) => i.message.id !== messageId) }));
      useToast.getState().show(t('toast.msgDeleted'), async () => {
        await db.messages.update(messageId, { deletedAt: null });
        if (chatId && get().chat?.id === chatId) set({ items: await loadItems(chatId) });
      });
    },

    /** Ветка: новый чат с копией истории до выбранного сообщения (берутся активные варианты). */
    branchFrom: async (messageId) => {
      const { chat, items } = get();
      if (!chat || get().generating) return;
      const idx = items.findIndex((i) => i.message.id === messageId);
      if (idx < 0) return;
      const branch: Chat = {
        ...chat,
        id: uid(),
        title: `${chat.title} · ${t('chat.branch')}`,
        updatedAt: Date.now(),
        deletedAt: null,
      };
      let prevId: string | null = null;
      const copies: Item[] = items
        .slice(0, idx + 1)
        .filter((i) => i.message.kind === 'normal')
        .map((it) => {
          const mid = uid();
          const vid = uid();
          const message = {
            ...it.message,
            id: mid,
            chatId: branch.id,
            activeVariantId: vid,
            parentId: prevId,
            createdAt: tick(),
          };
          const variant: Variant = { ...it.variant, id: vid, messageId: mid, createdAt: tick() };
          prevId = mid;
          return { message, variant, siblings: [variant] };
        });
      // Память ветки = состояние мира на выбранный момент (оригинальная память не меняется).
      const target = items[idx]!.message.createdAt;
      const mem = (await db.memory.where('chatId').equals(chat.id).toArray()).filter(
        (e) => !e.deletedAt && (e.asOf ?? e.createdAt) <= target,
      );
      const idMap = new Map(mem.map((e) => [e.id, uid()]));
      const maxAsOf = Math.max(0, ...mem.map((e) => e.asOf ?? 0));
      const source = items.slice(0, idx + 1).filter((i) => i.message.kind === 'normal');
      let cursor = 0;
      source.forEach((it, i) => {
        if (it.message.createdAt <= maxAsOf) cursor = copies[i]!.message.createdAt;
      });
      branch.memoryCursor = cursor || undefined;
      await db.chats.put(branch);
      const docs = await db.loreDocs.where('chatId').equals(chat.id).toArray();
      const docMap = new Map(docs.map((d) => [d.id, uid()]));
      await db.loreDocs.bulkPut(docs.map((d) => ({ ...d, id: docMap.get(d.id)!, chatId: branch.id })));
      await db.memory.bulkPut(
        mem.map((e) => ({
          ...e,
          id: idMap.get(e.id)!,
          chatId: branch.id,
          compressedInto: e.compressedInto ? idMap.get(e.compressedInto) : undefined,
          source: e.source?.startsWith('lore:') ? `lore:${docMap.get(e.source.slice(5)) ?? e.source.slice(5)}` : e.source,
        })),
      );
      await persist(...copies);
      await get().openChat(branch.id);
      useToast.getState().show(t('toast.branch'));
    },
  };
});
