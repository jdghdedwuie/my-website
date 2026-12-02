import { describe, expect, it } from 'vitest';
import {
  formatMemory,
  mergeIncoming,
  parseMemoryUpdates,
  parseNoxeCommand,
  pickForCompression,
  renderNoxeCommand,
  selectMemory,
} from '../src/core/memory/index';
import type { MemoryEntry } from '../src/types';

let n = 0;
const ctx = (extra = {}) => ({ chatId: 'c1', now: 1000, asOf: 900, uid: () => `id${++n}`, ...extra });
const count = (s: string) => Math.ceil(s.length / 4);
const entry = (p: Partial<MemoryEntry>): MemoryEntry => ({
  id: `e${++n}`, chatId: 'c1', kind: 'world', subject: 'x', text: 't', createdAt: ++n, updatedAt: 1, ...p,
});

describe('mergeIncoming', () => {
  it('обновляет факт персонажа на месте, а не дублирует', () => {
    const a = mergeIncoming([], [{ kind: 'character', subject: 'Алиса', field: 'personality', text: 'Дерзкая' }], ctx());
    const b = mergeIncoming(a.upserts, [{ kind: 'character', subject: 'алиса', field: 'personality', text: 'Дерзкая, но добрая' }], ctx({ now: 2000 }));
    expect(b.upserts).toHaveLength(1);
    expect(b.upserts[0]!.id).toBe(a.upserts[0]!.id);
    expect(b.upserts[0]!.text).toBe('Дерзкая, но добрая');
  });
  it('закреплённое и ручное не перезаписывается автоматикой — конфликт', () => {
    const pinned = entry({ kind: 'character', subject: 'Боб', field: 'bio', text: 'Сирота', pinned: true });
    const manual = entry({ kind: 'world', subject: 'Замок', text: 'Стоит на севере', manual: true });
    const r = mergeIncoming([pinned, manual], [
      { kind: 'character', subject: 'Боб', field: 'bio', text: 'Принц' },
      { kind: 'world', subject: 'Замок', text: 'Стоит на юге' },
    ], ctx());
    expect(r.upserts).toHaveLength(0);
    expect(r.conflicts).toHaveLength(2);
  });
  it('пользовательская правка (manual) перезаписывает и сама становится ручной', () => {
    const e = entry({ kind: 'world', subject: 'Замок', text: 'старое', pinned: true });
    const r = mergeIncoming([e], [{ kind: 'world', subject: 'Замок', text: 'новое' }], ctx({ manual: true }));
    expect(r.upserts[0]!.text).toBe('новое');
    expect(r.upserts[0]!.manual).toBe(true);
  });
  it('почти одинаковые события хронологии не дублируются, разные добавляются по порядку', () => {
    const a = mergeIncoming([], [
      { kind: 'timeline', subject: '', text: 'Алиса нашла ключ в подвале' },
      { kind: 'timeline', subject: '', text: 'Алиса нашла ключ в подвале замка' },
      { kind: 'timeline', subject: '', text: 'Боб ушёл в лес' },
    ], ctx());
    expect(a.upserts).toHaveLength(2);
    expect(a.upserts[0]!.createdAt < a.upserts[1]!.createdAt).toBeTruthy();
  });
  it('секреты помечаются, сцена — одна на чат', () => {
    const a = mergeIncoming([], [{ kind: 'character', subject: 'Ева', field: 'secrets', text: 'Шпионка' }, { kind: 'scene', subject: 'x', text: 'Таверна, вечер' }], ctx());
    expect(a.upserts[0]!.secret).toBe(true);
    const b = mergeIncoming(a.upserts, [{ kind: 'scene', subject: 'y', text: 'Улица, ночь' }], ctx());
    expect(b.upserts).toHaveLength(1);
    expect(b.upserts[0]!.text).toBe('Улица, ночь');
  });
});

