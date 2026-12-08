import { useState, type ReactNode } from 'react';
import { buildContext } from '@/core/context-builder/build';
import { TOOLS } from '@/core/tools';
import { makeBuildInput } from '@/features/chat/context';
import { useChatStore } from '@/features/chat/useChatStore';
import { useNav } from '@/features/nav/useNav';
import { useLang } from '@/i18n';
import { useAccount } from '@/lib/account';
import { startOpenRouterLogin } from '@/lib/openrouterAuth';
import { gatewayActive } from '@/lib/transport';
import { cn } from '@/lib/utils';
import { effectiveCaps, type Caps } from '@/providers/capabilities';
import { Button } from '@/ui/button';
import { Check, Field, Input, Textarea } from '@/ui/input';
import { Modal } from '@/ui/modal';
import { ModelSwitcher } from './ModelSwitcher';
import { useSettings, type AppSettings } from './useSettings';

const select =
  'w-full rounded-xl border border-ink-700 bg-ink-900 px-3 py-2.5 text-ink-100 focus:border-tide-500 focus:outline-none';

type Tab = 'model' | 'gen' | 'tools' | 'ui';

/** Карточка-группа: заголовок, пояснение и поля внутри. */
function Card({ title, hint, children }: { title?: string; hint?: string; children: ReactNode }) {
  return (
    <section className="space-y-3 rounded-2xl bg-ink-900 p-4">
      {title && <h3 className="text-[15px] font-semibold text-ink-100">{title}</h3>}
      {hint && <p className="-mt-1 text-xs leading-relaxed text-ink-500">{hint}</p>}
      {children}
    </section>
  );
}

