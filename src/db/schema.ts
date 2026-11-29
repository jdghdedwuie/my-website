import Dexie, { type EntityTable } from 'dexie';
import type {
  Chat,
  CharacterRecord,
  Message,
  Persona,
  Preset,
  Variant,
  WorldInfoBook,
} from '@/types';

export interface SettingRow {
  key: string;
  value: unknown;
}

export class AppDB extends Dexie {
  chats!: EntityTable<Chat, 'id'>;
  messages!: EntityTable<Message, 'id'>;
  variants!: EntityTable<Variant, 'id'>;
  characters!: EntityTable<CharacterRecord, 'id'>;
  worldInfo!: EntityTable<WorldInfoBook, 'id'>;
  presets!: EntityTable<Preset, 'id'>;
  settings!: EntityTable<SettingRow, 'key'>;
  personas!: EntityTable<Persona, 'id'>;

  constructor() {
    super('rp-client');
    // v1. Любое изменение схемы — новый this.version(n) + upgrade(), старые не трогаем.
    this.version(1).stores({
      chats: 'id, updatedAt, deletedAt',
      messages: 'id, chatId, [chatId+createdAt], deletedAt',
      variants: 'id, messageId',
      characters: 'id, name, *tags, deletedAt',
      worldInfo: 'id, scope, ownerId',
      presets: 'id, name',
      settings: 'key',
      personas: 'id, name',
    });
  }
}

export const db = new AppDB();
