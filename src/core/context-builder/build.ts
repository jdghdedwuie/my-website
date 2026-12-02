import type { AuthorsNote, CharacterCardData, ChatMsg, LoreEntry } from '@/types';
import { applyMacros } from './macros';

/** Жёсткий порядок сборки промпта. Менять нельзя — проверяется тестом. */
export const BLOCK_ORDER = [
  'preset',
  'character',
  'persona',
  'worldInfo',
  'authorsNote',
  'summary',
  'history',
] as const;
export type BlockName = (typeof BLOCK_ORDER)[number];

export interface HistoryMsg {
  role: 'user' | 'assistant';
  content: string;
  /** Изображения сообщения (data-URL). */
  images?: string[];
  /** Имя персонажа-автора (для групповых чатов). */
  name?: string;
}

export interface BuildInput {
  presetSystemPrompt: string;
  /** Один персонаж или несколько (групповой чат). */
  characters?: CharacterCardData[];
  /** Кто отвечает сейчас (важно в группе); по умолчанию — первый персонаж. */
  speaker?: string;
  persona?: { name: string; description: string };
  worldInfo: LoreEntry[];
  authorsNote?: AuthorsNote;
  summary?: string;
  messages: HistoryMsg[];
  maxContext: number;
  reserveForReply: number;
  countTokens: (text: string) => number;
  /** Сколько последних сообщений сканировать на ключи World Info (по умолчанию 4). */
  scanDepth?: number;
  /** Бюджет World Info в токенах (по умолчанию 25% доступного контекста). */
  worldInfoBudget?: number;
}

export interface BuildResult {
  messages: ChatMsg[];
  usage: { total: number; available: number; byBlock: Record<BlockName, number> };
  droppedHistory: number;
  activatedLore: string[];
}

const MSG_OVERHEAD = 4;
/** Приблизительная стоимость одного изображения в токенах (зависит от провайдера). */
export const IMAGE_TOKENS = 800;

export function formatCharacter(c: CharacterCardData, userName = 'User'): string {
  const sub = (t: string) => applyMacros(t, { char: c.name, user: userName });
  return [
    `Character: ${c.name}`,
    c.description,
    c.personality && `Personality: ${c.personality}`,
    c.scenario && `Scenario: ${c.scenario}`,
    c.mes_example && `Example dialogue:\n${c.mes_example}`,
  ]
    .filter((t): t is string => !!t)
    .map(sub)
    .join('\n');
}

export function activateLore(entries: LoreEntry[], scanText: string): LoreEntry[] {
  const hay = scanText.toLowerCase();
  const hit = (keys: string[]) => keys.some((k) => k.trim() !== '' && hay.includes(k.trim().toLowerCase()));
  return entries
    .filter(
      (e) =>
        e.enabled &&
        (e.constant ||
          (hit(e.keys) && (!e.selective || !e.secondaryKeys?.length || hit(e.secondaryKeys)))),
    )
    .sort((a, b) => b.priority - a.priority);
}

