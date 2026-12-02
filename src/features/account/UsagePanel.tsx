import { useEffect, useState } from 'react';
import { summarizeUsage, type UsageSummary } from '@/core/usage';
import { db } from '@/db/schema';
import { useAccount } from '@/lib/account';
import { Button } from '@/ui/button';

interface Usage {
  days: { day: string; requests: number; errors: number }[];
  models: { model: string; requests: number }[];
  platform: { plan: string; limit: number; used: number };
}

const fmt = (n: number) => n.toLocaleString('ru-RU');

/** Статистика: запросы через сервер (его счётчики) и токены (считаются у вас в браузере по сохранённым ответам). */
export function UsagePanel({ backend }: { backend: string }) {
  const call = useAccount((s) => s.call);
  const [u, setU] = useState<Usage | null>(null);
  const [err, setErr] = useState('');
  const [local, setLocal] = useState<UsageSummary | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    call<Usage>(backend, '/usage?days=30')
      .then((r) => alive && setU(r))
      .catch((e) => alive && setErr(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [backend, call]);

  // Полный проход по ответам может быть долгим при большой истории — поэтому только по кнопке.
  const countTokens = async () => {
    setBusy(true);
    try {
      const rows = await db.variants.toArray();
      setLocal(summarizeUsage(rows, Date.now() - 30 * 86400_000));
    } finally {
      setBusy(false);
    }
  };

  const total = u?.days.reduce((a, d) => a + d.requests, 0) ?? 0;
  const errors = u?.days.reduce((a, d) => a + d.errors, 0) ?? 0;
  const max = Math.max(1, ...(u?.days.map((d) => d.requests) ?? [1]));

  return (
    <div className="space-y-2">
      {err && <p className="text-xs text-ember-500">{err}</p>}
      {u && (
        <>
          <p className="text-sm">
            За 30 дней: {fmt(total)} запросов{errors ? `, из них ошибок ${fmt(errors)}` : ''}.
          </p>
          <p className="text-xs text-ink-500">
            API платформы сегодня: {fmt(u.platform.used)} из {fmt(u.platform.limit)} ({u.platform.plan === 'premium' ? 'Premium' : 'бесплатный'} тариф).
            Лимит обновляется раз в сутки по UTC (в 03:00 по Москве).
          </p>
          <div className="flex h-16 items-end gap-0.5" aria-label="Запросы по дням">
            {u.days.map((d) => (
              <div key={d.day} title={`${d.day}: ${d.requests}`} className="flex-1 rounded-sm bg-tide-500/70" style={{ height: `${Math.max(6, (d.requests / max) * 100)}%` }} />
            ))}
          </div>
          {u.models.length > 0 && (
            <ul className="space-y-1 text-sm">
              {u.models.slice(0, 8).map((m) => (
                <li key={m.model} className="flex justify-between gap-2">
                  <span className="min-w-0 truncate">{m.model}</span>
                  <span className="text-ink-500">{fmt(m.requests)}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      <Button size="sm" variant="outline" disabled={busy} onClick={() => void countTokens()}>
        {busy ? 'Считаю…' : 'Посчитать токены на этом устройстве'}
      </Button>
      {local && (
        <div className="text-sm">
          <p>
            Ответов: {fmt(local.replies)} · токенов в запросах: {fmt(local.promptTokens)} · в ответах: {fmt(local.completionTokens)}
          </p>
          <ul className="mt-1 space-y-0.5 text-xs text-ink-500">
            {local.byModel.slice(0, 8).map((m) => (
              <li key={m.model}>
                {m.model}: {fmt(m.replies)} отв., {fmt(m.promptTokens + m.completionTokens)} ток.
              </li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-ink-500">Считается только по этому устройству; провайдеры без данных о токенах не учитываются.</p>
        </div>
      )}
    </div>
  );
}
