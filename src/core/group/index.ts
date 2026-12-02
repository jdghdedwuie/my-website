/**
 * Несколько персонажей в одном RP — чистая логика очерёдности (без БД и React).
 * Правила простые и предсказуемые, без вызова модели (бесплатно и мгновенно):
 *  1. Если в последнем сообщении назван персонаж — отвечает он (первый по тексту).
 *  2. Иначе отвечает тот, кто молчал дольше всех (не говорившие вовсе — раньше всех, в порядке чата).
 */
export interface GChar {
  id: string;
  name: string;
}
export interface GMsg {
  role: 'user' | 'assistant' | 'system';
  content: string;
  characterId?: string;
}

const norm = (s: string) => s.toLowerCase().replace(/ё/g, 'е');
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Основы имени для поиска в тексте. Русские имена склоняются («Алия» → «Алию», «Алией»), поэтому у слов от 4 букв
 * отбрасывается последняя буква (допустимое окончание до 2 букв), от 6 — две (до 3 букв). Короткие имена (3 буквы)
 * ищутся только целиком: иначе «Кай» находился бы в слове «Каймак». Слова из 1–2 букв («де», «фон») не используются.
 */
function nameParts(name: string): { stem: string; tail: number }[] {
  const out = new Map<string, number>();
  for (const w of norm(name).split(/[^\p{L}\p{N}]+/u).filter((x) => x.length >= 3)) {
    if (w.length >= 6) out.set(w.slice(0, -2), 3);
    else if (w.length >= 4) out.set(w.slice(0, -1), 2);
    else out.set(w, 0);
  }
  return [...out].map(([stem, tail]) => ({ stem, tail }));
}
export const nameStems = (name: string): string[] => nameParts(name).map((p) => p.stem);

/** Персонажи, названные в тексте, в порядке первого упоминания. Совпадение — с начала слова и с коротким окончанием. */
export function mentioned(text: string, chars: GChar[]): GChar[] {
  const t = norm(text);
  const hits: { c: GChar; pos: number }[] = [];
  for (const c of chars) {
    let best = -1;
    for (const { stem, tail } of nameParts(c.name)) {
      const m = new RegExp(`(^|[^\\p{L}\\p{N}])${esc(stem)}\\p{L}{0,${tail}}(?![\\p{L}\\p{N}])`, 'u').exec(t);
      if (m) {
        const pos = m.index + m[1]!.length;
        if (best < 0 || pos < best) best = pos;
      }
    }
    if (best >= 0) hits.push({ c, pos: best });
  }
  return hits.sort((a, b) => a.pos - b.pos).map((h) => h.c);
}

/** Для каждого персонажа — номер его последнего ответа (-1, если ещё не говорил). */
function lastSpoke(chars: GChar[], history: GMsg[]): Map<string, number> {
  const m = new Map(chars.map((c) => [c.id, -1]));
  history.forEach((x, i) => {
    if (x.role === 'assistant' && x.characterId && m.has(x.characterId)) m.set(x.characterId, i);
  });
  return m;
}

/** Персонажи по давности молчания: сначала те, кто не говорил вовсе, затем говорившие давнее всех. */
export function byQuietest(chars: GChar[], history: GMsg[]): GChar[] {
  const spoke = lastSpoke(chars, history);
  return chars
    .map((c, order) => ({ c, order, at: spoke.get(c.id)! }))
    .sort((a, b) => a.at - b.at || a.order - b.order)
    .map((x) => x.c);
}

/** Кто отвечает следующим. Возвращает id персонажа. */
export function pickSpeaker(chars: GChar[], history: GMsg[]): string | undefined {
  if (chars.length === 0) return undefined;
  if (chars.length === 1) return chars[0]!.id;
  const last = history[history.length - 1];
  // Если последним говорил персонаж, он не отвечает сам себе, даже если назвал своё имя.
  const self = last?.role === 'assistant' ? last.characterId : undefined;
  const text = last && last.role !== 'system' ? last.content : '';
  const named = mentioned(text, chars).filter((c) => c.id !== self);
  if (named.length) return named[0]!.id;
  const order = byQuietest(chars, history).filter((c) => c.id !== self);
  return (order[0] ?? chars[0]!).id;
}

/** Порядок реплик в «круге»: сначала названные в последнем сообщении, затем остальные от самого молчаливого. */
export function roundOrder(chars: GChar[], history: GMsg[]): string[] {
  const last = history[history.length - 1];
  const text = last && last.role === 'user' ? last.content : '';
  const named = mentioned(text, chars);
  const rest = byQuietest(
    chars.filter((c) => !named.some((n) => n.id === c.id)),
    history,
  );
  return [...named, ...rest].map((c) => c.id);
}