describe('selectMemory + formatMemory', () => {
  const all = [
    entry({ kind: 'character', subject: 'Алиса', field: 'personality', text: 'Дерзкая' }),
    entry({ kind: 'character', subject: 'Ева', field: 'secrets', text: 'Шпионка короны', secret: true }),
    entry({ kind: 'world', subject: 'Замок Вальден', text: 'Крепость на скале' }),
    entry({ kind: 'world', subject: 'Река', text: 'Широкая и холодная' }),
    entry({ kind: 'timeline', subject: 'событие', text: 'Алиса нашла ключ', when: 'день 1' }),
    entry({ kind: 'insight', subject: 'вывод', text: 'Алиса не доверяет Бобу', pinned: true }),
  ];
  it('находит нужное по смыслу слов (в т.ч. по падежам) и держит бюджет', () => {
    const sel = selectMemory(all, { query: 'Они подошли к замку', names: [], budget: 1000, count });
    expect(sel.some((e) => e.subject === 'Замок Вальден')).toBe(true);
    expect(sel.some((e) => e.subject === 'Река')).toBe(false);
    const tiny = selectMemory(all, { query: 'замок', names: ['Алиса'], budget: 12, count });
    expect(tiny.reduce((s, e) => s + count(e.text) + 2, 0) <= 12).toBe(true);
  });
  it('закреплённое попадает всегда; архивные и удалённые — никогда', () => {
    const sel = selectMemory([...all, entry({ kind: 'world', subject: 'Старое', text: 'замок', archived: true }), entry({ kind: 'world', subject: 'Мёртвое', text: 'замок', deletedAt: 5 })], { query: 'замок', names: [], budget: 1000, count });
    expect(sel.some((e) => e.pinned)).toBe(true);
    expect(sel.some((e) => e.subject === 'Старое' || e.subject === 'Мёртвое')).toBe(false);
  });
  it('секреты вынесены в отдельный раздел и не смешиваются с карточкой персонажа', () => {
    const txt = formatMemory(all);
    const secretsAt = txt.indexOf('## Character secrets');
    expect(secretsAt).toBeGreaterThan(0);
    expect(txt.slice(0, secretsAt)).not.toContain('Шпионка');
    expect(txt.slice(secretsAt)).toContain('Шпионка короны');
    expect(txt.slice(secretsAt)).toContain('Do not reveal');
  });
});

describe('команды /Noxe', () => {
  it('разбор', () => {
    expect(parseNoxeCommand('/Noxe characters')).toEqual({ name: 'characters', arg: '' });
    expect(parseNoxeCommand('/noxe timeline recap')).toEqual({ name: 'recap', arg: '' });
    expect(parseNoxeCommand('/Noxe персонаж Алиса')).toEqual({ name: 'character', arg: 'Алиса' });
    expect(parseNoxeCommand('/Noxe')?.name).toBe('help');
    expect(parseNoxeCommand('привет /Noxe')).toBeNull();
  });
  it('просмотр: секреты не попадают в /Noxe characters, но видны в /Noxe secrets', () => {
    const es = [entry({ kind: 'character', subject: 'Ева', field: 'secrets', text: 'Шпионка', secret: true }), entry({ kind: 'character', subject: 'Ева', field: 'bio', text: 'Воровка' })];
    expect(renderNoxeCommand({ name: 'characters', arg: '' }, es)).not.toContain('Шпионка');
    expect(renderNoxeCommand({ name: 'secrets', arg: '' }, es)).toContain('Шпионка');
    expect(renderNoxeCommand({ name: 'update', arg: '' }, es)).toBeNull();
  });
  it('recap считает свёрнутые события', () => {
    const es = [entry({ kind: 'timeline', text: 'A', createdAt: 1 }), entry({ kind: 'timeline', text: 'B', archived: true, createdAt: 2 })];
    expect(renderNoxeCommand({ name: 'recap', arg: '' }, es)).toContain('ещё 1 свёрнуто');
  });
});

describe('ответ модели и сжатие', () => {
  it('разбирает JSON в обёртке и отбрасывает мусор', () => {
    const raw = 'Вот:\n```json\n{"updates":[{"kind":"character","subject":"Алиса","text":"Рыжая"},{"kind":"bad","text":"x"},{"kind":"world","text":"без темы"},{"kind":"timeline","text":"Бой","when":"ночь"}]}\n```';
    const u = parseMemoryUpdates(raw);
    expect(u).toHaveLength(2);
    expect(u[0]!.field).toBe('bio');
    expect(() => parseMemoryUpdates('нет json')).toThrow('JSON');
  });
  it('сжатие берёт самые старые события, не трогая закреплённые и свежие', () => {
    const tl = Array.from({ length: 70 }, (_, i) => entry({ kind: 'timeline', text: `e${i}`, createdAt: i + 1, pinned: i === 0 }));
    const pick = pickForCompression(tl, { keepRecent: 40, batch: 20 });
    expect(pick).toHaveLength(20);
    expect(pick.some((e) => e.pinned)).toBe(false);
    expect(pickForCompression(tl.slice(0, 50))).toHaveLength(0);
  });
});
