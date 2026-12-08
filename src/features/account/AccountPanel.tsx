import { useCallback, useEffect, useState } from 'react';
import { useNav } from '@/features/nav/useNav';
import { useToast } from '@/features/nav/useToast';
import { useSettings } from '@/features/settings/useSettings';
import { DEFAULT_BACKEND } from '@/lib/config';
import { apiCall, useAccount, type RemoteKey, type SessionInfo } from '@/lib/account';
import { Button } from '@/ui/button';
import { Field, Input } from '@/ui/input';
import { Modal } from '@/ui/modal';
import { ModelPicker } from './ModelPicker';
import { UsagePanel } from './UsagePanel';

const H = ({ children }: { children: string }) => (
  <h3 className="pt-2 text-sm font-semibold uppercase tracking-wide text-ink-500">{children}</h3>
);
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const PROVIDERS = [
  { name: 'Z.ai', url: 'https://api.z.ai/api/paas/v4' },
  { name: 'Z.ai Coding', url: 'https://api.z.ai/api/coding/paas/v4' },
  { name: 'OpenRouter', url: 'https://openrouter.ai/api/v1' },
  { name: 'OpenAI', url: 'https://api.openai.com/v1' },
];

export function AccountPanel({ onClose }: { onClose: () => void }) {
  const { settings, save } = useSettings();
  const { token, user, login, restore, logout, call, clear } = useAccount();
  const resetToken = useNav((s) => s.accountToken);
  const toast = useToast.getState().show;
  const [backend, setBackend] = useState(settings.backendUrl);
  const [mode, setMode] = useState<'login' | 'register' | 'forgot' | 'reset'>(resetToken ? 'reset' : 'login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState(resetToken?.token ?? '');
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState('');
  const [error, setError] = useState('');
  const [keys, setKeys] = useState<RemoteKey[]>([]);
  const [sessions, setSessions] = useState<SessionInfo[]>([]);
  const [nk, setNk] = useState({ label: '', baseUrl: PROVIDERS[0]!.url, apiKey: '' });
  const [delPw, setDelPw] = useState('');

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError('');
    setInfo('');
    try {
      await fn();
    } catch (e) {
      setError(msg(e));
    } finally {
      setBusy(false);
    }
  };
  const saveBackend = async () => {
    const v = backend.trim().replace(/\/+$/, '');
    setBackend(v);
    await save({ backendUrl: v });
    return v;
  };

  const refresh = useCallback(async () => {
    const b = useSettings.getState().settings.backendUrl;
    if (!b || !useAccount.getState().token) return;
    try {
      await restore(b);
      const k = await call<{ keys: RemoteKey[] }>(b, '/keys');
      const s = await call<{ sessions: SessionInfo[] }>(b, '/sessions');
      setKeys(k.keys);
      setSessions(s.sessions);
    } catch (e) {
      setError(msg(e));
    }
  }, [restore, call]);
  useEffect(() => void refresh(), [refresh, token]);

  const authBox = (
    <>
      <div className="flex gap-2">
        {(['login', 'register'] as const).map((m) => (
          <Button key={m} size="sm" variant={mode === m ? 'primary' : 'ghost'} onClick={() => setMode(m)}>
            {m === 'login' ? 'Вход' : 'Регистрация'}
          </Button>
        ))}
      </div>
      {mode !== 'reset' && (
        <Field label="E-mail">
          <Input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
      )}
      {(mode === 'login' || mode === 'register') && (
        <Field label={mode === 'register' ? 'Пароль (от 10 символов)' : 'Пароль'}>
          <Input
            type="password"
            autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
      )}
      {mode === 'reset' && (
        <>
          <Field label="Код из письма">
            <Input value={code} onChange={(e) => setCode(e.target.value)} />
          </Field>
          <Field label="Новый пароль (от 10 символов)">
            <Input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
        </>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="primary"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              const b = await saveBackend();
              if (mode === 'login') {
                await login(b, email.trim(), password);
                setPassword('');
              } else if (mode === 'register') {
                const r = await apiCall<{ message: string }>(b, '/register', { body: { email: email.trim(), password } });
                setInfo(`${r.message} Откройте письмо и перейдите по ссылке, затем войдите.`);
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
            })
          }
        >
          {mode === 'login' ? 'Войти' : mode === 'register' ? 'Создать аккаунт' : mode === 'forgot' ? 'Отправить письмо' : 'Сменить пароль'}
        </Button>
        {mode === 'login' && (
          <Button size="md" onClick={() => setMode('forgot')}>
            Забыли пароль?
          </Button>
        )}
        {mode === 'forgot' && (
          <Button onClick={() => setMode('reset')}>У меня есть код</Button>
        )}
      </div>
    </>
  );

  const picked = keys.find((k) => k.id === settings.gatewayKeyId);

  const account = user && (
    <>
      <div className="rounded-2xl bg-ink-900 p-4 text-sm">
        <div className="font-medium text-ink-100">{user.email}</div>
        <div className="text-ink-500">
          Тариф: {user.plan === 'premium' ? 'Premium' : 'Бесплатный'}
          {!user.emailVerified && ' · почта не подтверждена'}
        </div>
      </div>

      {(user.role === 'owner' || user.role === 'admin') && (
        <Button onClick={() => useNav.getState().setAdminOpen(true)}>Админ-панель</Button>
      )}

      <H>Откуда брать ответы модели</H>
      <div className="flex flex-wrap gap-2">
        {(
          [
            ['off', 'Ключ на устройстве'],
            ['own', 'Мой ключ с сервера'],
            ['platform', 'API платформы NOXE'],
          ] as const
        ).map(([m, label]) => (
          <Button key={m} size="sm" variant={settings.gatewayMode === m ? 'primary' : 'ghost'} onClick={() => void save({ gatewayMode: m })}>
            {label}
          </Button>
        ))}
      </div>
      {settings.gatewayMode === 'own' && (
        <Field label="Ключ">
          <select
            className="w-full rounded-lg border border-ink-700 bg-ink-900 px-3 py-2 text-ink-100"
            value={settings.gatewayKeyId}
            onChange={(e) => void save({ gatewayKeyId: e.target.value })}
          >
            <option value="">— выберите —</option>
            {keys.map((k) => (
              <option key={k.id} value={k.id}>
                {k.label} (…{k.last4})
              </option>
            ))}
          </select>
        </Field>
      )}
      {settings.gatewayMode !== 'off' && (
        <ModelPicker
          key={settings.gatewayMode + settings.gatewayKeyId}
          backend={settings.backendUrl}
          keyId={settings.gatewayMode === 'own' ? settings.gatewayKeyId : ''}
          model={settings.model}
          onPick={(id) => void save({ model: id })}
        />
      )}
      {settings.gatewayMode === 'own' && picked && <p className="text-xs text-ink-500">Адрес API: {picked.baseUrl}</p>}

      <H>Использование</H>
      <UsagePanel backend={settings.backendUrl} />

      <H>Мои ключи на сервере</H>
      <p className="text-xs text-ink-500">Ключ хранится в зашифрованном виде и никогда не возвращается в приложение.</p>
      {keys.map((k) => (
        <div key={k.id} className="flex items-center justify-between rounded-xl bg-ink-900 px-3 py-2 text-sm">
          <span className="min-w-0 truncate">
            {k.label} · …{k.last4}
          </span>
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              void run(async () => {
                await call(settings.backendUrl, `/keys/${k.id}`, 'DELETE');
                if (settings.gatewayKeyId === k.id) await save({ gatewayKeyId: '' });
                await refresh();
              })
            }
          >
            Удалить
          </Button>
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        {PROVIDERS.map((p) => (
          <Button key={p.url} size="sm" variant={nk.baseUrl === p.url ? 'primary' : 'ghost'} onClick={() => setNk({ ...nk, baseUrl: p.url })}>
            {p.name}
          </Button>
        ))}
      </div>
      <Field label="API URL провайдера">
        <Input value={nk.baseUrl} onChange={(e) => setNk({ ...nk, baseUrl: e.target.value })} />
      </Field>
      <Field label="Название (необязательно)">
        <Input value={nk.label} onChange={(e) => setNk({ ...nk, label: e.target.value })} />
      </Field>
      <Field label="API-ключ">
        <Input type="password" autoComplete="off" value={nk.apiKey} onChange={(e) => setNk({ ...nk, apiKey: e.target.value })} />
      </Field>
      <Button
        variant="primary"
        disabled={busy || nk.apiKey.trim().length < 8}
        onClick={() =>
          void run(async () => {
            const r = await call<{ id: string }>(settings.backendUrl, '/keys', 'POST', {
              apiKey: nk.apiKey.trim(),
              baseUrl: nk.baseUrl.trim(),
              label: nk.label.trim() || undefined,
            });
            setNk({ ...nk, apiKey: '', label: '' });
            await save({ gatewayMode: 'own', gatewayKeyId: r.id });
            await refresh();
            toast('Ключ сохранён на сервере и выбран');
          })
        }
      >
        Сохранить ключ
      </Button>

      <H>Сессии</H>
      {sessions.map((s) => (
        <div key={s.id} className="flex items-center justify-between gap-2 rounded-xl bg-ink-900 px-3 py-2 text-xs">
          <span className="min-w-0 truncate">
            {s.current ? 'Это устройство · ' : ''}
            {s.device || 'неизвестное устройство'} · {new Date(s.created_at * 1000).toLocaleDateString()}
          </span>
          {!s.current && (
            <Button size="sm" variant="outline" onClick={() => void run(async () => { await call(settings.backendUrl, `/sessions/${s.id}`, 'DELETE'); await refresh(); })}>
              Завершить
            </Button>
          )}
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => void logout(settings.backendUrl)}>Выйти</Button>
        <Button onClick={() => void logout(settings.backendUrl, true)}>Выйти на всех устройствах</Button>
      </div>

      <H>Удаление аккаунта</H>
      <p className="text-xs text-ink-500">Удалятся аккаунт, ключи и сессии на сервере. Переписки лежат только на ваших устройствах.</p>
      <Field label="Пароль для подтверждения">
        <Input type="password" autoComplete="current-password" value={delPw} onChange={(e) => setDelPw(e.target.value)} />
      </Field>
      <Button
        variant="danger"
        disabled={busy || !delPw}
        onClick={() =>
          void run(async () => {
            await call(settings.backendUrl, '/account', 'DELETE', { password: delPw });
            clear();
            await save({ gatewayMode: 'off', gatewayKeyId: '' });
            setDelPw('');
            toast('Аккаунт удалён');
          })
        }
      >
        Удалить аккаунт
      </Button>
    </>
  );

  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title="Аккаунт" footer={<Button onClick={onClose}>Закрыть</Button>}>
      {!DEFAULT_BACKEND && (
        <Field label="Адрес сервера NOXE (воркер)">
          <Input
            value={backend}
            placeholder="https://noxe.ваше-имя.workers.dev"
            onChange={(e) => setBackend(e.target.value)}
            onBlur={() => void saveBackend()}
          />
        </Field>
      )}
      {token && user ? account : authBox}
      {info && <p className="rounded-xl bg-tide-600/10 p-3 text-sm text-ink-100">{info}</p>}
      {error && <p className="whitespace-pre-wrap rounded-xl bg-ember-500/10 p-3 text-sm text-ember-500">{error}</p>}
    </Modal>
  );
}
