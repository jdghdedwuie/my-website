import { describe, expect, it } from 'vitest';
import { chatWorlds, exportWorld, parseWorldImport, worldEntries, worldStats } from '@/core/world';
import type { WorldInfoBook } from '@/types';

let n = 0;
const id = () => `id${++n}`;
const world = (): WorldInfoBook => ({
  id: 'w1',
  name: 'Эрин',
  scope: 'world',
  description: 'Тёмное фэнтези.',
  entries: [
    { id: 'a', name: 'Город Эрин', category: 'geography', keys: ['эрин'], content: 'Порт на скалах.', priority: 0, enabled: true },
    { id: 'b', category: 'rules', keys: [], content: 'Магия стоит жизни.', priority: 5, enabled: true, constant: true },
    { id: 'c', category: 'history', keys: ['война'], content: 'Выключена.', priority: 0, enabled: false },
    { id: 'd', category: 'lore', keys: [], content: 'Не сработает никогда.', priority: 0, enabled: true },
  ],
});

describe('конструктор миров', () => {
  it('основа мира всегда в контексте, записи помечены разделом, выключенные пропущены', () => {
    const e = worldEntries(world());
    expect(e).toHaveLength(4); // основа + a + b + d (c выключена)
    expect(e[0]!.constant).toBe(true);
    expect(e[0]!.content).toContain('Тёмное фэнтези');
    expect(e[1]!.content).toContain('[География: Город Эрин]');
    expect(e[2]!.content).toContain('[Правила мира]');
  });

  it('статистика находит записи, которые никогда не сработают', () => {
    const s = worldStats(world());
    expect(s.total).toBe(4);
    expect(s.enabled).toBe(3);
    expect(s.noKeys).toBe(1);
  });

  it('экспорт → импорт сохраняет содержимое, но выдаёт новые id', () => {
    const w = parseWorldImport(exportWorld(world()), id);
    expect(w.name).toBe('Эрин');
    expect(w.scope).toBe('world');
    expect(w.entries).toHaveLength(4);
    expect(w.entries[0]!.category).toBe('geography');
    expect(w.entries.some((x) => x.id === 'a')).toBe(false);
    expect(w.id).not.toBe('w1');
  });

  it('импорт не доверяет файлу: чужой формат, мусор и лимиты', () => {
    expect(() => parseWorldImport('не json', id)).toThrow('JSON');
    expect(() => parseWorldImport('{"format":"other","world":{}}', id)).toThrow('формат');
    const many = JSON.stringify({ format: 'noxe-world', world: { entries: Array.from({ length: 2001 }, () => ({ content: 'x' })) } });
    expect(() => parseWorldImport(many, id)).toThrow('много');
    const w = parseWorldImport(
      JSON.stringify({
        format: 'noxe-world',
        world: {
          name: 'x'.repeat(500),
          scope: 'global',
          id: 'steal',
          entries: [
            { content: '<img src=x onerror=alert(1)>', category: 'hack', priority: 99999, keys: ['k'.repeat(300)], evil: 1 },
            { content: '   ' },
            null,
          ],
        },
      }),
      id,
    );
    expect(w.name).toHaveLength(120);
    expect(w.scope).toBe('world'); // область из файла игнорируется
    expect(w.id).not.toBe('steal');
    expect(w.entries).toHaveLength(1); // пустая и null отброшены
    expect(w.entries[0]!.category).toBe(undefined); // неизвестный раздел не принимается
    expect(w.entries[0]!.priority).toBe(1000);
    expect(w.entries[0]!.keys[0]).toHaveLength(80);
    expect(Object.keys(w.entries[0]!).includes('evil')).toBe(false);
  });

  it('к чату подключаются только выбранные и неудалённые миры', () => {
    const a = world();
    const b = { ...world(), id: 'w2' };
    const c = { ...world(), id: 'w3', deletedAt: 1 };
    const g: WorldInfoBook = { ...world(), id: 'g', scope: 'global' };
    expect(chatWorlds([a, b, c, g], ['w1', 'w3', 'g']).map((x) => x.id)).toEqual(['w1']);
    expect(chatWorlds([a], undefined)).toHaveLength(0);
  });
});
