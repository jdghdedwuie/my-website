import {
  MEMORY_SYSTEM,
  buildExtractionUser,
  formatMemory,
  mergeIncoming,
  parseMemoryUpdates,
  pickForCompression,
  renderNoxeCommand,
  selectMemory,
  type NoxeCommand,
} from '@/core/memory';
import { countTokens } from '@/core/tokenizer';
import { db } from '@/db/schema';
import { useSettings } from '@/features/settings/useSettings';
import { isGenActive } from '@/lib/genState';
import { isReady, transportFor } from '@/lib/transport';
import { uid } from '@/lib/uid';
import { effectiveCaps } from '@/providers/capabilities';
import { completeOnce } from '@/providers/openai-compat/complete';
import type { MemoryEntry } from '@/types';

const running = new Set<string>();
const MAX_BATCH = 40;

export const listMemory = (chatId: string) =>
  db.memory.where('chatId').equals(chatId).filter((e) => !e.deletedAt).toArray();

export interface UpdateReport {
  status: 'done' | 'skipped' | 'busy';
  added: number;
  conflicts: number;
  reason?: string;
}

async function modelCall(system: string, user: string, json: boolean): Promise<string> {
  const s = useSettings.getState().settings;
  const caps = effectiveCaps(s.model, s.capsOverride);
  return completeOnce({
    ...transportFor(s),
    model: s.model,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
    json: json && caps.supportsJSON,
    temperature: 0.2,
    timeoutMs: 120_000,
  });
}

/**
 * Читает новые сообщения чата и обновляет память. Курсор двигается только после успеха.
 * Без force: пропускает последний ответ ассистента (его ещё могут перегенерировать) и ждёт `memoryEvery` сообщений.
 */
export async function runMemoryUpdate(chatId: string, opts: { force?: boolean } = {}): Promise<UpdateReport> {
  if (running.has(chatId)) return { status: 'busy', added: 0, conflicts: 0 };
  const s = useSettings.getState().settings;
  if (!isReady(s)) return { status: 'skipped', added: 0, conflicts: 0, reason: 'не настроена модель' };
  const chat = await db.chats.get(chatId);
  if (!chat || chat.deletedAt) return { status: 'skipped', added: 0, conflicts: 0 };

  running.add(chatId);
  try {
    const msgs = (await db.messages.where('chatId').equals(chatId).sortBy('createdAt')).filter(
      (m) => !m.deletedAt && m.kind === 'normal' && m.role !== 'system',
    );
    let fresh = msgs.filter((m) => m.createdAt > (chat.memoryCursor ?? 0));
    if (!opts.force && fresh.length && fresh[fresh.length - 1]!.role === 'assistant') fresh = fresh.slice(0, -1);
    if (fresh.length < (opts.force ? 1 : s.memoryEvery)) return { status: 'skipped', added: 0, conflicts: 0, reason: 'мало новых сообщений' };
    fresh = fresh.slice(0, MAX_BATCH);

    const variants = await db.variants.bulkGet(fresh.map((m) => m.activeVariantId));
    const chars = (await db.characters.bulkGet(chat.characterIds)).flatMap((c) => (c ? [c] : []));
    const persona = chat.personaId ? await db.personas.get(chat.personaId) : undefined;
    const nameOf = (m: (typeof fresh)[number]) =>
      m.role === 'user' ? persona?.name || 'User' : chars.find((c) => c.id === m.characterId)?.name || chars[0]?.name || 'Assistant';
    const transcript = fresh
      .map((m, i) => `${nameOf(m)}: ${(variants[i]?.content ?? '').slice(0, 1500)}`)
      .join('\n\n');

    const existing = await listMemory(chatId);
    const brief = formatMemory(
      selectMemory(existing, { query: transcript, names: chars.map((c) => c.name), budget: 2000, count: countTokens }),
    );
    const raw = await modelCall(
      MEMORY_SYSTEM,
      buildExtractionUser({ names: chars.map((c) => c.name), existing: brief, transcript }),
      true,
    );
    const drafts = parseMemoryUpdates(raw);
    const lastAt = fresh[fresh.length - 1]!.createdAt;
    const { upserts, conflicts } = mergeIncoming(existing, drafts, {
      chatId,
      now: Date.now(),
      asOf: lastAt,
      uid,
      sourceMessageId: fresh[fresh.length - 1]!.id,
    });
    await db.transaction('rw', db.memory, db.chats, async () => {
      if (upserts.length) await db.memory.bulkPut(upserts);
      await db.chats.update(chatId, { memoryCursor: lastAt });
    });
    return { status: 'done', added: upserts.length, conflicts: conflicts.length };
  } finally {
    running.delete(chatId);
  }
}

