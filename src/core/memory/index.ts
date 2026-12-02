/**
 * Память NOXE — чистая логика (без React/DOM/БД): слияние обновлений, поиск, сборка блока для промпта,
 * команды /Noxe, разбор ответа модели. Память принадлежит одному чату; чаты и пользователи не смешиваются.
 *
 * Приоритеты: ручные и закреплённые факты нельзя перезаписать автоматически — такие попытки возвращаются как
 * «конфликты» и показываются пользователю.
 */
import type { MemoryEntry, MemoryKind } from '../../types';

export const MEMORY_KINDS: MemoryKind[] = ['scene', 'character', 'world', 'timeline', 'insight'];
export const CHARACTER_FIELDS = ['personality', 'appearance', 'bio', 'habits', 'relations', 'secrets', 'knowledge', 'changes'] as const;

export const KIND_LABEL: Record<MemoryKind, string> = {
  scene: 'Текущая сцена',
  character: 'Персонажи',
  world: 'Мир',
  timeline: 'Хронология',
  insight: 'Долговременные выводы',
};
export const FIELD_LABEL: Record<string, string> = {
  personality: 'характер',
  appearance: 'внешность',
  bio: 'биография',
  habits: 'привычки',
  relations: 'отношения',
  secrets: 'секреты',
  knowledge: 'знания',
  changes: 'изменения характера',
};

/** Предложение изменения памяти (от модели или от пользователя) до слияния. */
export interface MemoryDraft {
  kind: MemoryKind;
  subject: string;
  field?: string;
  text: string;
  secret?: boolean;
  when?: string;
  participants?: string[];
}

export interface MergeResult {
  upserts: MemoryEntry[];
  /** Автоматическое обновление упёрлось в закреплённый/ручной факт и не применено. */
  conflicts: { existing: MemoryEntry; proposed: MemoryDraft }[];
}

// ───────── нормализация и поиск ─────────
const norm = (s: string) => s.trim().toLowerCase().replace(/ё/g, 'е');

/** Грубая «основа» слова: достаточно, чтобы «Алиса/Алисы/Алисе» и «замок/замка» совпадали без внешних библиотек. */
export function stem(w: string): string {
  return w.length >= 7 ? w.slice(0, 5) : w.length === 6 ? w.slice(0, 5) : w.length === 5 ? w.slice(0, 4) : w;
}
export function stems(text: string): string[] {
  const out: string[] = [];
  for (const w of norm(text).split(/[^\p{L}\p{N}]+/u)) {
    if (w.length < 3) continue;
    out.push(stem(w));
    // «замок» → «замка/замку»: беглая гласная перед последней согласной, добавляем и вариант без неё.
    if ((w.length === 5 || w.length === 6) && 'ое'.includes(w[w.length - 2]!)) out.push(stem(w.slice(0, -2) + w[w.length - 1]!));
  }
  return out;
}
const jaccard = (a: Set<string>, b: Set<string>) => {
  if (!a.size || !b.size) return 0;
  let i = 0;
  for (const x of a) if (b.has(x)) i++;
  return i / (a.size + b.size - i);
};

const keyOf = (d: { kind: MemoryKind; subject: string; field?: string }) =>
  d.kind === 'scene' ? 'scene' : `${d.kind}|${norm(d.subject)}|${d.kind === 'character' ? (d.field ?? 'bio') : ''}`;

const live = (e: MemoryEntry) => !e.deletedAt && !e.archived;
const locked = (e: MemoryEntry) => !!(e.pinned || e.manual);

/**
 * Сливает предложения в существующую память.
 *  — scene / character / world: один факт на ключ (kind+subject+field), обновляется на месте;
 *  — timeline / insight: добавляются, почти одинаковые (по тексту) не дублируются;
 *  — закреплённое и ручное не перезаписывается — попадает в conflicts.
 */
