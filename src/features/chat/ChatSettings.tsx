import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { db } from '@/db/schema';
import { Button } from '@/ui/button';
import { Field, Input, Textarea } from '@/ui/input';
import { Modal } from '@/ui/modal';
import { useChatStore } from './useChatStore';

const select =
  'w-full rounded-lg border border-ink-700 bg-ink-900 px-3 py-2 text-ink-100 focus:border-tide-500 focus:outline-none';

export function ChatSettings({ onClose }: { onClose: () => void }) {
  const { chat, ctx, updateChat } = useChatStore();
  const personas = useLiveQuery(() => db.personas.toArray(), []);
  const presets = useLiveQuery(() => db.presets.toArray(), []);
  const [personaId, setPersonaId] = useState(chat?.personaId ?? '');
  const [presetId, setPresetId] = useState(chat?.presetId ?? '');
  const [note, setNote] = useState(chat?.authorsNote?.text ?? '');
  const [atDepth, setAtDepth] = useState(chat?.authorsNote?.depth !== null && chat?.authorsNote !== undefined);
  const [depth, setDepth] = useState(chat?.authorsNote?.depth ?? 4);
  const [summary, setSummary] = useState(chat?.summary ?? '');

  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title="Настройки чата"
      footer={
        <>
          <Button onClick={onClose}>Отмена</Button>
          <Button
            variant="primary"
            onClick={async () => {
              await updateChat({
                personaId: personaId || undefined,
                presetId: presetId || undefined,
                authorsNote: note.trim() ? { text: note, depth: atDepth ? depth : null } : undefined,
                summary: summary.trim() ? summary : undefined,
              });
              onClose();
            }}
          >
            Сохранить
          </Button>
        </>
      }
    >
      {ctx.characters.length > 0 && (
        <p className="text-sm text-ink-300">Персонажи: {ctx.characters.map((c) => c.name).join(', ')}</p>
      )}
      <Field label="Persona в этом чате">
        <select className={select} value={personaId} onChange={(e) => setPersonaId(e.target.value)}>
          <option value="">Без Persona</option>
          {personas
            ?.filter((p) => !p.deletedAt)
            .map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
        </select>
      </Field>
      <Field label="Пресет в этом чате">
        <select className={select} value={presetId} onChange={(e) => setPresetId(e.target.value)}>
          <option value="">По умолчанию (из настроек)</option>
          {presets?.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Author's Note">
        <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Подсказка для модели: стиль, тон, что сейчас важно" />
      </Field>
      <div className="flex items-center gap-3">
        <select className={select} value={atDepth ? 'depth' : 'order'} onChange={(e) => setAtDepth(e.target.value === 'depth')}>
          <option value="order">Вставлять в порядке блоков</option>
          <option value="depth">Вставлять на глубину N</option>
        </select>
        {atDepth && (
          <Input className="w-24" type="number" min={0} value={depth} onChange={(e) => setDepth(Math.max(0, Number(e.target.value) || 0))} />
        )}
      </div>
      {atDepth && <p className="text-xs text-ink-500">0 — после последнего сообщения, 4 — перед четырьмя последними.</p>}
      <Field label="Summary (краткое содержание прошлых событий)">
        <Textarea value={summary} onChange={(e) => setSummary(e.target.value)} />
      </Field>
    </Modal>
  );
}