/** Настройки применяются сразу, как в мобильных приложениях: кнопки «Сохранить» нет. */
export function SettingsPanel({ onClose }: { onClose: () => void }) {
  useLang();
  const { settings: form, save } = useSettings();
  const [tab, setTab] = useState<Tab>('model');
  const set = <K extends keyof AppSettings>(k: K, v: AppSettings[K]) => void save({ [k]: v } as Partial<AppSettings>);
  const { chat, items, ctx, speakerId, lastUsage } = useChatStore();
  const user = useAccount((s) => s.user);
  const viaAccount = gatewayActive(form);
  // Сколько токенов сейчас уходит модели (приблизительно) — счётчик живёт здесь, а не в чате.
  const usedTokens = buildContext(makeBuildInput({ settings: form, chat, ctx, items, speakerId })).usage.total;
  const caps = effectiveCaps(form.model, form.capsOverride);
  const setCap = (k: keyof Caps, v: boolean) => set('capsOverride', { ...form.capsOverride, [k]: v });

  const tabs: { id: Tab; label: string }[] = [
    { id: 'model', label: 'Модель' },
    { id: 'gen', label: 'Генерация' },
    ...(caps.supportsTools ? [{ id: 'tools' as const, label: 'Инструменты' }] : []),
    { id: 'ui', label: 'Вид' },
  ];
  const active = tabs.some((t) => t.id === tab) ? tab : 'model';

  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title="Настройки" footer={<Button variant="primary" onClick={onClose}>Готово</Button>}>
      <div className="-mx-1 flex gap-1 overflow-x-auto rounded-full bg-ink-900 p-1 text-sm">
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={cn('h-9 shrink-0 flex-1 rounded-full px-3 font-medium transition', active === t.id ? 'bg-ink-700 text-ink-100' : 'text-ink-500')}
          >
            {t.label}
          </button>
        ))}
      </div>

      {active === 'model' && (
        <>
          <Card title="Модель" hint={viaAccount ? 'Ответы идут через ваш аккаунт NOXE. Модель можно сменить и прямо в чате, кнопкой сверху.' : undefined}>
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm text-ink-300">Сейчас выбрана</span>
              <ModelSwitcher className="max-w-[14rem]" />
            </div>
            {viaAccount && (
              <Button size="md" className="w-full" onClick={() => useNav.getState().setAccountOpen(true)}>
                Источник ответов и ключи на сервере
              </Button>
            )}
          </Card>

          <Card
            title={viaAccount ? 'Свой ключ на этом устройстве' : 'Подключение'}
            hint={viaAccount ? 'Нужен только если не хотите идти через сервер. Хранится на этом устройстве.' : 'Любой OpenAI-совместимый API. Ключ хранится только на этом устройстве.'}
          >
            <Field label="Адрес API">
              <Input value={form.baseUrl} onChange={(e) => set('baseUrl', e.target.value)} />
            </Field>
            <Field label="API-ключ">
              <Input type="password" autoComplete="off" value={form.apiKey} onChange={(e) => set('apiKey', e.target.value)} />
            </Field>
            <Button size="sm" onClick={() => void startOpenRouterLogin()}>
              Войти через OpenRouter (ключ подставится сам)
            </Button>
            {user && form.apiKey && form.gatewayMode !== 'off' && (
              <Button size="sm" variant="outline" onClick={() => set('gatewayMode', 'off')}>
                Использовать этот ключ вместо сервера
              </Button>
            )}
          </Card>

          <Card title="Возможности модели" hint="Определяются по названию; если угадано неверно, поправьте. Интерфейс скрывает то, что модель не умеет.">
            <Check label="Вызов инструментов (tools)" checked={caps.supportsTools} onChange={(v) => setCap('supportsTools', v)} />
            <Check label="Изображения (vision)" checked={caps.supportsVision} onChange={(v) => setCap('supportsVision', v)} />
            <Check label="JSON-режим" checked={caps.supportsJSON} onChange={(v) => setCap('supportsJSON', v)} />
          </Card>
        </>
      )}

      {active === 'gen' && (
        <>
          <Card
            title="Контекст"
            hint={`Сейчас в контексте этого чата ≈ ${usedTokens} токенов${
              lastUsage ? `. Последний ответ по данным API: ${lastUsage.promptTokens} на входе, ${lastUsage.completionTokens} на выходе` : ''
            }.`}
          >
            <div className="grid grid-cols-2 gap-3">
              <Field label="Лимит, токенов (0 — без)">
                <Input type="number" value={form.maxContext} onChange={(e) => set('maxContext', Number(e.target.value) || 0)} />
              </Field>
              <Field label="Резерв под ответ">
                <Input type="number" value={form.reserveForReply} onChange={(e) => set('reserveForReply', Number(e.target.value) || 0)} />
              </Field>
            </div>
          </Card>
          <Card title="Стиль ответов" hint="Действует, если в чате не выбран пресет.">
            <Field label="Температура (ниже — спокойнее и точнее)">
              <Input type="number" step="0.05" min={0} max={2} value={form.temperature} onChange={(e) => set('temperature', Number(e.target.value))} />
            </Field>
            <Field label="Базовый системный промпт">
              <Textarea value={form.systemPrompt} onChange={(e) => set('systemPrompt', e.target.value)} />
            </Field>
          </Card>
          <Card title="Память чата" hint="Автоматически ведёт факты и хронологию. Тратит дополнительные запросы к модели.">
            <Check label="Вести память автоматически" checked={form.memoryAuto} onChange={(v) => set('memoryAuto', v)} />
          </Card>
        </>
      )}

      {active === 'tools' && caps.supportsTools && (
        <Card title="Инструменты модели">
          <Check label="Разрешить модели вызывать инструменты" checked={form.toolsEnabled} onChange={(v) => set('toolsEnabled', v)} />
          {form.toolsEnabled && (
            <>
              {TOOLS.map((t) => (
                <Check
                  key={t.name}
                  label={t.label}
                  checked={form.enabledTools.includes(t.name)}
                  onChange={(v) => set('enabledTools', v ? [...form.enabledTools, t.name] : form.enabledTools.filter((n) => n !== t.name))}
                />
              ))}
              <Field label="Максимум раундов инструментов за ответ">
                <Input type="number" min={1} max={12} value={form.toolsMaxIterations} onChange={(e) => set('toolsMaxIterations', Math.min(12, Math.max(1, Number(e.target.value) || 6)))} />
              </Field>
              {form.enabledTools.includes('web_search') && (
                <>
                  <Field label="Поиск в интернете">
                    <select className={select} value={form.searchProvider} onChange={(e) => set('searchProvider', e.target.value as AppSettings['searchProvider'])}>
                      <option value="wikipedia">Wikipedia (без ключа)</option>
                      <option value="tavily">Tavily (нужен ключ)</option>
                    </select>
                  </Field>
                  <Field label="Язык поиска (код: ru, en…)">
                    <Input value={form.searchLang} onChange={(e) => set('searchLang', e.target.value.trim().toLowerCase())} />
                  </Field>
                  {form.searchProvider === 'tavily' && (
                    <Field label="Ключ Tavily">
                      <Input type="password" autoComplete="off" value={form.tavilyKey} onChange={(e) => set('tavilyKey', e.target.value)} />
                    </Field>
                  )}
                </>
              )}
            </>
          )}
        </Card>
      )}

      {active === 'ui' && (
        <Card title="Интерфейс">
          <Field label="Язык">
            <select className={select} value={form.lang} onChange={(e) => set('lang', e.target.value as AppSettings['lang'])}>
              <option value="ru">Русский</option>
              <option value="en">English</option>
            </select>
          </Field>
          <Check label="Напоминать о резервной копии раз в неделю" checked={form.backupReminder} onChange={(v) => set('backupReminder', v)} />
        </Card>
      )}
    </Modal>
  );
}
