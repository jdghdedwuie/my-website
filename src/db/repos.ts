import { bookToLoreEntries, type ParsedCard } from '@/core/st-parser';
import { chatWorlds, worldEntries } from '@/core/world';
import { uid } from '@/lib/uid';
import type { CharacterRecord, Chat, LoreEntry } from '@/types';
import { db } from './schema';

/** Сохраняет импортированного персонажа; встроенный character_book становится отдельной книгой (scope: character). */
export async function saveImportedCharacter(parsed: ParsedCard, avatar?: string): Promise<CharacterRecord> {
  const rec: CharacterRecord = {
    id: uid(),
    name: parsed.card.name,
    avatar,
    card: parsed.card,
    tags: parsed.tags,
    deletedAt: null,
  };
  await db.transaction('rw', db.characters, db.worldInfo, async () => {
    await db.characters.put(rec);
    if (parsed.book?.entries.length) {
      await db.worldInfo.put({
        id: uid(),
        name: parsed.book.name || `${rec.name}: лорбук`,
        scope: 'character',
        ownerId: rec.id,
        entries: bookToLoreEntries(parsed.book),
      });
    }
  });
  return rec;
}

export const loadCharacterBook = (charId: string) =>
  db.worldInfo
    .where('ownerId')
    .equals(charId)
    .filter((b) => b.scope === 'character')
    .first();

/** Активный лор чата: глобальные книги + книги персонажей чата + книги этого чата. */
export async function activeLore(chat: Chat | null): Promise<LoreEntry[]> {
  const ids = new Set(chat?.characterIds ?? []);
  const books = await db.worldInfo.toArray();
  const plain = books
    .filter(
      (b) =>
        !b.deletedAt &&
        (b.scope === 'global' ||
        (b.scope === 'character' && !!b.ownerId && ids.has(b.ownerId)) ||
        (b.scope === 'chat' && !!chat && b.ownerId === chat.id)),
    )
    .flatMap((b) => b.entries);
  // Миры из конструктора: только подключённые к этому чату.
  const worlds = chatWorlds(books, chat?.worldIds).flatMap(worldEntries);
  return [...plain, ...worlds];
}