export function mergeIncoming(
  existing: MemoryEntry[],
  drafts: MemoryDraft[],
  ctx: { chatId: string; now: number; asOf: number; uid: () => string; source?: string; manual?: boolean; sourceMessageId?: string },
): MergeResult {
  const upserts = new Map<string, MemoryEntry>();
  const conflicts: MergeResult['conflicts'] = [];
  const pool = existing.filter(live);
  const added: MemoryEntry[] = [];

  for (const d of drafts) {
    const text = d.text.trim();
    if (!text) continue;
    const draft: MemoryDraft = { ...d, text, subject: d.kind === 'scene' ? 'scene' : d.subject.trim() };
    const sig = new Set(stems(text));
    if (d.kind === 'timeline' || d.kind === 'insight') {
      const dup = [...pool, ...added].some((e) => e.kind === d.kind && jaccard(new Set(stems(e.text)), sig) >= 0.7);
      if (dup) continue;
    } else {
      const match = pool.find((e) => keyOf(e) === keyOf(draft)) ?? added.find((e) => keyOf(e) === keyOf(draft));
      if (match) {
        if (norm(match.text) === norm(text)) continue;
        if (locked(match) && !ctx.manual) {
          conflicts.push({ existing: match, proposed: draft });
          continue;
        }
        const next: MemoryEntry = {
          ...match,
          text,
          secret: d.secret ?? match.secret,
          when: d.when ?? match.when,
          updatedAt: ctx.now,
          asOf: ctx.asOf,
          sourceMessageId: ctx.sourceMessageId ?? match.sourceMessageId,
          manual: ctx.manual ? true : match.manual,
        };
        upserts.set(next.id, next);
        const i = added.findIndex((e) => e.id === next.id);
        if (i >= 0) added[i] = next;
        continue;
      }
    }
    const entry: MemoryEntry = {
      id: ctx.uid(),
      chatId: ctx.chatId,
      kind: d.kind,
      subject: draft.subject,
      field: d.kind === 'character' ? (d.field ?? 'bio') : undefined,
      text,
      secret: d.secret || (d.kind === 'character' && d.field === 'secrets') || undefined,
      when: d.when,
      participants: d.participants?.length ? d.participants : undefined,
      manual: ctx.manual || undefined,
      source: ctx.source ?? 'auto',
      sourceMessageId: ctx.sourceMessageId,
      createdAt: ctx.now + added.length, // порядок появления = порядок хронологии
      updatedAt: ctx.now,
      asOf: ctx.asOf,
    };
    added.push(entry);
    upserts.set(entry.id, entry);
  }
  return { upserts: [...upserts.values()], conflicts };
}

// ───────── выбор записей для промпта ─────────
export interface SelectOptions {
  /** Текст, по которому ищем релевантное: последние реплики + ввод пользователя. */
  query: string;
  /** Имена персонажей чата — их карточки памяти нужны всегда. */
  names: string[];
  budget: number;
  count: (s: string) => number;
  recentTimeline?: number;
}

