import { useCallback, useEffect, useState } from 'react';
import { useSettings } from '@/features/settings/useSettings';
import { apiCall, ApiError, useAccount } from '@/lib/account';
import { Button } from '@/ui/button';
import { Check, Field, Input } from '@/ui/input';
import { Modal } from '@/ui/modal';

type Tab = 'overview' | 'users' | 'providers' | 'settings' | 'audit' | 'security';
const TABS: [Tab, string][] = [
  ['overview', 'Обзор'],
  ['users', 'Пользователи'],
  ['providers', 'Провайдеры'],
  ['settings', 'Настройки'],
  ['audit', 'Журнал'],
  ['security', 'Безопасность'],
];

interface AdminUser {
  id: string;
  email: string;
  emailVerified: boolean;
  plan: 'free' | 'premium';
  planUntil: number | null;
  role: string;
  disabled: boolean;
  createdAt: number;
  requestsToday: number;
}
interface Overview {
  users: { total: number; verified: number; premium: number; disabled: number; new7d: number; activeSessions: number };
  today: { requests: Record<string, number>; errors: Record<string, number>; rateLimited: Record<string, number>; loginFail: number };
  series: { day: string; req: number }[];
}
interface Provider {
  host: string;
  ok7d: number;
  err7d: number;
  okToday: number;
  errToday: number;
  lastError: { ts: number; status: number } | null;
  disabled: boolean;
}
interface Cfg {
  freeDaily: number | null;
  premiumDaily: number | null;
  platformEnabled: boolean;
  maintenance: boolean;
  disabledModels: string[];
  disabledProviders: string[];
}
interface AuditEntry {
  id: number;
  ts: number;
  actorEmail: string | null;
  actor: string;
  action: string;
  target: string | null;
  meta: unknown;
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const date = (s: number) => new Date(s * 1000).toLocaleString('ru');
const sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);
const Card = ({ title, value }: { title: string; value: string | number }) => (
  <div className="rounded-xl bg-ink-900 p-3">
    <div className="text-xs text-ink-500">{title}</div>
    <div className="text-lg font-semibold text-ink-100">{value}</div>
  </div>
);

