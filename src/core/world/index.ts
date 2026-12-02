/**
 * Конструктор миров — чистая логика (без БД и React).
 * Мир — это книга лора (scope: 'world') с описанием и записями по разделам. Подключается к чатам через Chat.worldIds.
 */
import type { LoreEntry, WorldCategory, WorldInfoBook } from '@/types';

export const CATEGORIES: { id: WorldCategory; label: string; hint: string }[] = [
  { id: 'lore', label: 'Лор', hint: 'Общие сведения о мире, мифы, магия, технологии' },
  { id: 'geography', label: 'География', hint: 'Страны, города, места, карта' },
  { id: 'history', label: 'История', hint: 'Прошлое мира, эпохи, войны' },
  { id: 'organizations', label: 'Организации', hint: 'Фракции, гильдии, ордена, власть' },
  { id: 'rules', label: 'Правила мира', hint: 'Законы физики, магии, общества, табу' },
  { id: 'events', label: 'Важные события', hint: 'То, что случилось и влияет на сюжет' },
  { id: 'characters', label: 'Персонажи мира', hint: 'Значимые NPC, их роль и мотивы' },
];
export const categoryLabel = (c?: WorldCategory) => CATEGORIES.find((x) => x.id === c)?.label ?? 'Без раздела';

export const LIMITS = { entries: 2000, name: 120, keys: 20, key: 80, content: 8000, description: 6000, file: 2_000_000 };

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const isCategory = (v: unknown): v is WorldCategory => CATEGORIES.some((c) => c.id === v);

/**
 * Записи мира для контекста: основа мира всегда включена (constant), остальные — как в лорбуке (по ключам или constant).
 * Название раздела добавляется в начало текста, чтобы модель понимала, о чём запись.
 */
export function worldEntries(book: WorldInfoBook): LoreEntry[] {
  const out: LoreEntry[] = [];
  if (book.description?.trim()) {
    out.push({
      id: `world:${book.id}`,
      name: book.name,
      keys: [],
      content: `[Мир: ${book.name}]\n${book.description.trim()}`,
      priority: 1000,
      enabled: true,
      constant: true,
    });
  }
  for (const e of book.entries) {
    if (!e.enabled || !e.content.trim()) continue;
    const label = e.category ? `${categoryLabel(e.category)}${e.name ? `: ${e.name}` : ''}` : e.name;
    out.push({ ...e, content: label ? `[${label}]\n${e.content}` : e.content });
  }
  return out;
}

/** Нужен ли миру хотя бы один срабатывающий источник — подсказка в редакторе. */
export function worldStats(book: WorldInfoBook) {
  const on = book.entries.filter((e) => e.enabled);
  return {
    total: book.entries.length,
    enabled: on.length,
    constant: on.filter((e) => e.constant).length,
    noKeys: on.filter((e) => !e.constant && e.keys.length === 0).length, // такие записи никогда не сработают
    chars: book.entries.reduce((n, e) => n + e.content.length, 0) + (book.description?.length ?? 0),
  };
}

// ───────────── импорт / экспорт ─────────────
export const WORLD_FORMAT = 'noxe-world';

export function exportWorld(book: WorldInfoBook): string {
  return JSON.stringify(
    {
      format: WORLD_FORMAT,
      version: 1,
      world: {
        name: book.name,
        description: book.description ?? '',
        entries: book.entries.map((e) => ({
          name: e.name ?? '',
          category: e.category,
          keys: e.keys,
          secondaryKeys: e.secondaryKeys ?? [],
          selective: !!e.selective,
          content: e.content,
          priority: e.priority,
          enabled: e.enabled,
          constant: !!e.constant,
        })),
      },
    },
    null,
    2,
  );
}

export class WorldImportError extends Error {}

/**
 * Разбирает файл мира. Файлу не доверяем: только известные поля, жёсткие лимиты, новые id (чужие id не используются),
 * никакого HTML/скриптов — текст остаётся текстом. Возвращает книгу без id (id задаёт вызывающий).
 */
export function parseWorldImport(text: string, newId: () => string): WorldInfoBook {
  if (text.length > LIMITS.file) throw new WorldImportError('Файл слишком большой (максимум 2 МБ).');
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new WorldImportError('Это не JSON-файл мира.');
  }
  const r = raw as { format?: unknown; world?: Record<string, unknown> };
  if (!r || r.format !== WORLD_FORMAT || !r.world || typeof r.world !== 'object')
    throw new WorldImportError('Файл не похож на мир NOXE (нет метки формата).');
  const w = r.world;
  const list = Array.isArray(w.entries) ? (w.entries as unknown[]) : [];
  if (list.length > LIMITS.entries) throw new WorldImportError(`Слишком много записей (максимум ${LIMITS.entries}).`);
  const entries: LoreEntry[] = [];
  for (const x of list) {
    if (!x || typeof x !== 'object') continue;
    const e = x as Record<string, unknown>;
    const content = str(e.content, LIMITS.content);
    if (!content) continue;
    const keys = (Array.isArray(e.keys) ? e.keys : []).map((k) => str(k, LIMITS.key)).filter(Boolean).slice(0, LIMITS.keys);
    const sec = (Array.isArray(e.secondaryKeys) ? e.secondaryKeys : []).map((k) => str(k, LIMITS.key)).filter(Boolean).slice(0, LIMITS.keys);
    entries.push({
      id: newId(),
      name: str(e.name, LIMITS.name) || undefined,
      category: isCategory(e.category) ? e.category : undefined,
      keys,
      secondaryKeys: sec,
      selective: e.selective === true,
      content,
      priority: Number.isFinite(Number(e.priority)) ? Math.max(-1000, Math.min(1000, Math.round(Number(e.priority)))) : 0,
      enabled: e.enabled !== false,
      constant: e.constant === true,
    });
  }
  return {
    id: newId(),
    name: str(w.name, LIMITS.name) || 'Импортированный мир',
    scope: 'world',
    description: str(w.description, LIMITS.description),
    entries,
    updatedAt: Date.now(),
  };
}

/** Какие миры подключены к чату (с учётом удалённых). */
export function chatWorlds(books: WorldInfoBook[], worldIds: string[] | undefined): WorldInfoBook[] {
  const set = new Set(worldIds ?? []);
  return books.filter((b) => b.scope === 'world' && !b.deletedAt && set.has(b.id));
}
