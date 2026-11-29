import { useSettings } from '@/features/settings/useSettings';
import en from './en';
import ru from './ru';

export type Lang = 'ru' | 'en';
export type Key = keyof typeof ru;
const dicts: Record<Lang, Record<Key, string>> = { ru, en };

/** Перевод по ключу. Язык берётся из настроек; компоненты вызывают useLang(), чтобы перерисоваться при смене. */
export function t(key: Key, params?: Record<string, string | number>): string {
  const lang = useSettings.getState().settings.lang;
  let s = dicts[lang]?.[key] ?? ru[key];
  if (params) for (const [k, v] of Object.entries(params)) s = s.replaceAll(`{${k}}`, String(v));
  return s;
}

export const useLang = (): Lang => useSettings((s) => s.settings.lang);