export function AdminPanel({ onClose }: { onClose: () => void }) {
  const backend = useSettings((s) => s.settings.backendUrl);
  const token = useAccount((s) => s.token);
  const me = useAccount((s) => s.user);
  // Админ-токен живёт только в памяти вкладки (30 минут на сервере) и нигде не сохраняется.
  const [adminToken, setAdminToken] = useState('');
  const [password, setPassword] = useState('');
  const [tab, setTab] = useState<Tab>('overview');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // Стабильная ссылка: иначе вкладки, зависящие от onError, перезагружали бы данные на каждый рендер.
  const fail = useCallback((e: unknown) => setError(msg(e)), []);

  const adm = useCallback(
    async <T,>(path: string, method?: string, body?: unknown): Promise<T> => {
      try {
        return await apiCall<T>(backend, `/admin${path}`, { method, body, token, headers: { 'X-Admin-Token': adminToken } });
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) setAdminToken('');
        throw e;
      }
    },
    [backend, token, adminToken],
  );

  if (!me || (me.role !== 'owner' && me.role !== 'admin'))
    return (
      <Modal open onOpenChange={(o) => !o && onClose()} title="Админ-панель" footer={<Button onClick={onClose}>Закрыть</Button>}>
        <p className="text-sm text-ink-500">Недостаточно прав.</p>
      </Modal>
    );

  if (!adminToken)
    return (
      <Modal open onOpenChange={(o) => !o && onClose()} title="Вход в админ-панель" footer={<Button onClick={onClose}>Закрыть</Button>}>
        <p className="text-sm text-ink-500">Для доступа нужно повторно ввести пароль. Сессия админки действует 30 минут.</p>
        <Field label="Пароль">
          <Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Button
          variant="primary"
          disabled={busy || !password}
          onClick={async () => {
            setBusy(true);
            setError('');
            try {
              const r = await apiCall<{ adminToken: string }>(backend, '/admin/login', { body: { password }, token });
              setAdminToken(r.adminToken);
              setPassword('');
            } catch (e) {
              setError(msg(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          Войти
        </Button>
        {error && <p className="rounded-xl bg-ember-500/10 p-3 text-sm text-ember-500">{error}</p>}
      </Modal>
    );

  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title="Админ-панель"
      footer={
        <>
          <Button onClick={async () => { await adm('/logout', 'POST', {}).catch(() => 0); setAdminToken(''); }}>Выйти из админки</Button>
          <Button onClick={onClose}>Закрыть</Button>
        </>
      }
    >
      <p className="text-xs text-ink-500">Переписки пользователей и их API-ключи недоступны администратору: на сервере их нет в открытом виде. Все действия записываются в журнал.</p>
      <div className="flex flex-wrap gap-1">
        {TABS.map(([k, l]) => (
          <Button key={k} size="sm" variant={tab === k ? 'primary' : 'ghost'} onClick={() => { setTab(k); setError(''); }}>
            {l}
          </Button>
        ))}
      </div>
      {error && <p className="rounded-xl bg-ember-500/10 p-3 text-sm text-ember-500">{error}</p>}
      {tab === 'overview' && <OverviewTab adm={adm} onError={fail} />}
      {tab === 'users' && <UsersTab adm={adm} isOwner={me.role === 'owner'} onError={fail} />}
      {tab === 'providers' && <ProvidersTab adm={adm} onError={fail} />}
      {tab === 'settings' && <SettingsTab adm={adm} onError={fail} />}
      {tab === 'audit' && <AuditTab adm={adm} onError={fail} />}
      {tab === 'security' && <SecurityTab adm={adm} onError={fail} />}
    </Modal>
  );
}

type Adm = <T>(path: string, method?: string, body?: unknown) => Promise<T>;
interface TabProps {
  adm: Adm;
  onError: (e: unknown) => void;
}

function useLoad<T>(adm: Adm, path: string, onError: (e: unknown) => void) {
  const [data, setData] = useState<T | null>(null);
  const load = useCallback(() => adm<T>(path).then(setData).catch(onError), [adm, path, onError]);
  useEffect(() => void load(), [load]);
  return [data, load] as const;
}

function OverviewTab({ adm, onError }: TabProps) {
  const [o] = useLoad<Overview>(adm, '/overview', onError);
  if (!o) return <p className="text-sm text-ink-500">Загрузка…</p>;
  const max = Math.max(1, ...o.series.map((s) => s.req));
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        <Card title="Пользователей" value={o.users.total} />
        <Card title="Подтвердили почту" value={o.users.verified} />
        <Card title="Premium" value={o.users.premium} />
        <Card title="Новых за 7 дней" value={o.users.new7d} />
        <Card title="Активных сессий" value={o.users.activeSessions} />
        <Card title="Заблокировано" value={o.users.disabled} />
        <Card title="Запросов сегодня" value={sum(o.today.requests)} />
        <Card title="Ошибок генерации" value={sum(o.today.errors)} />
      </div>
      <div className="rounded-xl bg-ink-900 p-3">
        <div className="mb-2 text-xs text-ink-500">Запросов к моделям за 7 дней</div>
        <div className="flex h-20 items-end gap-1">
          {o.series.map((s) => (
            <div key={s.day} className="flex flex-1 flex-col items-center gap-1" title={`${s.day}: ${s.req}`}>
              <div className="w-full rounded bg-tide-500/70" style={{ height: `${Math.max(4, (s.req / max) * 100)}%` }} />
              <span className="text-[10px] text-ink-500">{s.day.slice(8)}</span>
            </div>
          ))}
        </div>
      </div>
      <p className="text-xs text-ink-500">Срабатываний лимитов сегодня: {sum(o.today.rateLimited)} · неудачных входов: {o.today.loginFail}</p>
    </div>
  );
}

function UsersTab({ adm, isOwner, onError }: TabProps & { isOwner: boolean }) {
  const [q, setQ] = useState('');
  const [list, setList] = useState<AdminUser[]>([]);
  const [days, setDays] = useState('30');
  const load = useCallback(() => adm<{ users: AdminUser[] }>(`/users?q=${encodeURIComponent(q)}`).then((r) => setList(r.users)).catch(onError), [adm, q, onError]);
  useEffect(() => void load(), [load]);
  const upd = (id: string, body: object) => adm(`/users/${id}`, 'POST', body).then(load).catch(onError);
  return (
    <div className="space-y-2">
      <Input placeholder="Поиск по e-mail" value={q} onChange={(e) => setQ(e.target.value)} />
      <Field label="Срок Premium при выдаче (дней, пусто — бессрочно)">
        <Input inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value.replace(/\D/g, ''))} />
      </Field>
      {list.map((u) => (
        <div key={u.id} className="space-y-2 rounded-xl bg-ink-900 p-3 text-sm">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="truncate font-medium text-ink-100">{u.email}</div>
              <div className="text-xs text-ink-500">
                {u.role !== 'user' ? `${u.role} · ` : ''}
                {u.plan === 'premium' ? `Premium${u.planUntil ? ` до ${new Date(u.planUntil * 1000).toLocaleDateString('ru')}` : ''}` : 'Бесплатный'}
                {!u.emailVerified && ' · почта не подтверждена'}
                {u.disabled && ' · заблокирован'} · запросов сегодня {u.requestsToday} · с {new Date(u.createdAt * 1000).toLocaleDateString('ru')}
              </div>
            </div>
          </div>
          {u.role !== 'owner' && (
            <div className="flex flex-wrap gap-1">
              {u.plan === 'premium' ? (
                <Button size="sm" onClick={() => void upd(u.id, { plan: 'free' })}>Снять Premium</Button>
              ) : (
                <Button size="sm" onClick={() => void upd(u.id, { plan: 'premium', days: days ? Number(days) : null })}>Выдать Premium</Button>
              )}
              <Button size="sm" variant="outline" onClick={() => { if (window.confirm(`${u.disabled ? 'Разблокировать' : 'Заблокировать'} ${u.email}?`)) void upd(u.id, { disabled: !u.disabled }); }}>
                {u.disabled ? 'Разблокировать' : 'Заблокировать'}
              </Button>
              {isOwner && (
                <Button size="sm" onClick={() => void upd(u.id, { role: u.role === 'admin' ? 'user' : 'admin' })}>
                  {u.role === 'admin' ? 'Снять админа' : 'Сделать админом'}
                </Button>
              )}
            </div>
          )}
        </div>
      ))}
      {!list.length && <p className="text-sm text-ink-500">Никого не найдено.</p>}
    </div>
  );
}