/** Сворачивает самые старые события хронологии в одну запись. Оригиналы остаются (archived) и в промпт не идут. */
export async function compressTimeline(chatId: string): Promise<number> {
  const all = await listMemory(chatId);
  const pick = pickForCompression(all);
  if (!pick.length) return 0;
  const text = await modelCall(
    'Summarize these story events into one compact paragraph (max 150 words). Keep names, order of events and consequences. Same language as the events. Output only the paragraph.',
    pick.map((e, i) => `${i + 1}. ${e.when ? `[${e.when}] ` : ''}${e.text}`).join('\n'),
    false,
  );
  if (!text.trim()) return 0;
  const now = Date.now();
  const merged: MemoryEntry = {
    id: uid(),
    chatId,
    kind: 'timeline',
    subject: 'сжатая хронология',
    text: text.trim().slice(0, 1500),
    when: 'ранее',
    source: 'compress',
    createdAt: pick[0]!.createdAt, // остаётся в начале хронологии
    updatedAt: now,
    asOf: Math.max(...pick.map((e) => e.asOf ?? 0)),
  };
  await db.transaction('rw', db.memory, async () => {
    await db.memory.bulkPut(pick.map((e) => ({ ...e, archived: true, compressedInto: merged.id, updatedAt: now })));
    await db.memory.put(merged);
  });
  return pick.length;
}

/** Автообновление после ответа модели: тихо, без ошибок в интерфейс. */
export function scheduleMemoryUpdate(chatId: string) {
  const s = useSettings.getState().settings;
  if (!s.memoryAuto) return;
  // Лишний запрос сразу после ответа конфликтует со следующим сообщением (лимит одновременных запросов у бесплатных моделей),
  // поэтому ждём паузу и не стартуем, пока идёт генерация.
  setTimeout(() => {
    if (isGenActive()) return scheduleMemoryUpdate(chatId);
    void runAuto(chatId);
  }, 10_000);
}

function runAuto(chatId: string) {
  return runMemoryUpdate(chatId)
    .then(async (r) => {
      if (r.status === 'done') await compressTimeline(chatId).catch(() => 0);
    })
    .catch(() => undefined);
}

/** Выполняет команду /Noxe и возвращает текст для вставки в чат. */
export async function executeNoxeCommand(chatId: string, cmd: NoxeCommand): Promise<string> {
  if (cmd.name === 'update') {
    try {
      const r = await runMemoryUpdate(chatId, { force: true });
      if (r.status === 'busy') return 'Память уже обновляется, подождите немного.';
      if (r.status === 'skipped') return `Обновлять нечего${r.reason ? ` (${r.reason})` : ''}.`;
      return `Память обновлена: изменено записей — ${r.added}.${r.conflicts ? ` Не применено из-за закреплённых/ручных фактов: ${r.conflicts}.` : ''}`;
    } catch (e) {
      return `Не удалось обновить память: ${e instanceof Error ? e.message : String(e)}`;
    }
  }
  if (cmd.name === 'compress') {
    try {
      const n = await compressTimeline(chatId);
      return n ? `Свёрнуто событий: ${n}. Оригиналы сохранены.` : 'Пока нечего сжимать — событий немного.';
    } catch (e) {
      return `Не удалось сжать: ${e instanceof Error ? e.message : String(e)}`;
    }
  }
  return renderNoxeCommand(cmd, await listMemory(chatId)) ?? '';
}
