import { uid } from '@/lib/uid';
import type { CharacterCardData, LoreEntry } from '@/types';

/** Парсер карточек SillyTavern: Character Card v1/v2/v3 (JSON и PNG с метаданными) + character_book. */

export interface STBookEntry {
  keys: string[];
  secondary_keys?: string[];
  content: string;
  enabled: boolean;
  insertion_order?: number;
  priority?: number;
  constant?: boolean;
  selective?: boolean;
  comment?: string;
}
export interface STBook {
  name?: string;
  entries: STBookEntry[];
}
export interface ParsedCard {
  card: CharacterCardData;
  tags: string[];
  book?: STBook;
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const strArr = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

function parseBook(raw: unknown): STBook | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const b = raw as Record<string, unknown>;
  if (!Array.isArray(b.entries)) return undefined;
  const entries = b.entries.flatMap((e): STBookEntry[] => {
    if (!e || typeof e !== 'object') return [];
    const x = e as Record<string, unknown>;
    const content = str(x.content);
    if (!content) return [];
    return [
      {
        keys: strArr(x.keys),
        secondary_keys: strArr(x.secondary_keys),
        content,
        enabled: x.enabled !== false,
        insertion_order: num(x.insertion_order),
        priority: num(x.priority),
        constant: x.constant === true,
        selective: x.selective === true,
        comment: str(x.comment) ?? str(x.name),
      },
    ];
  });
  return { name: str(b.name), entries };
}

export function parseCardJson(raw: unknown): ParsedCard {
  if (!raw || typeof raw !== 'object') throw new Error('Файл не похож на карточку персонажа');
  const obj = raw as Record<string, unknown>;
  const data = (obj.data && typeof obj.data === 'object' ? obj.data : obj) as Record<string, unknown>;
  const name = str(data.name);
  if (!name) throw new Error('В карточке нет имени персонажа');
  const alt = strArr(data.alternate_greetings);
  const card: CharacterCardData = {
    name,
    description: str(data.description) ?? '',
    personality: str(data.personality),
    scenario: str(data.scenario),
    first_mes: str(data.first_mes),
    mes_example: str(data.mes_example),
    creator_notes: str(data.creator_notes),
    system_prompt: str(data.system_prompt),
    post_history_instructions: str(data.post_history_instructions),
    alternate_greetings: alt.length ? alt : undefined,
    creator: str(data.creator),
    character_version: str(data.character_version),
    extensions:
      data.extensions && typeof data.extensions === 'object'
        ? (data.extensions as Record<string, unknown>)
        : undefined,
  };
  return { card, tags: strArr(data.tags), book: parseBook(data.character_book) };
}

export function bookToLoreEntries(book: STBook): LoreEntry[] {
  return book.entries.map((e) => ({
    id: uid(),
    name: e.comment,
    keys: e.keys,
    secondaryKeys: e.secondary_keys?.length ? e.secondary_keys : undefined,
    selective: e.selective,
    content: e.content,
    priority: e.priority ?? e.insertion_order ?? 0,
    enabled: e.enabled,
    constant: e.constant,
  }));
}

export function loreToBook(entries: LoreEntry[], name?: string) {
  return {
    name,
    entries: entries.map((e, n) => ({
      id: n,
      keys: e.keys,
      secondary_keys: e.secondaryKeys ?? [],
      content: e.content,
      enabled: e.enabled,
      insertion_order: e.priority,
      priority: e.priority,
      constant: e.constant ?? false,
      selective: e.selective ?? false,
      comment: e.name ?? '',
      name: e.name ?? '',
      extensions: {},
    })),
  };
}

export function exportCardV2(card: CharacterCardData, tags: string[], book?: unknown) {
  return {
    spec: 'chara_card_v2',
    spec_version: '2.0',
    data: {
      name: card.name,
      description: card.description,
      personality: card.personality ?? '',
      scenario: card.scenario ?? '',
      first_mes: card.first_mes ?? '',
      mes_example: card.mes_example ?? '',
      creator_notes: card.creator_notes ?? '',
      system_prompt: card.system_prompt ?? '',
      post_history_instructions: card.post_history_instructions ?? '',
      alternate_greetings: card.alternate_greetings ?? [],
      tags,
      creator: card.creator ?? '',
      character_version: card.character_version ?? '',
      extensions: card.extensions ?? {},
      ...(book ? { character_book: book } : {}),
    },
  };
}

const PNG_SIG = [137, 80, 78, 71, 13, 10, 26, 10];
export const isPng = (bytes: Uint8Array) => bytes.length >= 8 && PNG_SIG.every((b, i) => bytes[i] === b);

const latin1 = (u: Uint8Array) => Array.from(u, (c) => String.fromCharCode(c)).join('');

/** Достаёт JSON карточки из tEXt-чанка PNG (`ccv3` приоритетнее `chara`). */
export function extractPngCard(bytes: Uint8Array): string | null {
  if (!isPng(bytes)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 8;
  let chara: string | null = null;
  let ccv3: string | null = null;
  while (pos + 8 <= bytes.length) {
    const len = view.getUint32(pos);
    const type = latin1(bytes.subarray(pos + 4, pos + 8));
    const start = pos + 8;
    const end = start + len;
    if (end > bytes.length) break;
    if (type === 'tEXt') {
      const data = bytes.subarray(start, end);
      const z = data.indexOf(0);
      if (z > 0) {
        const key = latin1(data.subarray(0, z));
        const val = latin1(data.subarray(z + 1));
        if (key === 'chara') chara = val;
        else if (key === 'ccv3') ccv3 = val;
      }
    }
    if (type === 'IEND') break;
    pos = end + 4; // пропускаем CRC
  }
  const b64 = ccv3 ?? chara;
  if (!b64) return null;
  const bin = atob(b64);
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

/** Разбирает файл карточки: PNG с метаданными или JSON. */
export function parseCardBytes(bytes: Uint8Array): ParsedCard {
  let text: string;
  if (isPng(bytes)) {
    const extracted = extractPngCard(bytes);
    if (!extracted) throw new Error('В PNG нет данных персонажа');
    text = extracted;
  } else {
    text = new TextDecoder().decode(bytes);
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('Не удалось прочитать JSON карточки');
  }
  return parseCardJson(json);
}
