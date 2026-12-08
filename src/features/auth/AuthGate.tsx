import { useEffect, useRef, useState } from 'react';
import { useNav } from '@/features/nav/useNav';
import { useSettings } from '@/features/settings/useSettings';
import { apiCall, useAccount, type AccountUser } from '@/lib/account';
import { cn } from '@/lib/utils';
import { Button } from '@/ui/button';
import { Input } from '@/ui/input';

type Mode = 'login' | 'register' | 'forgot' | 'reset';

interface GoogleId {
  accounts: {
    id: {
      initialize: (o: { client_id: string; callback: (r: { credential: string }) => void; ux_mode?: string }) => void;
      renderButton: (el: HTMLElement, o: Record<string, unknown>) => void;
    };
  };
}
const gsi = () => (window as unknown as { google?: GoogleId }).google;

let gsiLoading: Promise<void> | undefined;
function loadGsi(): Promise<void> {
  if (gsi()) return Promise.resolve();
  gsiLoading ??= new Promise<void>((resolve, reject) => {
    const el = document.createElement('script');
    el.src = 'https://accounts.google.com/gsi/client';
    el.async = true;
    el.onload = () => resolve();
    el.onerror = () => {
      gsiLoading = undefined;
      reject(new Error('Не удалось загрузить вход Google'));
    };
    document.head.appendChild(el);
  });
  return gsiLoading;
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Экран входа: пока человек не вошёл (Google или почта), остальное приложение не показывается. */
export function AuthGate() {
  const { settings, save } = useSettings();
  const resetToken = useNav((s) => s.accountToken);
  const login = useAccount((s) => s.login);
  const setSession = useAccount((s) => s.setSession);
  const [backend, setBackend] = useState(settings.backendUrl);
  const [mode, setMode] = useState<Mode>(resetToken ? 'reset' : 'login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState(resetToken?.token ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [googleId, setGoogleId] = useState('');
  const btnRef = useRef<HTMLDivElement>(null);
  const backendUrl = settings.backendUrl;

  const afterLogin = async () => {
    // Вошли — по умолчанию отвечает модель платформы, пока человек не добавит свой ключ.
    const s = useSettings.getState().settings;
    if (s.gatewayMode === 'off' && !s.apiKey) await save({ gatewayMode: 'platform' });
  };

  // Узнаём у сервера, включён ли вход через Google, и рисуем официальную кнопку.
  useEffect(() => {
    if (!backendUrl) return;
    let dead = false;
    apiCall<{ googleClientId?: string }>(backendUrl, '/config')
      .then((c) => !dead && setGoogleId(c.googleClientId ?? ''))
      .catch(() => undefined);
    return () => {
      dead = true;
    };
  }, [backendUrl]);

  useEffect(() => {
    if (!googleId || !backendUrl || mode === 'reset') return;
    let dead = false;
    loadGsi()
      .then(() => {
        const g = gsi();
        if (dead || !g || !btnRef.current) return;
        g.accounts.id.initialize({
          client_id: googleId,
          callback: (r) => {
            setBusy(true);
            setError('');
            apiCall<{ token: string; user: AccountUser }>(backendUrl, '/google', { body: { credential: r.credential } })
              .then(async (res) => {
                setSession(res.token, res.user);
                await afterLogin();
              })
              .catch((e) => setError(msg(e)))
              .finally(() => setBusy(false));
          },
        });
        btnRef.current.innerHTML = '';
        g.accounts.id.renderButton(btnRef.current, {
          theme: 'filled_black',
          size: 'large',
          shape: 'pill',
          text: 'continue_with',
          width: Math.min(320, Math.max(220, btnRef.current.clientWidth || 300)),
          locale: 'ru',
        });
      })
      .catch((e) => !dead && setError(msg(e)));
    return () => {
      dead = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [googleId, backendUrl, mode]);

  const submit = async () => {
    setBusy(true);
    setError('');
    setInfo('');
    try {
      let b = backendUrl;
      if (!b) {
        b = backend.trim().replace(/\/+$/, '');
        if (!b) throw new Error('Укажите адрес сервера NOXE');
        await save({ backendUrl: b });
      }
      if (mode === 'login') {
        await login(b, email.trim(), password);
        setPassword('');
        await afterLogin();
      } else if (mode === 'register') {
        const r = await apiCall<{ message: string }>(b, '/register', { body: { email: email.trim(), password } });
        setInfo(`${r.message} Откройте письмо, подтвердите адрес и войдите.`);
        setPassword('');
        setMode('login');
      } else if (mode === 'forgot') {
        const r = await apiCall<{ message: string }>(b, '/password/forgot', { body: { email: email.trim() } });
        setInfo(r.message);
      } else {
        await apiCall(b, '/password/reset', { body: { token: code.trim(), password } });
        setInfo('Пароль изменён. Войдите с новым паролем.');
        setPassword('');
        setMode('login');
      }
    } catch (e) {
      setError(msg(e));
    } finally {
      setBusy(false);
    }
  };

  const title = mode === 'register' ? 'Создать аккаунт' : mode === 'forgot' ? 'Восстановление пароля' : mode === 'reset' ? 'Новый пароль' : 'Вход в NOXE';
  const cta = mode === 'login' ? 'Войти' : mode === 'register' ? 'Зарегистрироваться' : mode === 'forgot' ? 'Отправить письмо' : 'Сменить пароль';
  const showTabs = mode === 'login' || mode === 'register';

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-ink-950 px-5 pb-[calc(1.5rem+var(--safe-b))] pt-[calc(2rem+env(safe-area-inset-top))]">
      <div className="mx-auto flex min-h-full w-full max-w-sm flex-col justify-center gap-5">
        <div className="text-center">
          <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-tide-600 text-2xl font-bold text-white">N</div>
          <h1 className="text-2xl font-semibold">{title}</h1>
          <p className="mt-1 text-sm text-ink-500">
            {mode === 'login' || mode === 'register' ? 'Войдите, чтобы чаты, модели и ключи были под рукой на любом устройстве' : 'Мы пришлём ссылку на почту'}
          </p>
        </div>

        {showTabs && (
          <div className="grid grid-cols-2 rounded-full bg-ink-800 p-1 text-sm">
            {(['login', 'register'] as const).map((m) => (
              <button
                key={m}
                onClick={() => {
                  setMode(m);
                  setError('');
                  setInfo('');
                }}
                className={cn('h-9 rounded-full font-medium transition', mode === m ? 'bg-ink-700 text-ink-100' : 'text-ink-500')}
              >
                {m === 'login' ? 'Вход' : 'Регистрация'}
              </button>
            ))}
          </div>
        )}

        {showTabs && googleId && (
          <>
            <div ref={btnRef} className="flex min-h-[44px] w-full justify-center" />
            <div className="flex items-center gap-3 text-xs text-ink-500">
              <span className="h-px flex-1 bg-ink-700" />
              или по почте
              <span className="h-px flex-1 bg-ink-700" />
            </div>
          </>
        )}

        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          {!backendUrl && (
            <Input placeholder="Адрес сервера NOXE: https://….workers.dev" value={backend} onChange={(e) => setBackend(e.target.value)} />
          )}
          {mode !== 'reset' && (
            <Input type="email" autoComplete="email" placeholder="E-mail" value={email} onChange={(e) => setEmail(e.target.value)} />
          )}
          {mode === 'reset' && <Input placeholder="Код из письма" value={code} onChange={(e) => setCode(e.target.value)} />}
          {mode !== 'forgot' && (
            <Input
              type="password"
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              placeholder={mode === 'login' ? 'Пароль' : 'Пароль (от 10 символов)'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          )}
          <Button type="submit" variant="primary" size="lg" className="w-full" disabled={busy}>
            {busy ? 'Подождите…' : cta}
          </Button>
        </form>

        {info && <p className="rounded-xl bg-tide-600/10 p-3 text-sm text-ink-100">{info}</p>}
        {error && <p className="whitespace-pre-wrap rounded-xl bg-ember-500/10 p-3 text-sm text-ember-500">{error}</p>}

        <div className="flex justify-center gap-4 text-sm text-ink-500">
          {mode === 'login' && <button onClick={() => setMode('forgot')}>Забыли пароль?</button>}
          {mode === 'forgot' && (
            <>
              <button onClick={() => setMode('reset')}>У меня есть код</button>
              <button onClick={() => setMode('login')}>Назад</button>
            </>
          )}
          {mode === 'reset' && <button onClick={() => setMode('login')}>Назад</button>}
        </div>
      </div>
    </div>
  );
}
