import { useState } from 'react';
import { buildContext } from '@/core/context-builder/build';
import { TOOLS } from '@/core/tools';
import { makeBuildInput } from '@/features/chat/context';
import { useChatStore } from '@/features/chat/useChatStore';
import { useLang } from '@/i18n';
import { startOpenRouterLogin } from '@/lib/openrouterAuth';
import { effectiveCaps, type Caps } from '@/providers/capabilities';
import { Button } from '@/ui/button';
import { Check, Field, Input, Textarea } from '@/ui/input';
import { Modal } from '@/ui/modal';
import { ModelPicker } from './ModelPicker';
import { useSettings, type AppSettings } from './useSettings';

const select =
  'w-full rounded-lg border border-ink-700 bg-ink-900 px-3 py-2 text-ink-100 focus:border-tide-500 focus:outline-none';

const H = ({ children }: { children: string }) => (
  <h3 className="pt-2 text-sm font-semibold uppercase tracking-wide text-ink-500">{children}</h3>
);

export function SettingsPanel({ onClose }: { onClose: () => void }) {
  useLang();
  const { settings, save } = useSettings();
  const [form, setForm] = useState<AppSettings>(settings);
  const set = <K extends keyof AppSettings>(k: K, v: AppSettings[K]) => setForm((f) => ({ ...f, [k]: v }));
  const { chat, items, ctx, speakerId, lastUsage } = useChatStore();
  // Сколько токенов сейчас уходит модели (приблизительно) — счётчик живёт здесь, а не в чате.
  const usedTokens = buildContext(makeBuildInput({ settings, chat, ctx, items, speakerId })).usage.total;
  const caps = effectiveCaps(form.model, form.capsOverride);
  const setCap = (k: keyof Caps, v: boolean) => set('capsOverride', { ...form.capsOverride, [k]: v });

  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title="Настройки"
      footer={
        <>
          <Button onClick={onClose}>Отмена</Button>
          <Button
            variant="primary"
            onClick={async () => {
              await save(form);
              onClose();
            }}
          >
            Сохранить
          </Button>
        </>
      }
    >
      <H>Подключение</H>
      <Field label="Адрес API (OpenAI-совместимый)">
        <Input value={form.baseUrl} onChange={(e) => set('baseUrl', e.target.value)} />
      </Field>
      <Field label="API-ключ (хранится только на этом устройстве)">
        <Input type="password" autoComplete="off" value={form.apiKey} onChange={(e) => set('apiKey', e.target.value)} />
      </Field>
      <Button size="sm" onClick={() => void startOpenRouterLogin()}>
        Войти через OpenRouter (ключ подставится сам)
      </Button>
      <ModelPicker
        baseUrl={form.baseUrl}
        apiKey={form.apiKey}
        value={form.model}
        onChange={(v) => set('model', v)}
        onPick={(info) => set('capsOverride', info.caps ?? {})}
      />

      <H>Возможности модели</H>
      <p className="text-xs text-ink-500">
        Определяются по названию модели; если угадано неверно — поправьте. Интерфейс скрывает то, что модель не умеет.
      </p>
      <Check label="Вызов инструментов (tools)" checked={caps.supportsTools} onChange={(v) => setCap('supportsTools', v)} />
      <Check label="Изображения (vision)" checked={caps.supportsVision} onChange={(v) => setCap('supportsVision', v)} />
      <Check label="JSON-режим" checked={caps.supportsJSON} onChange={(v) => setCap('supportsJSON', v)} />

      <H>Контекст и генерация</H>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Контекст, токенов (0 — без лимита)">
          <Input type="number" value={form.maxContext} onChange={(e) => set('maxContext', Number(e.target.value) || 0)} />
        </Field>
        <Field label="Резерв под ответ">
          <Input type="number" value={form.reserveForReply} onChange={(e) => set('reserveForReply', Number(e.target.value) || 0)} />
        </Field>
      </div>
      <p className="text-xs text-ink-500">
        Сейчас в контексте этого чата: ≈ {usedTokens} токенов
        {lastUsage ? `. Последний ответ по данным API: ${lastUsage.promptTokens} на входе, ${lastUsage.completionTokens} на выходе` : ''}.
      </p>
      <Field label="Температура (если не выбран пресет)">
        <Input type="number" step="0.1" value={form.temperature} onChange={(e) => set('temperature', Number(e.target.value))} />
      </Field>
      <Field label="Базовый системный промпт (если не выбран пресет)">
        <Textarea value={form.systemPrompt} onChange={(e) => set('systemPrompt', e.target.value)} />
      </Field>

      {caps.supportsTools && (
        <>
          <H>Инструменты</H>
          <Check label="Разрешить модели вызывать инструменты" checked={form.toolsEnabled} onChange={(v) => set('toolsEnabled', v)} />
          {form.toolsEnabled && (
            <>
              {TOOLS.map((t) => (
                <Check
                  key={t.name}
                  label={t.label}
                  checked={form.enabledTools.includes(t.name)}
                  onChange={(v) =>
                    set('enabledTools', v ? [...form.enabledTools, t.name] : form.enabledTools.filter((n) => n !== t.name))
                  }
                />
              ))}
              <Field label="Максимум раундов инструментов за ответ">
                <Input
                  type="number"
                  min={1}
                  max={12}
                  value={form.toolsMaxIterations}
                  onChange={(e) => set('toolsMaxIterations', Math.min(12, Math.max(1, Number(e.target.value) || 6)))}
                />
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
        </>
      )}

      <H>Интерфейс</H>
      <Field label="Язык">
        <select className={select} value={form.lang} onChange={(e) => set('lang', e.target.value as AppSettings['lang'])}>
          <option value="ru">Русский</option>
          <option value="en">English</option>
        </select>
      </Field>
    </Modal>
  );
}
