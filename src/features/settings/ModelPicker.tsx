import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';
import { fetchModels, type ModelInfo } from '@/providers/openai-compat/models';
import { Button } from '@/ui/button';
import { Check, Field, Input } from '@/ui/input';

interface Props {
  baseUrl: string;
  apiKey: string;
  value: string;
  onChange: (id: string) => void;
  /** Вызывается при выборе из списка: можно подхватить возможности модели. */
  onPick: (info: ModelInfo) => void;
}

const fmtCtx = (n?: number) => (n ? (n >= 1000 ? `${Math.round(n / 1000)}K` : String(n)) : '');

/** Выбор модели из списка сервиса: поле работает и как поиск, и как ручной ввод id. */
export function ModelPicker({ baseUrl, apiKey, value, onChange, onPick }: Props) {
  const [list, setList] = useState<ModelInfo[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [freeOnly, setFreeOnly] = useState(true);
  const [open, setOpen] = useState(true);

  const load = async () => {
    if (!apiKey) return setError('Сначала нужен ключ.');
    setLoading(true);
    setError('');
    try {
      setList(await fetchModels(baseUrl, apiKey));
    } catch (e) {
      setError(`Список не загрузился (${e instanceof Error ? e.message : String(e)}). Название модели можно вписать вручную.`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => void (apiKey && load()), []);

  const hasFree = !!list?.some((m) => m.free);
  const q = value.trim().toLowerCase();
  const shown = (list ?? [])
    .filter((m) => (!freeOnly || !hasFree || m.free) && (!q || `${m.id} ${m.name ?? ''}`.toLowerCase().includes(q)))
    .slice(0, 60);

  return (
    <div className="space-y-2">
      <Field label="Модель">
        <Input
          placeholder="поиск по названию или впишите id"
          value={value}
          onChange={(e) => {
            onChange(e.target.value);
            setOpen(true);
          }}
        />
      </Field>
      <div className="flex flex-wrap items-center gap-3">
        <Button size="sm" disabled={loading} onClick={() => void load()}>
          {loading ? 'Загружаю…' : list ? 'Обновить список' : 'Показать список моделей'}
        </Button>
        {hasFree && <Check label="Только бесплатные" checked={freeOnly} onChange={setFreeOnly} />}
      </div>
      {error && <p className="text-xs text-ember-500">{error}</p>}
      {list && open && (
        <div className="max-h-56 overflow-y-auto rounded-xl border border-ink-700">
          {shown.length === 0 && <p className="p-3 text-sm text-ink-500">Ничего не найдено.</p>}
          {shown.map((m) => (
            <button
              key={m.id}
              onClick={() => {
                onChange(m.id);
                onPick(m);
                setOpen(false);
              }}
              className={cn(
                'flex w-full items-center justify-between gap-2 border-b border-ink-800 px-3 py-2 text-left text-sm last:border-0 hover:bg-ink-800',
                m.id === value && 'bg-tide-600/10',
              )}
            >
              <span className="min-w-0">
                <span className="block truncate text-ink-100">{m.name ?? m.id}</span>
                {m.name && <span className="block truncate text-xs text-ink-500">{m.id}</span>}
              </span>
              <span className="shrink-0 text-xs text-ink-500">
                {m.free && <span className="mr-1 rounded bg-tide-600/20 px-1.5 py-0.5 text-tide-500">бесплатная</span>}
                {fmtCtx(m.contextLength)}
              </span>
            </button>
          ))}
        </div>
      )}
      {list && !open && (
        <button className="text-xs text-ink-500 underline" onClick={() => setOpen(true)}>
          Показать список
        </button>
      )}
    </div>
  );
}
