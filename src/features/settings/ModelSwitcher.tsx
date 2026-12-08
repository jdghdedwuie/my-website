import { useEffect, useMemo, useState } from 'react';
import { useSettings } from '@/features/settings/useSettings';
import { useAccount } from '@/lib/account';
import { gatewayActive } from '@/lib/transport';
import { cn } from '@/lib/utils';
import type { Caps } from '@/providers/capabilities';
import { fetchModels } from '@/providers/openai-compat/models';
import { Modal } from '@/ui/modal';
import { Input } from '@/ui/input';

interface Item {
  id: string;
  name?: string;
  free?: boolean;
  ctx?: number;
  caps?: Partial<Caps>;
}

const fmtCtx = (n?: number) => (n ? (n >= 1000 ? `${Math.round(n / 1000)}K` : String(n)) : '');
/** Короткое имя для кнопки: «meta-llama/llama-3.3-70b:free» → «llama-3.3-70b». */
export const shortModel = (id: string) => id.split('/').pop()?.replace(/:free$/, '') || id;

/** Загружает список моделей: через сервер NOXE, если вы вошли, иначе напрямую у провайдера по ключу с устройства. */
async function loadList(): Promise<{ key: string; items: Item[] }> {
  const s = useSettings.getState().settings;
  if (gatewayActive(s)) {
    const keyId = s.gatewayMode === 'own' ? s.gatewayKeyId : '';
    const key = `gw:${s.backendUrl}:${keyId || 'platform'}`;
    const cat = await useAccount
      .getState()
      .call<{ ok: boolean; error?: string; models: { id: string; context?: number }[] }>(
        s.backendUrl,
        `/models${keyId ? `?keyId=${encodeURIComponent(keyId)}` : ''}`,
      );
    if (!cat.ok) throw new Error(cat.error || 'Не удалось получить список моделей');
    return { key, items: cat.models.map((m) => ({ id: m.id, ctx: m.context })) };
  }
  if (!s.apiKey) throw new Error('Нет доступа к моделям: войдите в аккаунт или добавьте ключ в настройках.');
  const key = `direct:${s.baseUrl}`;
  const list = await fetchModels(s.baseUrl, s.apiKey);
  return { key, items: list.map((m) => ({ id: m.id, name: m.name, free: m.free, ctx: m.contextLength, caps: m.caps })) };
}

/** Кнопка с названием модели (как в Qwen/ChatGPT): по нажатию — шторка со списком, выбор применяется сразу. */
export function ModelSwitcher({ className }: { className?: string }) {
  const model = useSettings((s) => s.settings.model);
  const save = useSettings((s) => s.save);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [items, setItems] = useState<Item[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [freeOnly, setFreeOnly] = useState(false);

  const load = async () => {
    setBusy(true);
    setErr('');
    try {
      const r = await loadList();
      setItems(r.items);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    setQ('');
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const hasFree = !!items?.some((m) => m.free);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (items ?? [])
      .filter((m) => (!freeOnly || m.free) && (!s || `${m.id} ${m.name ?? ''}`.toLowerCase().includes(s)))
      .slice(0, 80);
  }, [items, q, freeOnly]);

  const pick = async (m: { id: string; caps?: Item['caps'] }) => {
    await save({ model: m.id, ...(m.caps ? { capsOverride: m.caps } : {}) });
    setOpen(false);
  };
  const typed = q.trim();
  const canUseTyped = !!typed && !items?.some((m) => m.id === typed);

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className={cn(
          'flex h-9 max-w-[11rem] items-center gap-1.5 rounded-full bg-ink-800 px-3 text-sm text-ink-100 transition hover:bg-ink-700 active:scale-[0.97]',
          className,
        )}
        aria-label="Выбрать модель"
      >
        <span className="truncate">{model ? shortModel(model) : 'Выбрать модель'}</span>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-ink-500">
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      <Modal open={open} onOpenChange={setOpen} title="Модель">
        <Input autoFocus placeholder="Поиск или id модели" value={q} onChange={(e) => setQ(e.target.value)} />
        {hasFree && (
          <label className="flex items-center gap-2 text-sm text-ink-300">
            <input type="checkbox" className="h-4 w-4 accent-tide-600" checked={freeOnly} onChange={(e) => setFreeOnly(e.target.checked)} />
            Только бесплатные
          </label>
        )}
        {busy && !items && <p className="py-6 text-center text-sm text-ink-500">Загружаю список…</p>}
        {err && (
          <div className="space-y-2 rounded-xl bg-ember-500/10 p-3 text-sm text-ember-500">
            <p className="whitespace-pre-wrap">{err}</p>
            <button className="underline" onClick={() => void load()}>
              Повторить
            </button>
          </div>
        )}
        <div className="-mx-2 space-y-0.5">
          {canUseTyped && (
            <button onClick={() => void pick({ id: typed })} className="w-full rounded-xl px-3 py-2.5 text-left text-sm text-tide-500 hover:bg-ink-700">
              Использовать «{typed}»
            </button>
          )}
          {shown.map((m) => (
            <button
              key={m.id}
              onClick={() => void pick(m)}
              className={cn('flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-ink-700', m.id === model && 'bg-tide-600/10')}
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm text-ink-100">{m.name ?? shortModel(m.id)}</span>
                <span className="block truncate text-xs text-ink-500">{m.id}</span>
              </span>
              {m.free && <span className="shrink-0 rounded bg-tide-600/20 px-1.5 py-0.5 text-[11px] text-tide-500">free</span>}
              {m.ctx ? <span className="shrink-0 text-xs text-ink-500">{fmtCtx(m.ctx)}</span> : null}
              {m.id === model && (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-tide-500">
                  <path d="M5 12l5 5 9-10" />
                </svg>
              )}
            </button>
          ))}
          {items && shown.length === 0 && !canUseTyped && <p className="py-6 text-center text-sm text-ink-500">Ничего не найдено.</p>}
        </div>
      </Modal>
    </>
  );
}
