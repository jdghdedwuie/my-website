import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { db } from '@/db/schema';
import { useToast } from '@/features/nav/useToast';
import { useSettings } from '@/features/settings/useSettings';
import { compressImage } from '@/lib/image';
import { uid } from '@/lib/uid';
import type { Persona } from '@/types';
import { Avatar } from '@/ui/avatar';
import { Button } from '@/ui/button';
import { Field, Input, Textarea } from '@/ui/input';
import { Modal } from '@/ui/modal';
import { Shell } from '@/ui/shell';

function PersonaEditor({ initial, onClose }: { initial: Persona; onClose: () => void }) {
  const [p, setP] = useState(initial);
  const { settings, save } = useSettings();
  const isDefault = settings.defaultPersonaId === p.id;
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title="Persona"
      footer={
        <>
          <Button
            variant="outline"
            onClick={async () => {
              await db.personas.update(p.id, { deletedAt: Date.now() });
              useToast
                .getState()
                .show(`Persona «${p.name}» удалена`, () => db.personas.update(p.id, { deletedAt: null }).then(() => undefined));
              onClose();
            }}
          >
            Удалить
          </Button>
          <Button
            variant="primary"
            disabled={!p.name.trim()}
            onClick={async () => {
              await db.personas.put({ ...p, name: p.name.trim() });
              onClose();
            }}
          >
            Сохранить
          </Button>
        </>
      }
    >
      <div className="flex items-center gap-3">
        <Avatar src={p.avatar} name={p.name || '?'} size={64} />
        <label className="cursor-pointer rounded-lg bg-ink-700 px-3 py-2 text-sm text-ink-100">
          Выбрать аватар
          <input
            type="file"
            accept="image/*"
            className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) setP({ ...p, avatar: await compressImage(f) });
            }}
          />
        </label>
      </div>
      <Field label="Имя">
        <Input value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} />
      </Field>
      <Field label="Описание (кто вы в истории)">
        <Textarea value={p.description} onChange={(e) => setP({ ...p, description: e.target.value })} />
      </Field>
      <Button
        variant={isDefault ? 'primary' : 'ghost'}
        onClick={async () => {
          await db.personas.put({ ...p, name: p.name.trim() || p.name });
          await save({ defaultPersonaId: isDefault ? '' : p.id });
        }}
      >
        {isDefault ? 'По умолчанию для новых чатов ✓' : 'Сделать по умолчанию для новых чатов'}
      </Button>
    </Modal>
  );
}

export function PersonasView() {
  const all = useLiveQuery(() => db.personas.toArray(), []);
  const list = all?.filter((p) => !p.deletedAt);
  const defaultId = useSettings((s) => s.settings.defaultPersonaId);
  const [editing, setEditing] = useState<Persona | null>(null);
  return (
    <Shell
      title="Persona"
      actions={
        <Button size="sm" variant="primary" onClick={() => setEditing({ id: uid(), name: '', description: '' })}>
          Создать
        </Button>
      }
    >
      <div className="space-y-3">
        {list && list.length === 0 && (
          <p className="mt-10 text-center text-ink-500">
            Persona — это вы в истории: имя и описание, которые модель видит в каждом запросе.
          </p>
        )}
        {list?.map((p) => (
          <button
            key={p.id}
            onClick={() => setEditing(p)}
            className="flex w-full items-center gap-3 rounded-xl border border-ink-800 bg-ink-900 p-3 text-left"
          >
            <Avatar src={p.avatar} name={p.name} />
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium">{p.name}</div>
              <div className="truncate text-xs text-ink-500">{p.description.slice(0, 80)}</div>
            </div>
            {defaultId === p.id && <span className="text-xs text-tide-500">по умолчанию</span>}
          </button>
        ))}
      </div>
      {editing && <PersonaEditor initial={editing} onClose={() => setEditing(null)} />}
    </Shell>
  );
}
