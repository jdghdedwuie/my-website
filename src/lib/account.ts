import { create } from 'zustand';

/** Сессия хранится в localStorage (а не в IndexedDB), чтобы токен не попадал в экспорт/импорт резервных копий. */
const LS = 'noxe.session';
const readToken = () => {
  try {
    return localStorage.getItem(LS) ?? '';
  } catch {
    return '';
  }
};
const writeToken = (t: string) => {
  try {
    if (t) localStorage.setItem(LS, t);
    else localStorage.removeItem(LS);
  } catch {
    /* приватный режим: сессия живёт до закрытия вкладки */
  }
};

export interface AccountUser {
  id: string;
  email: string;
  emailVerified: boolean;
  plan: 'free' | 'premium';
  role: string;
}
export interface RemoteKey {
  id: string;
  label: string;
  baseUrl: string;
  last4: string;
  createdAt: number;
}
export interface SessionInfo {
  id: string;
  created_at: number;
  device: string | null;
  current: boolean;
}

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function apiCall<T = unknown>(
  backend: string,
  path: string,
  opts: { method?: string; body?: unknown; token?: string; headers?: Record<string, string> } = {},
): Promise<T> {
  if (!backend.trim()) throw new ApiError(0, 'Не указан адрес сервера NOXE');
  let res: Response;
  try {
    res = await fetch(`${backend.trim().replace(/\/+$/, '')}/api${path}`, {
      method: opts.method ?? (opts.body ? 'POST' : 'GET'),
      headers: {
        ...opts.headers,
        ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
        ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
      },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'Сервер недоступен: проверьте адрес и интернет');
  }
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    /* пустое тело */
  }
  if (!res.ok) {
    const msg = (data as { error?: { message?: string } } | null)?.error?.message;
    throw new ApiError(res.status, msg ?? `Ошибка сервера (${res.status})`);
  }
  return data as T;
}

interface AccountState {
  token: string;
  user: AccountUser | null;
  /** Вызов API от имени вошедшего пользователя; при 401 сессия сбрасывается. */
  call: <T = unknown>(backend: string, path: string, method?: string, body?: unknown) => Promise<T>;
  login: (backend: string, email: string, password: string) => Promise<void>;
  /** Принять готовую сессию (например, после входа через Google). */
  setSession: (token: string, user: AccountUser) => void;
  restore: (backend: string) => Promise<void>;
  logout: (backend: string, everywhere?: boolean) => Promise<void>;
  clear: () => void;
}

export const useAccount = create<AccountState>((set, get) => ({
  token: readToken(),
  user: null,
  call: async <T,>(backend: string, path: string, method?: string, body?: unknown) => {
    try {
      return await apiCall<T>(backend, path, { method, body, token: get().token });
    } catch (e) {
      if (e instanceof ApiError && e.status === 401 && get().token) get().clear();
      throw e;
    }
  },
  login: async (backend, email, password) => {
    const r = await apiCall<{ token: string; user: AccountUser }>(backend, '/login', { body: { email, password } });
    writeToken(r.token);
    set({ token: r.token, user: r.user });
  },
  setSession: (token, user) => {
    writeToken(token);
    set({ token, user });
  },
  restore: async (backend) => {
    if (!get().token || !backend) return;
    try {
      const r = await get().call<{ user: AccountUser }>(backend, '/me');
      set({ user: r.user });
    } catch {
      /* нет сети — остаёмся «вошедшими», токен проверится при первом запросе */
    }
  },
  logout: async (backend, everywhere) => {
    try {
      await get().call(backend, everywhere ? '/logout-all' : '/logout', 'POST', {});
    } catch {
      /* всё равно выходим локально */
    }
    get().clear();
  },
  clear: () => {
    writeToken('');
    set({ token: '', user: null });
  },
}));