export function buildContext(i: BuildInput): BuildResult {
  const chars = i.characters ?? [];
  const group = chars.length > 1;
  const userName = i.persona?.name || 'User';
  const speakerName = i.speaker ?? chars[0]?.name ?? 'Assistant';
  const sub = (t: string) => applyMacros(t, { char: speakerName, user: userName });

  const cost = (text: string) => i.countTokens(text) + MSG_OVERHEAD;
  // maxContext <= 0 → «без лимита»: историю не обрезаем (если окно модели меньше, API вернёт ошибку — она покажется в чате).
  const available = i.maxContext > 0 ? Math.max(0, i.maxContext - i.reserveForReply) : Infinity;
  const byBlock = Object.fromEntries(BLOCK_ORDER.map((b) => [b, 0])) as Record<BlockName, number>;
  const head: ChatMsg[] = [];

  const push = (block: BlockName, text: string | undefined) => {
    if (!text || !text.trim()) return;
    head.push({ role: 'system', content: text });
    byBlock[block] += cost(text);
  };
  const usedSoFar = () => Object.values(byBlock).reduce((a, b) => a + b, 0);

  // 1. Preset System Prompt
  push('preset', sub(i.presetSystemPrompt));

  // 2. Character Card(s)
  if (chars.length) {
    let text = chars.map((c) => formatCharacter(c, userName)).join('\n\n');
    if (group)
      text +=
        `\n\nThis is a group chat with: ${chars.map((c) => c.name).join(', ')}. Write only the next reply of ${speakerName}. ` +
        `Do not prefix it with the name and do not speak for other characters or for ${userName}. ` +
        `Stay in ${speakerName}'s own perspective: ${speakerName} knows only what they have seen, heard or been told in the scene, ` +
        `has their own goals and motives, and may disagree with, refuse or act against the others.`;
    push('character', text);
  }

  // 3. User Persona
  push('persona', i.persona && `User persona: ${userName}\n${sub(i.persona.description)}`);

  // 4. World Info — по ключам, с приоритетами и бюджетом (место под AN и Summary резервируется заранее)
  const an = i.authorsNote?.text.trim() ? i.authorsNote : undefined;
  const summary = i.summary?.trim() ? sub(i.summary) : undefined;
  const anText = an ? sub(an.text) : '';
  const reserved = (an ? cost(anText) : 0) + (summary ? cost(summary) : 0);
  const loreCap = Math.min(
    i.worldInfoBudget ?? Math.floor(available * 0.25),
    Math.max(0, available - usedSoFar() - reserved - MSG_OVERHEAD),
  );
  const scan = i.messages
    .slice(-(i.scanDepth ?? 4))
    .map((m) => m.content)
    .join('\n');
  const activated: LoreEntry[] = [];
  let loreUsed = 0;
  for (const e of activateLore(i.worldInfo, scan)) {
    const c = i.countTokens(e.content) + 1;
    if (loreUsed + c > loreCap) continue;
    loreUsed += c;
    activated.push(e);
  }
  push('worldInfo', activated.map((e) => sub(e.content)).join('\n\n'));

  // 5. Author's Note на своём месте (если depth === null; иначе инъекция в историю ниже)
  if (an && an.depth === null) push('authorsNote', anText);

  // 6. Summary
  push('summary', summary);

  // 7. История — с конца, пока влезает; последнее сообщение остаётся всегда
  const chatMsgs: ChatMsg[] = i.messages.map((m) => ({
    role: m.role,
    content: group && m.role === 'assistant' && m.name ? `${m.name}: ${m.content}` : m.content,
    ...(m.images?.length ? { images: m.images } : {}),
  }));
  const msgCost = (m: ChatMsg) => cost(m.content) + (m.images?.length ?? 0) * IMAGE_TOKENS;
  const injected = an && an.depth !== null ? cost(anText) : 0;
  const historyBudget = Math.max(0, available - usedSoFar() - injected);
  const kept: ChatMsg[] = [];
  let historyUsed = 0;
  for (let k = chatMsgs.length - 1; k >= 0; k--) {
    const m = chatMsgs[k]!;
    const c = msgCost(m);
    if (kept.length > 0 && historyUsed + c > historyBudget) break;
    kept.push(m);
    historyUsed += c;
  }
  kept.reverse();
  byBlock.history = historyUsed;

  if (an && an.depth !== null) {
    kept.splice(Math.max(0, kept.length - an.depth), 0, { role: 'system', content: anText });
    byBlock.authorsNote += injected;
  }

  return {
    messages: [...head, ...kept],
    usage: { total: usedSoFar(), available, byBlock },
    droppedHistory: chatMsgs.length - (kept.length - (an && an.depth !== null ? 1 : 0)),
    activatedLore: activated.map((e) => e.id),
  };
}