function ProvidersTab({ adm, onError }: TabProps) {
  const [d, load] = useLoad<{ providers: Provider[]; platform: { configured: boolean; host: string | null; enabled: boolean; models: string[] } }>(adm, '/providers', onError);
  if (!d) return <p className="text-sm text-ink-500">Загрузка…</p>;
  return (
    <div className="space-y-2">
      <div className="rounded-xl bg-ink-900 p-3 text-sm">
        <div className="font-medium text-ink-100">API платформы</div>
        <div className="text-xs text-ink-500">
          {d.platform.configured ? `настроен · ${d.platform.host ?? '—'}` : 'ключ платформы не задан'} · {d.platform.enabled ? 'включён' : 'ОТКЛЮЧЁН'}
          {d.platform.models.length ? ` · модели: ${d.platform.models.join(', ')}` : ''}
        </div>
      </div>
      {d.providers.map((p) => {
        const total = p.ok7d + p.err7d;
        const rate = total ? Math.round((p.err7d / total) * 100) : 0;
        return (
          <div key={p.host} className="space-y-1 rounded-xl bg-ink-900 p-3 text-sm">
            <div className="flex items-center justify-between gap-2">
              <span className="min-w-0 truncate font-medium text-ink-100">{p.host}</span>
              <Button size="sm" variant={p.disabled ? 'primary' : 'outline'} onClick={() => void adm('/providers/disable', 'POST', { host: p.host, disabled: !p.disabled }).then(load).catch(onError)}>
                {p.disabled ? 'Включить' : 'Отключить'}
              </Button>
            </div>
            <div className="text-xs text-ink-500">
              Сегодня: успешно {p.okToday}, ошибок {p.errToday} · 7 дней: {total} запросов, ошибок {rate}%
              {p.lastError && ` · последняя ошибка ${date(p.lastError.ts)} (код ${p.lastError.status || 'сеть'})`}
              {p.disabled && ' · ОТКЛЮЧЁН администратором'}
            </div>
          </div>
        );
      })}
      {!d.providers.length && <p className="text-sm text-ink-500">Запросов к провайдерам пока не было.</p>}
    </div>
  );
}

