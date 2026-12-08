/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Адрес сервера NOXE (воркер), зашитый в сборку. Если задан, вход в приложение обязателен. */
  readonly VITE_BACKEND_URL?: string;
}
