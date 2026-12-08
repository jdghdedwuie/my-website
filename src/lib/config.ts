/** Адрес сервера NOXE, зашитый в сборку (GitHub → Settings → Variables → VITE_BACKEND_URL). */
export const DEFAULT_BACKEND: string = (import.meta.env.VITE_BACKEND_URL ?? '').trim().replace(/\/+$/, '');
