import type { CharacterCardData } from '@/types';

export interface ExtractedCharacter {
  card: CharacterCardData;
  tags: string[];
}

export const EXTRACTION_SYSTEM = `You extract roleplay character cards from a user's story description.
Return ONLY a JSON object of the form:
{"characters":[{"name":"","description":"","personality":"","scenario":"","first_mes":"","tags":[]}]}
Rules: include at most 6 characters that appear or are implied in the text (not the user's own character unless described as a separate character); write every field in the same language as the text; "description" covers appearance, background and role; "personality" is a short trait list; "scenario" is the shared situation; "first_mes" is an in-character opening message; do not invent facts that contradict the text.`;

const s = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/** Достаёт JSON из ответа модели (даже если он обёрнут в ```json ... ``` или сопровождается текстом). */
export function parseExtraction(raw: string): ExtractedCharacter[] {
  const cleaned = raw.replace(/```(?:json)?/gi, '');
  const open = cleaned.search(/[{[]/);
  if (open < 0) throw new Error('В ответе модели нет JSON');
  const closeCh = cleaned[open] === '{' ? '}' : ']';
  const end = cleaned.lastIndexOf(closeCh);
  if (end <= open) throw new Error('JSON в ответе модели оборван');
  let data: unknown;
  try {
    data = JSON.parse(cleaned.slice(open, end + 1));
  } catch {
    throw new Error('Не удалось разобрать JSON из ответа модели');
  }
  const list = Array.isArray(data)
    ? data
    : data && typeof data === 'object' && Array.isArray((data as { characters?: unknown }).characters)
      ? (data as { characters: unknown[] }).characters
      : [];
  const out = list.flatMap((c): ExtractedCharacter[] => {
    if (!c || typeof c !== 'object') return [];
    const o = c as Record<string, unknown>;
    const name = s(o.name);
    if (!name) return [];
    return [
      {
        card: {
          name,
          description: s(o.description),
          personality: s(o.personality) || undefined,
          scenario: s(o.scenario) || undefined,
          first_mes: s(o.first_mes) || undefined,
        },
        tags: Array.isArray(o.tags) ? o.tags.map(s).filter(Boolean) : [],
      },
    ];
  });
  if (!out.length) throw new Error('Модель не нашла персонажей в тексте');
  return out.slice(0, 6);
}