export function selectMemory(entries: MemoryEntry[], o: SelectOptions): MemoryEntry[] {
  const active = entries.filter(live);
  if (!active.length || o.budget <= 0) return [];
  const q = new Set(stems(o.query));
  const names = new Set(o.names.map(norm));
  const df = new Map<string, number>();
  const sigs = new Map<string, Set<string>>();
  for (const e of active) {
    const s = new Set(stems(`${e.subject} ${e.text}`));
    sigs.set(e.id, s);
    for (const w of s) df.set(w, (df.get(w) ?? 0) + 1);
  }
  const idf = (w: string) => Math.log(1 + active.length / (1 + (df.get(w) ?? 0)));
  const score = (e: MemoryEntry) => {
    let sc = 0;
    for (const w of sigs.get(e.id)!) if (q.has(w)) sc += idf(w);
    const subj = new Set(stems(e.subject));
    for (const w of subj) if (q.has(w)) sc += 3 * idf(w);
    return sc;
  };

  const chosen: MemoryEntry[] = [];
  const seen = new Set<string>();
  let used = 0;
  const take = (e: MemoryEntry) => {
    if (seen.has(e.id)) return;
    const c = o.count(line(e)) + 2;
    if (used + c > o.budget) return;
    used += c;
    seen.add(e.id);
    chosen.push(e);
  };

  active.filter((e) => e.pinned).forEach(take);
  active.filter((e) => e.kind === 'scene').forEach(take);
  active.filter((e) => e.kind === 'character' && names.has(norm(e.subject))).forEach(take);
  const timeline = active.filter((e) => e.kind === 'timeline').sort((a, b) => a.createdAt - b.createdAt);
  timeline.slice(-(o.recentTimeline ?? 8)).forEach(take);
  active
    .filter((e) => !seen.has(e.id))
    .map((e) => ({ e, s: score(e) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .forEach((x) => take(x.e));
  return chosen;
}

// ───────── форматирование ─────────
function line(e: MemoryEntry): string {
  const who = e.kind === 'character' ? `${e.subject} — ${FIELD_LABEL[e.field ?? 'bio'] ?? e.field}: ` : e.kind === 'world' ? `${e.subject}: ` : '';
  const when = e.kind === 'timeline' && e.when ? `[${e.when}] ` : '';
  const who2 = e.kind === 'timeline' && e.participants?.length ? ` (участники: ${e.participants.join(', ')})` : '';
  return `${when}${who}${e.text}${who2}`;
}

/** Блок памяти для промпта. Секреты персонажей — отдельным разделом с запретом раскрывать без причины. */
export function formatMemory(entries: MemoryEntry[]): string {
  if (!entries.length) return '';
  const by = (k: MemoryKind) => entries.filter((e) => e.kind === k);
  const out: string[] = [
    '[NOXE MEMORY] Established facts of this story. Stay consistent with them; manual and pinned facts are canon.',
  ];
  const scene = by('scene');
  if (scene.length) out.push('## Current scene', ...scene.map((e) => `- ${e.text}`));

  const chars = by('character').filter((e) => !e.secret);
  if (chars.length) {
    out.push('## Characters');
    for (const name of [...new Set(chars.map((e) => e.subject))]) {
      out.push(`### ${name}`, ...chars.filter((e) => e.subject === name).map((e) => `- ${FIELD_LABEL[e.field ?? 'bio'] ?? e.field}: ${e.text}`));
    }
  }
  const world = by('world');
  if (world.length) out.push('## World', ...world.map((e) => `- ${e.subject}: ${e.text}`));
  const tl = by('timeline').sort((a, b) => a.createdAt - b.createdAt);
  if (tl.length) out.push('## Timeline (oldest to newest)', ...tl.map((e) => `- ${line(e)}`));
  const ins = by('insight');
  if (ins.length) out.push('## Long-term conclusions', ...ins.map((e) => `- ${e.text}`));

  const secrets = entries.filter((e) => e.secret);
  if (secrets.length)
    out.push(
      '## Character secrets (private)',
      'These are known ONLY to the named character (and anyone the story explicitly told). Do not reveal them or let other characters act on them without a story reason.',
      ...secrets.map((e) => `- ${e.subject}: ${e.text}`),
    );
  return out.join('\n');
}

// ───────── сжатие хронологии ─────────
/** Какие старые события пора свернуть в одну запись. Оригиналы не удаляются — помечаются archived. */
export function pickForCompression(entries: MemoryEntry[], o: { keepRecent?: number; batch?: number } = {}): MemoryEntry[] {
  const keep = o.keepRecent ?? 40;
  const batch = o.batch ?? 20;
  const tl = entries.filter((e) => live(e) && e.kind === 'timeline' && !locked(e)).sort((a, b) => a.createdAt - b.createdAt);
  return tl.length > keep + batch ? tl.slice(0, batch) : [];
}

// ───────── ответ модели ─────────
export const MEMORY_SYSTEM = `You maintain the long-term memory of a roleplay / fiction chat.
You get the existing memory and NEW messages. Output ONLY a JSON object: {"updates":[ ... ]} — no prose, no code fences.
Each update: {"kind":"scene|character|world|timeline|insight","subject":"...","field":"...","text":"...","secret":false,"when":"...","participants":["..."]}
Rules:
- Record only facts stated or clearly shown in the messages. Never invent. Skip small talk and style.
- scene: ONE entry (subject "scene") — current place, time, active actions, unfinished conversations. Rewrite it fully.
- character: subject = character name; field = one of personality, appearance, bio, habits, relations, secrets, knowledge, changes. Give the FULL updated text of that field (merge with existing). Secrets: field "secrets", secret true. "knowledge" = what the character knows.
- world: subject = place/organization/rule/lore topic; text = the fact.
- timeline: one entry per significant event, past tense, short; "when" if known; "participants" = who took part.
- insight: relationship shifts, plot lines, consequences of decisions, recurring patterns.
- Do not repeat facts already in memory unless they changed. At most 12 updates. Write in the language of the story.`;

export function buildExtractionUser(p: { names: string[]; existing: string; transcript: string }): string {
  return `Characters: ${p.names.join(', ') || '(none)'}\n\nEXISTING MEMORY:\n${p.existing || '(empty)'}\n\nNEW MESSAGES:\n${p.transcript}`;
}

export function parseMemoryUpdates(raw: string): MemoryDraft[] {
  let s = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('Модель не вернула JSON с обновлениями памяти');
  s = s.slice(a, b + 1);
  let j: { updates?: unknown };
  try {
    j = JSON.parse(s) as { updates?: unknown };
  } catch {
    throw new Error('Не удалось разобрать ответ модели при обновлении памяти');
  }
  if (!Array.isArray(j.updates)) return [];
  const out: MemoryDraft[] = [];
  for (const u of j.updates.slice(0, 24)) {
    if (!u || typeof u !== 'object') continue;
    const r = u as Record<string, unknown>;
    const kind = r.kind as MemoryKind;
    if (!MEMORY_KINDS.includes(kind) || typeof r.text !== 'string' || !r.text.trim()) continue;
    const subject = typeof r.subject === 'string' ? r.subject.trim().slice(0, 80) : '';
    if (kind !== 'scene' && kind !== 'insight' && kind !== 'timeline' && !subject) continue;
    const field = kind === 'character' ? ((CHARACTER_FIELDS as readonly string[]).includes(String(r.field)) ? String(r.field) : 'bio') : undefined;
    out.push({
      kind,
      subject: subject || (kind === 'scene' ? 'scene' : kind === 'timeline' ? 'событие' : 'вывод'),
      field,
      text: r.text.trim().slice(0, 900),
      secret: r.secret === true || field === 'secrets' || undefined,
      when: typeof r.when === 'string' && r.when.trim() ? r.when.trim().slice(0, 60) : undefined,
      participants: Array.isArray(r.participants) ? r.participants.filter((p): p is string => typeof p === 'string').slice(0, 8) : undefined,
    });
  }
  return out;
}

// ───────── команды /Noxe ─────────
export type NoxeCommand = { name: 'help' | 'characters' | 'character' | 'world' | 'timeline' | 'recap' | 'secrets' | 'insights' | 'scene' | 'pinned' | 'update' | 'compress'; arg: string };
const ALIAS: Record<string, NoxeCommand['name']> = {
  help: 'help', помощь: 'help',
  characters: 'characters', персонажи: 'characters',
  character: 'character', персонаж: 'character',
  world: 'world', мир: 'world',
  timeline: 'timeline', хронология: 'timeline',
  recap: 'recap', итоги: 'recap',
  secrets: 'secrets', секреты: 'secrets',
  insights: 'insights', выводы: 'insights',
  scene: 'scene', сцена: 'scene',
  pinned: 'pinned', закреплённое: 'pinned',
  update: 'update', обновить: 'update',
  compress: 'compress', сжать: 'compress',
};

export function parseNoxeCommand(text: string): NoxeCommand | null {
  const m = /^\/noxe(?:\s+([\s\S]*))?$/i.exec(text.trim());
  if (!m) return null;
  const parts = (m[1] ?? '').trim().split(/\s+/).filter(Boolean);
  const first = norm(parts[0] ?? 'help');
  if (first === 'timeline' && norm(parts[1] ?? '') === 'recap') return { name: 'recap', arg: '' };
  const name = ALIAS[first];
  if (!name) return { name: 'help', arg: '' };
  return { name, arg: parts.slice(1).join(' ') };
}

export const HELP_TEXT = `**Команды памяти NOXE**
- \`/Noxe characters\` — карточки персонажей
- \`/Noxe character Имя\` — один персонаж
- \`/Noxe world\` — память мира
- \`/Noxe timeline\` — хронология; \`/Noxe timeline recap\` — краткие итоги
- \`/Noxe scene\` — текущая сцена
- \`/Noxe insights\` — долговременные выводы
- \`/Noxe secrets\` — секреты (видите только вы)
- \`/Noxe pinned\` — закреплённые факты
- \`/Noxe update\` — обновить память сейчас
- \`/Noxe compress\` — сжать старые события`;

/** Ответ команды просмотра (без обращения к модели). Для update/compress возвращает null — их выполняет сервис. */
export function renderNoxeCommand(cmd: NoxeCommand, entries: MemoryEntry[]): string | null {
  const act = entries.filter(live);
  const none = '_Пока пусто._';
  const list = (es: MemoryEntry[], f: (e: MemoryEntry) => string) => (es.length ? es.map((e) => `- ${f(e)}${e.pinned ? ' 📌' : ''}${e.manual ? ' ✎' : ''}`).join('\n') : none);
  switch (cmd.name) {
    case 'help':
      return HELP_TEXT;
    case 'characters':
    case 'character': {
      const target = norm(cmd.arg);
      const cs = act.filter((e) => e.kind === 'character' && !e.secret && (cmd.name === 'characters' || norm(e.subject) === target));
      if (!cs.length) return cmd.name === 'character' ? `Про «${cmd.arg}» в памяти ничего нет.` : none;
      return [...new Set(cs.map((e) => e.subject))]
        .map((n) => `**${n}**\n${list(cs.filter((e) => e.subject === n), (e) => `${FIELD_LABEL[e.field ?? 'bio'] ?? e.field}: ${e.text}`)}`)
        .join('\n\n');
    }
    case 'world':
      return list(act.filter((e) => e.kind === 'world'), (e) => `**${e.subject}**: ${e.text}`);
    case 'scene':
      return list(act.filter((e) => e.kind === 'scene'), (e) => e.text);
    case 'insights':
      return list(act.filter((e) => e.kind === 'insight'), (e) => e.text);
    case 'secrets':
      return list(act.filter((e) => e.secret), (e) => `**${e.subject}**: ${e.text}`);
    case 'pinned':
      return list(act.filter((e) => e.pinned), (e) => line(e));
    case 'timeline':
      return list(act.filter((e) => e.kind === 'timeline').sort((a, b) => a.createdAt - b.createdAt), (e) => line(e));
    case 'recap': {
      const tl = act.filter((e) => e.kind === 'timeline').sort((a, b) => a.createdAt - b.createdAt);
      const compressed = entries.filter((e) => e.kind === 'timeline' && e.archived).length;
      return tl.length ? `**Итоги по хронологии** (событий: ${tl.length}${compressed ? `, ещё ${compressed} свёрнуто` : ''})\n${tl.map((e, i) => `${i + 1}. ${line(e)}`).join('\n')}` : none;
    }
    default:
      return null;
  }
}
