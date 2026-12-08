import { create } from 'zustand';
import { DEFAULT_BACKEND } from '@/lib/config';
import { db } from '@/db/schema';
import { ALL_TOOL_NAMES } from '@/core/tools';
import type { Caps } from '@/providers/capabilities';

export interface AppSettings {
  baseUrl: string;
  apiKey: string;
  model: string;
  maxContext: number;
  reserveForReply: number;
  /** Базовый системный промпт — используется, если не выбран пресет. */
  systemPrompt: string;
  temperature: number;
  defaultPersonaId: string;
  activePresetId: string;
  onboarded: boolean;
  lang: 'ru' | 'en';
  /** Ручные переопределения capabilities текущей модели поверх автоопределения. */
  capsOverride: Partial<Caps>;
  toolsEnabled: boolean;
  enabledTools: string[];
  toolsMaxIterations: number;
  searchProvider: 'wikipedia' | 'tavily';
  searchLang: string;
  tavilyKey: string;
  /** Напоминать о резервной копии раз в неделю. */
  backupReminder: boolean;
  lastBackupAt: number;
  /** С какого момента идёт отсчёт недели до первого напоминания. */
  backupAnchorAt: number;
  presetsSeeded: boolean;
  /** Адрес сервера NOXE (воркер), например https://noxe.имя.workers.dev. Пусто — только прямой режим. */
  backendUrl: string;
  /** off — ключ на устройстве; own — свой ключ из хранилища сервера; platform — API платформы. */
  gatewayMode: 'off' | 'own' | 'platform';
  gatewayKeyId: string;
  /** Автоматически вести память чата (тратит запросы к модели). */
  memoryAuto: boolean;
  /** Через сколько новых сообщений обновлять память. */
  memoryEvery: number;
}

export const DEFAULT_SETTINGS: AppSettings = {
  baseUrl: 'https://openrouter.ai/api/v1',
  apiKey: '',
  model: '',
  maxContext: 0,
  reserveForReply: 1024,
  systemPrompt: 'Ты — ролевой партнёр. Оставайся в образе и продолжай историю.',
  temperature: 0.75,
  defaultPersonaId: '',
  activePresetId: '',
  onboarded: false,
  lang: 'ru',
  capsOverride: {},
  toolsEnabled: false,
  enabledTools: ALL_TOOL_NAMES,
  toolsMaxIterations: 6,
  searchProvider: 'wikipedia',
  searchLang: 'ru',
  tavilyKey: '',
  backupReminder: true,
  lastBackupAt: 0,
  backupAnchorAt: 0,
  presetsSeeded: false,
  backendUrl: DEFAULT_BACKEND,
  gatewayMode: DEFAULT_BACKEND ? 'platform' : 'off',
  gatewayKeyId: '',
  memoryAuto: true,
  memoryEvery: 6,
};

interface SettingsState {
  settings: AppSettings;
  loaded: boolean;
  load: () => Promise<void>;
  save: (patch: Partial<AppSettings>) => Promise<void>;
}

export const useSettings = create<SettingsState>((set, get) => ({
  settings: DEFAULT_SETTINGS,
  loaded: false,
  load: async () => {
    const row = await db.settings.get('app');
    const saved = row?.value as Partial<AppSettings> | undefined;
    const merged = { ...DEFAULT_SETTINGS, ...saved };
    if (DEFAULT_BACKEND && !merged.backendUrl) merged.backendUrl = DEFAULT_BACKEND; // адрес сервера из сборки подставляется сам
    // Пользователи M1/M2 с уже настроенным ключом онбординг проходить не должны.
    if (saved?.apiKey && saved.onboarded === undefined) merged.onboarded = true;
    set({ settings: merged, loaded: true });
  },
  save: async (patch) => {
    const next = { ...get().settings, ...patch };
    set({ settings: next });
    await db.settings.put({ key: 'app', value: next });
  },
}));
