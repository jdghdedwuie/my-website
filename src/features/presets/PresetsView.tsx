import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { db } from '@/db/schema';
import { useSettings } from '@/features/settings/useSettings';
import { uid } from '@/lib/uid';
import type { Preset } from '@/types';
import { Button } from '@/ui/button';
import { Field, Input, Textarea } from '@/ui/input';
import { Modal } from '@/ui/modal';
import { Shell } from '@/ui/shell';

const num = (s: string): number | undefined => (s.trim() === '' || Number.isNaN(Number(s)) ? undefined : Number(s));

function PresetEditor({ initial, onClose }: { initial: Preset; onClose: () => void }) {
  const [p, setP] = useState(initial);
  const { settings, save } = useSettings();
  const isActive = settings.activePresetId === p.id;
  const param = (k: keyof Preset['params']) => p.params[k]?.toString() ?? '';
  const setParam = (k: keyof Preset['params'], v: string) => setP({ ...p, params: { ...p.params, [k]: num(v) } });
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title="Пресет"
      footer={
        <>
          <Button
            variant="outline"
            onClick={async () => {
              if (!window.confirm('Удалить пресет?')) return;
              await db.presets.delete(p.id);
              if (isActive) await save({ activePresetId: '' });
              onClose();
            }}
          >
            Удалить
          </Button>
          <Button
            variant="primary"
            disabled={!p.name.trim()}
            onClick={async () => {
              await db.presets.put({ ...p, name: p.name.trim() });
              onClose();
            }}
          >
            Сохранить
          </Button>
        </>
      }
    >
      <Field label="Название">
        <Input value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} />
      </Field>
      <Field label="System prompt (первый блок контекста)">
        <Textarea className="min-h-40" value={p.systemPrompt} onChange={(e) => setP({ ...p, systemPrompt: e.target.value })} />
      </Field>
      <div className="grid grid-cols-3 gap-3">
        <Field label="Temperature">
          <Input inputMode="decimal" value={param('temperature')} onChange={(e) => setParam('temperature', e.target.value)} />
        </Field>
        <Field label="Top P">
          <Input inputMode="decimal" value={param('topP')} onChange={(e) => setParam('topP', e.target.value)} />
        </Field>
        <Field label="Max tokens">
          <Input inputMode="numeric" value={param('maxTokens')} onChange={(e) => setParam('maxTokens', e.target.value)} />
        </Field>
      </div>
      <Button
        variant={isActive ? 'primary' : 'ghost'}
        onClick={async () => {
          await db.presets.put({ ...p, name: p.name.trim() || p.name });
          await save({ activePresetId: isActive ? '' : p.id });
        }}
      >
        {isActive ? 'Используется по умолчанию ✓' : 'Использовать по умолчанию'}
      </Button>
    </Modal>
  );
}

export function PresetsView() {
  const list = useLiveQuery(() => db.presets.toArray(), []);
  const activeId = useSettings((s) => s.settings.activePresetId);
  const base = useSettings((s) => s.settings.systemPrompt);
  const [editing, setEditing] = useState<Preset | null>(null);
  return (
    <Shell
      title="Пресеты"
      actions={
        <Button
          size="sm"
          variant="primary"
          onClick={() => setEditing({ id: uid(), name: '', systemPrompt: base, params: {} })}
        >
          Создать
        </Button>
      }
    >
      <div className="space-y-3">
        <p className="text-sm text-ink-500">
          Пресет — системный промпт и параметры генерации. Без пресета используется базовый промпт из настроек API.
        </p>
        {list?.map((p) => (
          <button
            key={p.id}
            onClick={() => setEditing(p)}
            className="flex w-full items-center justify-between rounded-xl border border-ink-800 bg-ink-900 p-3 text-left"
          >
            <span className="truncate font-medium">{p.name}</span>
            {activeId === p.id && <span className="text-xs text-tide-500">по умолчанию</span>}
          </button>
        ))}
      </div>
      {editing && <PresetEditor initial={editing} onClose={() => setEditing(null)} />}
    </Shell>
  );
}
