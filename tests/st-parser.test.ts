import { describe, expect, it } from 'vitest';
import {
  bookToLoreEntries,
  exportCardV2,
  extractPngCard,
  parseCardBytes,
  parseCardJson,
} from '@/core/st-parser';

const v2 = {
  spec: 'chara_card_v2',
  data: {
    name: 'Аня',
    description: 'Описание',
    first_mes: 'Привет, {{user}}!',
    tags: ['фэнтези', 'friend'],
    character_book: {
      name: 'Книга',
      entries: [
        { keys: ['замок'], content: 'Старый замок', enabled: true, insertion_order: 7 },
        { keys: ['меч'], secondary_keys: ['огонь'], selective: true, content: 'Меч', enabled: false, priority: 3 },
        { keys: ['пусто'], content: '', enabled: true },
      ],
    },
  },
};

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  new DataView(out.buffer).setUint32(0, data.length);
  out.set([...type].map((c) => c.charCodeAt(0)), 4);
  out.set(data, 8);
  return out;
}
const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};
const enc = (s: string) => new TextEncoder().encode(s);

describe('st-parser', () => {
  it('читает карточку v2 с character_book', () => {
    const p = parseCardJson(v2);
    expect(p.card.name).toBe('Аня');
    expect(p.tags).toEqual(['фэнтези', 'friend']);
    expect(p.book?.entries.length).toBe(2); // запись без content отброшена
    const lore = bookToLoreEntries(p.book!);
    expect(lore[0]?.priority).toBe(7); // из insertion_order
    expect(lore[1]).toMatchObject({ priority: 3, enabled: false, selective: true, secondaryKeys: ['огонь'] });
  });

  it('читает плоскую карточку v1', () => {
    const p = parseCardJson({ name: 'Боб', description: 'd', first_mes: 'hi' });
    expect(p.card).toMatchObject({ name: 'Боб', description: 'd', first_mes: 'hi' });
  });

  it('ошибка без имени', () => {
    expect(() => parseCardJson({ description: 'x' })).toThrow();
  });

  it('достаёт карточку из PNG (UTF-8, ccv3 приоритетнее chara)', () => {
    const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64');
    const text = (key: string, val: string) => chunk('tEXt', enc(`${key}\0${val}`));
    const png = concat(
      new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk('IHDR', new Uint8Array(13)),
      text('chara', b64({ name: 'Старая', description: '' })),
      text('ccv3', b64({ spec: 'chara_card_v3', data: { name: 'Новая', description: 'ё' } })),
      chunk('IEND', new Uint8Array(0)),
    );
    expect(extractPngCard(png)).toContain('Новая');
    expect(parseCardBytes(png).card.name).toBe('Новая');
  });

  it('PNG без данных персонажа → понятная ошибка', () => {
    const png = concat(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IEND', new Uint8Array(0)));
    expect(() => parseCardBytes(png)).toThrow('нет данных');
  });

  it('экспорт v2 читается обратно', () => {
    const p = parseCardJson(v2);
    const back = parseCardJson(exportCardV2(p.card, p.tags));
    expect(back.card.name).toBe('Аня');
    expect(back.tags).toEqual(p.tags);
  });
});
