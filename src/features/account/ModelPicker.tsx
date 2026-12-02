import { useState } from 'react';
import { filterModels } from '@/core/usage';
import { useAccount } from '@/lib/account';
import { Button } from '@/ui/button';
import { Field, Input } from '@/ui/input';

interface Catalog {
  ok: boolean;
  error?: string;
  models: { id: string; context?: number }[];
}

/**
 * Каталог моделей: запрашивает список у провайдера через сервер (ключ остаётся на сервере).
 * Заодно служит проверкой: если список пришёл — ключ и адрес рабочие.
 */
export function ModelPicker({
  backend,
  keyId,
  model,
  onPick,
}: {
  backend: string;
  /** Пусто — модели платформы. */
  keyId: string;
  model: string;
  onPick: (id: string) => void;
}) {
  const call = useAccount((s) => s.call);
  const [cat, setCat] = useState<Catalog | null>(null);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const load = async () => {
    setBusy(true);
    setErr('');
    try {
      setCat(await call<Catalog>(backend, `/models${keyId ? `?keyId=${encodeURIComponent(keyId)}` : ''}`));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const list = cat?.ok ? filterModels(cat.models, q) : [];
  const known = cat?.ok && cat.models.some((m) => m.id === model);

  return (
    <div className="space-y-2">
      <Field label="Модель">
        <Input value={model} onChange={(e) => onPick(e.target.value)} placeholder="например glm-4.6" />
      </Field>
      <Button size="sm" variant="outline" disabled={busy} onClick={() => void load()}>
        {busy ? 'Загружаю…' : cat ? 'Обновить список' : 'Показать доступные модели и проверить ключ'}
      </Button>
      {err && <p className="text-xs text-ember-500">{err}</p>}
      {cat && !cat.ok && <p className="text-xs text-ember-500">{cat.error || 'Не удалось получить список'}. Модель можно ввести вручную.</p>}
      {cat?.ok && (
        <>
          <p className="text-xs text-ink-500">
            Ключ работает, моделей: {cat.models.length}.{' '}
            {model && !known && 'Выбранной модели нет в списке — проверьте название.'}
          </p>
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Поиск по названию" />
          <div className="max-h-48 space-y-1 overflow-y-auto">
            {list.slice(0, 100).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => onPick(m.id)}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-1.5 text-left text-sm ${
                  m.id === model ? 'bg-tide-500/20 text-tide-500' : 'bg-ink-900 text-ink-100 hover:bg-ink-800'
                }`}
              >
                <span className="min-w-0 truncate">{m.id}</span>
                {m.context ? <span className="ml-2 shrink-0 text-xs text-ink-500">{Math.round(m.context / 1000)}k</span> : null}
              </button>
            ))}
            {list.length === 0 && <p className="text-xs text-ink-500">Ничего не найдено.</p>}
          </div>
        </>
      )}
    </div>
  );
}
