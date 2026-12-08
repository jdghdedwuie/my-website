import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { db } from '@/db/schema';
import { importCardFiles } from '@/features/characters/importCards';
import { useChatStore } from '@/features/chat/useChatStore';
import { useNav } from '@/features/nav/useNav';
import { ModelPicker } from '@/features/settings/ModelPicker';
import { ModelSwitcher } from '@/features/settings/ModelSwitcher';
import { gatewayActive } from '@/lib/transport';
import { useSettings } from '@/features/settings/useSettings';
import { startOpenRouterLogin } from '@/lib/openrouterAuth';
import { cn } from '@/lib/utils';
import { effectiveCaps } from '@/providers/capabilities';
import { Avatar } from '@/ui/avatar';
import { Button } from '@/ui/button';
import { Field, Input } from '@/ui/input';
import { Modal } from '@/ui/modal';

const STEPS = ['API-ключ', 'Модель', 'Персонаж', 'Первый чат'];
const PRESETS = [
  { label: 'OpenRouter', url: 'https://openrouter.ai/api/v1' },
  { label: 'OpenAI', url: 'https://api.openai.com/v1' },
];

/** Онбординг: API-ключ → модель → персонаж/импорт → первый чат. */
export function Onboarding() {
  const { settings, save } = useSettings();
  const setView = useNav((s) => s.setView);
  // Вернулись после входа через OpenRouter — ключ уже есть, сразу к выбору модели.
  const viaAccount = gatewayActive(settings); // вошли в аккаунт: ключ не нужен, ответы идут через сервер
  const [step, setStep] = useState(settings.apiKey || viaAccount ? 1 : 0);
  const [form, setForm] = useState({ baseUrl: settings.baseUrl, apiKey: settings.apiKey, model: settings.model });
  const [sel, setSel] = useState<string[]>([]);
  const [err, setErr] = useState('');
  const chars = useLiveQuery(() => db.characters.filter((c) => !c.deletedAt).toArray(), []);
  const caps = effectiveCaps(form.model, settings.capsOverride);

  const canNext = step === 0 ? !!form.apiKey.trim() && !!form.baseUrl.trim() : step === 1 ? !!(viaAccount ? settings.model : form.model).trim() : true;

  const finish = async () => {
    if (viaAccount) await save({ onboarded: true });
    else await save({ ...form, apiKey: form.apiKey.trim(), model: form.model.trim(), onboarded: true });
    if (sel.length) await useChatStore.getState().startChat(sel);
    else await useChatStore.getState().newChat();
    setView('chat');
  };

  return (
    <Modal
      open
      onOpenChange={() => undefined}
      title={viaAccount ? `Шаг ${step} из 3 · ${STEPS[step]}` : `Шаг ${step + 1} из 4 · ${STEPS[step]}`}
      footer={
        <>
          <Button onClick={() => void save({ onboarded: true })}>Пропустить</Button>
          {step > (viaAccount ? 1 : 0) && <Button onClick={() => setStep(step - 1)}>Назад</Button>}
          {step < 3 ? (
            <Button
              variant="primary"
              disabled={!canNext}
              onClick={async () => {
                if (!viaAccount) await save(form);
                setStep(step + 1);
              }}
            >
              Далее
            </Button>
          ) : (
            <Button variant="primary" onClick={() => void finish()}>
              Начать чат
            </Button>
          )}
        </>
      }
    >
      {step === 0 && (
        <>
          <p className="text-sm text-ink-300">
            Приложение работает с любым OpenAI-совместимым API. Ключ хранится только на этом устройстве.
          </p>
          <Button variant="primary" size="lg" className="w-full" onClick={() => void startOpenRouterLogin()}>
            Войти через OpenRouter
          </Button>
          <p className="text-xs text-ink-500">
            Откроется OpenRouter: войдите или зарегистрируйтесь, и ключ подставится сам — копировать ничего не нужно. Пароль
            от OpenRouter приложение не видит. Если вход не сработал, вставьте ключ вручную ниже.
          </p>
          <div className="flex gap-2">
            {PRESETS.map((p) => (
              <Button key={p.url} size="sm" variant={form.baseUrl === p.url ? 'primary' : 'ghost'} onClick={() => setForm({ ...form, baseUrl: p.url })}>
                {p.label}
              </Button>
            ))}
          </div>
          <Field label="Адрес API">
            <Input value={form.baseUrl} onChange={(e) => setForm({ ...form, baseUrl: e.target.value })} />
          </Field>
          <Field label="API-ключ">
            <Input type="password" autoComplete="off" value={form.apiKey} onChange={(e) => setForm({ ...form, apiKey: e.target.value })} />
          </Field>
        </>
      )}
      {step === 1 && viaAccount && (
        <>
          <p className="text-sm text-ink-300">Выберите модель. Позже её можно сменить в любой момент кнопкой в шапке чата.</p>
          <div className="flex justify-center py-2">
            <ModelSwitcher className="h-11 max-w-full px-5 text-base" />
          </div>
        </>
      )}
      {step === 1 && !viaAccount && (
        <>
          <ModelPicker
            baseUrl={form.baseUrl}
            apiKey={form.apiKey}
            value={form.model}
            onChange={(model) => setForm({ ...form, model })}
            onPick={(info) => void save({ capsOverride: info.caps ?? {} })}
          />
          {form.model && (
            <p className="text-sm text-ink-300">
              Определено автоматически: инструменты — {caps.supportsTools ? 'да' : 'нет'}, изображения —{' '}
              {caps.supportsVision ? 'да' : 'нет'}, JSON — {caps.supportsJSON ? 'да' : 'нет'}. Поправить можно в
              настройках.
            </p>
          )}
        </>
      )}
      {step === 2 && (
        <>
          <p className="text-sm text-ink-300">
            Импортируйте карточку SillyTavern (.json или .png) или продолжите без персонажа — играть можно и так.
          </p>
          <label className="inline-flex h-10 cursor-pointer items-center rounded-lg bg-ink-700 px-4 text-sm text-ink-100">
            Импортировать карточки
            <input
              type="file"
              multiple
              accept=".json,.png,application/json,image/png"
              className="hidden"
              onChange={async (e) => {
                const files = Array.from(e.target.files ?? []);
                e.target.value = '';
                const { imported, errors } = await importCardFiles(files);
                setErr(errors.join('\n'));
                setSel((s) => [...s, ...imported.map((c) => c.id)]);
              }}
            />
          </label>
          {err && <div className="whitespace-pre-wrap rounded-lg border border-ember-500/50 bg-ember-500/10 p-3 text-sm text-ember-500">{err}</div>}
          <div className="space-y-2">
            {chars?.map((c) => (
              <button
                key={c.id}
                onClick={() => setSel((s) => (s.includes(c.id) ? s.filter((x) => x !== c.id) : [...s, c.id]))}
                className={cn('flex w-full items-center gap-3 rounded-xl border p-2 text-left', sel.includes(c.id) ? 'border-tide-500 bg-tide-600/10' : 'border-ink-700')}
              >
                <Avatar src={c.avatar} name={c.name} size={36} />
                <span className="truncate">{c.name}</span>
              </button>
            ))}
          </div>
        </>
      )}
      {step === 3 && (
        <p className="text-ink-100">
          Всё готово. {sel.length > 1 ? 'Будет создан групповой чат.' : sel.length === 1 ? 'Чат начнётся с выбранным персонажем.' : 'Чат начнётся без персонажа.'}{' '}
          Меню и все настройки доступны сверху, команды — по Ctrl/Cmd+K.
        </p>
      )}
    </Modal>
  );
}
