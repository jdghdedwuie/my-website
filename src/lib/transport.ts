import type { AppSettings } from '@/features/settings/useSettings';
import { useAccount } from './account';

/** Идёт ли генерация через сервер NOXE (ключ хранится и используется на сервере). */
export function gatewayActive(s: AppSettings): boolean {
  if (!s.backendUrl || s.gatewayMode === 'off' || !useAccount.getState().token) return false;
  return s.gatewayMode === 'platform' || !!s.gatewayKeyId;
}

/** Можно ли отправлять запрос: есть модель и либо ключ на устройстве, либо вход через сервер. */
export function isReady(s: AppSettings): boolean {
  return !!s.model && (gatewayActive(s) || !!s.apiKey);
}

/** Параметры подключения для streamChat. */
export function transportFor(s: AppSettings): {
  baseUrl: string;
  apiKey: string;
  url?: string;
  extraBody?: Record<string, unknown>;
} {
  if (gatewayActive(s))
    return {
      baseUrl: s.baseUrl,
      apiKey: useAccount.getState().token,
      url: `${s.backendUrl.replace(/\/+$/, '')}/api/chat`,
      extraBody: s.gatewayMode === 'own' ? { keyId: s.gatewayKeyId } : undefined,
    };
  return { baseUrl: s.baseUrl, apiKey: s.apiKey };
}
