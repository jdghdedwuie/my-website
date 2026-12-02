export type ID = string;
export type Role = 'system' | 'user' | 'assistant';

export interface ChatMsg {
  role: Role;
  content: string;
  /** Вложенные изображения (data-URL) — только для сообщений пользователя. */
  images?: string[];
}

export interface Usage {
  promptTokens: number;
  completionTokens: number;
}

export interface GenParams {
  temperature?: number;
  topP?: number;
  maxTokens?: number;
}

/** depth === null → блок стоит на своём месте в порядке сборки; число → инъекция за N сообщений от конца. */
export interface AuthorsNote {
  text: string;
  depth: number | null;
}

export type MemoryKind = 'scene' | 'character' | 'world' | 'timeline' | 'insight';

/** Запись долговременной памяти чата. Принадлежит ровно одному чату. */
export interface MemoryEntry {
  id: ID;
  chatId: ID;
  kind: MemoryKind;
  /** Имя персонажа / тема мира; для scene — 'scene'. */
  subject: string;
  /** Для kind='character': personality | appearance | bio | habits | relations | secrets | knowledge | changes. */
  field?: string;
  text: string;
  /** Секрет персонажа: уходит модели отдельным блоком с запретом раскрывать без причины. */
  secret?: boolean;
  /** Закреплено: автоматика не перезаписывает. */
  pinned?: boolean;
  /** Написано/исправлено пользователем: приоритетнее автоматических обновлений. */
  manual?: boolean;
  when?: string;
  participants?: string[];
  /** auto | import | lore:<название> */
  source?: string;
  sourceMessageId?: ID;
  /** Сжатая запись: оригинал сохранён, но в промпт не идёт. */
  archived?: boolean;
  compressedInto?: ID;
  /** Момент (createdAt последнего учтённого сообщения), на который запись актуальна: нужен для веток «с этого места». */
  asOf?: number;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number | null;
}

/** Загруженный в чат документ с лором; его записи лежат в memory (source = 'lore:<id>'). */
export interface LoreDoc {
  id: ID;
  chatId: ID;
  name: string;
  kind: 'txt' | 'pdf' | 'docx';
  size: number;
  chars: number;
  chunks: number;
  addedAt: number;
  updatedAt: number;
}

export interface Chat {
  id: ID;
  title: string;
  characterIds: ID[];
  personaId?: ID;
  presetId?: ID;
  authorsNote?: AuthorsNote;
  summary?: string;
  /** Скрыть подсказку «создать карточки из описания». */
  hintDismissed?: boolean;
  /** createdAt последнего сообщения, уже учтённого памятью. */
  memoryCursor?: number;
  /** Миры из конструктора, подключённые к этому чату. */
  worldIds?: ID[];
  /** Групповой чат: manual — говорящего выбирает пользователь (по умолчанию); auto — по очерёдности. */
  groupMode?: 'manual' | 'auto';
  updatedAt: number;
  deletedAt?: number | null;
}

export interface Message {
  id: ID;
  chatId: ID;
  role: Role;
  /** 'error' — системное сообщение об ошибке; в контекст модели не попадает. */
  kind: 'normal' | 'error' | 'note';
  characterId?: ID;
  activeVariantId: ID;
  parentId?: ID | null;
  /** Только для kind='error': сообщение, чью перегенерацию нужно повторить (иначе «Повторить» = новый ответ). */
  retryOf?: ID;
  createdAt: number;
  deletedAt?: number | null;
}

export interface ToolStep {
  id: string;
  name: string;
  args: string;
  result?: string;
  error?: boolean;
}

export interface Variant {
  id: ID;
  messageId: ID;
  content: string;
  /** true — ответ оборван (стоп / ошибка на полуслове). */
  partial?: boolean;
  model?: string;
  usage?: Usage;
  attachments?: string[];
  toolSteps?: ToolStep[];
  createdAt: number;
}

/** Поля data из SillyTavern Character Card v2 (v1 читается как плоский вариант). */
export interface CharacterCardData {
  name: string;
  description: string;
  personality?: string;
  scenario?: string;
  first_mes?: string;
  mes_example?: string;
  creator_notes?: string;
  system_prompt?: string;
  post_history_instructions?: string;
  alternate_greetings?: string[];
  creator?: string;
  character_version?: string;
  extensions?: Record<string, unknown>;
}

export interface CharacterRecord {
  id: ID;
  name: string;
  avatar?: string;
  card: CharacterCardData;
  tags: string[];
  deletedAt?: number | null;
}

export interface LoreEntry {
  id: ID;
  name?: string;
  keys: string[];
  secondaryKeys?: string[];
  /** true → запись срабатывает, только если совпал и основной, и один из вторичных ключей. */
  selective?: boolean;
  content: string;
  priority: number;
  enabled: boolean;
  constant?: boolean;
  /** Раздел мира (только для книг-миров; для обычных лорбуков не используется). */
  category?: WorldCategory;
}

export type WorldCategory = 'lore' | 'geography' | 'history' | 'organizations' | 'rules' | 'events' | 'characters';

export interface WorldInfoBook {
  id: ID;
  name: string;
  /**
   * global — всегда активна; character — у персонажей чата; chat — только для одного чата;
   * world — мир из конструктора: подключается к выбранным чатам (Chat.worldIds).
   */
  scope: 'global' | 'character' | 'chat' | 'world';
  ownerId?: ID;
  /** Только для миров: основа мира (жанр, тон, суть). Всегда попадает в контекст подключённых чатов. */
  description?: string;
  updatedAt?: number;
  entries: LoreEntry[];
  deletedAt?: number | null;
}

export interface Preset {
  id: ID;
  name: string;
  systemPrompt: string;
  params: GenParams;
}

export interface Persona {
  id: ID;
  name: string;
  description: string;
  avatar?: string;
  deletedAt?: number | null;
}