function SettingsTab({ adm, onError }: TabProps) {
  const [d, load] = useLoad<{ settings: Cfg; defaults: { freeDaily: number; premiumDaily: number } }>(adm, '/settings', onError);
  const [free, setFree] = useState('');
  const [prem, setPrem] = useState('');
  const [models, setModels] = useState('');
  useEffect(() => {
    if (!d) return;
    setFree(d.settings.freeDaily == null ? '' : String(d.settings.freeDaily));
    setPrem(d.settings.premiumDaily == null ? '' : String(d.settings.premiumDaily));
    setModels(d.settings.disabledModels.join(', '));
  }, [d]);
  if (!d) return <p className="text-sm text-ink-500">Загрузка…</p>;
  const save = (body: object) => adm('/settings', 'POST', body).then(load).catch(onError);
  const num = (s: string) => (s.trim() === '' ? null : Number(s));
  return (
    <div className="space-y-3">
      <Check label="API платформы включён" checked={d.settings.platformEnabled} onChange={(v) => void save({ platformEnabled: v })} />
      <Check label="Технические работы (доступ только админам)" checked={d.settings.maintenance} onChange={(v) => void save({ maintenance: v })} />
      <Field label={`Запросов в сутки, бесплатный тариф (пусто — по умолчанию ${d.defaults.freeDaily})`}>
        <Input inputMode="numeric" value={free} onChange={(e) => setFree(e.target.value.replace(/\D/g, ''))} />
      </Field>
      <Field label={`Запросов в сутки, Premium (пусто — по умолчанию ${d.defaults.premiumDaily})`}>
        <Input inputMode="numeric" value={prem} onChange={(e) => setPrem(e.target.value.replace(/\D/g, ''))} />
      </Field>
      <Field label="Отключённые модели (через запятую)">
        <Input value={models} onChange={(e) => setModels(e.target.value)} />
      </Field>
      <Button variant="primary" onClick={() => void save({ freeDaily: num(free), premiumDaily: num(prem), disabledModels: models.split(',').map((x) => x.trim()).filter(Boolean) })}>
        Сохранить
      </Button>
    </div>
  );
}

function AuditTab({ adm, onError }: TabProps) {
  const [d] = useLoad<{ entries: AuditEntry[] }>(adm, '/audit?limit=100', onError);
  if (!d) return <p className="text-sm text-ink-500">Загрузка…</p>;
  return (
    <div className="space-y-1">
      {d.entries.map((e) => (
        <div key={e.id} className="rounded-lg bg-ink-900 px-3 py-2 text-xs">
          <div className="text-ink-100">
            {e.action} <span className="text-ink-500">· {e.actorEmail ?? e.actor}</span>
          </div>
          <div className="text-ink-500">
            {date(e.ts)}
            {e.target ? ` · ${e.target.slice(0, 36)}` : ''}
            {e.meta ? ` · ${JSON.stringify(e.meta).slice(0, 200)}` : ''}
          </div>
        </div>
      ))}
      {!d.entries.length && <p className="text-sm text-ink-500">Журнал пуст.</p>}
    </div>
  );
}

function SecurityTab({ adm, onError }: TabProps) {
  const [d] = useLoad<{
    loginFailByIp: { key: string; n: number }[];
    rateLimited: { key: string; n: number }[];
    usersWithManyErrors: { id: string; email: string | null; n: number }[];
    heavyUsers: { id: string; email: string | null; n: number }[];
  }>(adm, '/security', onError);
  if (!d) return <p className="text-sm text-ink-500">Загрузка…</p>;
  const Rows = ({ title, rows }: { title: string; rows: { label: string; n: number }[] }) => (
    <div className="rounded-xl bg-ink-900 p-3 text-sm">
      <div className="mb-1 font-medium text-ink-100">{title}</div>
      {rows.length ? rows.map((r) => <div key={r.label} className="flex justify-between text-xs text-ink-300"><span className="truncate">{r.label}</span><span>{r.n}</span></div>) : <div className="text-xs text-ink-500">Ничего подозрительного.</div>}
    </div>
  );
  return (
    <div className="space-y-2">
      <p className="text-xs text-ink-500">Данные за сегодня (UTC). IP-адреса хранятся только в виде хэша.</p>
      <Rows title="Неудачные входы по источникам" rows={d.loginFailByIp.map((r) => ({ label: r.key, n: r.n }))} />
      <Rows title="Срабатывания лимитов" rows={d.rateLimited.map((r) => ({ label: r.key, n: r.n }))} />
      <Rows title="Много ошибок генерации (≥10)" rows={d.usersWithManyErrors.map((r) => ({ label: r.email ?? r.id, n: r.n }))} />
      <Rows title="Очень много запросов (≥200)" rows={d.heavyUsers.map((r) => ({ label: r.email ?? r.id, n: r.n }))} />
    </div>
  );
}
