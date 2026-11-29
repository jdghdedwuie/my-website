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
  updatedAt: number;
  deletedAt?: number | null;
}

export interface Message {
  id: ID;
  chatId: ID;
  role: Role;
  /** 'error' — системное сообщение об ошибке; в контекст модели не попадает. */
  kind: 'normal' | 'error';
  characterId?: ID;
  activeVariantId: ID;
  parentId?: ID | null;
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
}

export interface WorldInfoBook {
  id: ID;
  name: string;
  /** global — всегда активна; character — у персонажей чата; chat — только для одного чата. */
  scope: 'global' | 'character' | 'chat';
  ownerId?: ID;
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
