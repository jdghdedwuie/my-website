import { useEffect, useState } from 'react';
import { exportCardV2, loreToBook } from '@/core/st-parser';
import { loadCharacterBook } from '@/db/repos';
import { db } from '@/db/schema';
import { useToast } from '@/features/nav/useToast';
import { downloadJson } from '@/lib/download';
import { compressImage } from '@/lib/image';
import { splitList } from '@/lib/utils';
import { uid } from '@/lib/uid';
import type { CharacterCardData, CharacterRecord } from '@/types';
import { Avatar } from '@/ui/avatar';
import { Button } from '@/ui/button';
import { Field, Input, Textarea } from '@/ui/input';
import { Modal } from '@/ui/modal';

export function CharacterEditor({ id, onClose }: { id: string; onClose: () => void }) {
  const [rec, setRec] = useState<CharacterRecord | null>(null);
  const [tags, setTags] = useState('');

  useEffect(() => {
    void (async () => {
      if (id === 'new') {
        setRec({ id: uid(), name: '', card: { name: '', description: '' }, tags: [], deletedAt: null });
        return;
      }
      const r = await db.characters.get(id);
      if (r) {
        setRec(r);
        setTags(r.tags.join(', '));
      }
    })();
  }, [id]);

  if (!rec) return null;
  const setCard = (patch: Partial<CharacterCardData>) => setRec({ ...rec, card: { ...rec.card, ...patch } });

  const save = async () => {
    await db.characters.put({ ...rec, name: rec.card.name.trim(), tags: splitList(tags) });
    onClose();
  };
  const remove = async () => {
    await db.characters.update(rec.id, { deletedAt: Date.now() });
    useToast
      .getState()
      .show(`Персонаж «${rec.card.name}» удалён`, () => db.characters.update(rec.id, { deletedAt: null }).then(() => undefined));
    onClose();
  };
  const exportJson = async () => {
    const book = await loadCharacterBook(rec.id);
    downloadJson(`${rec.card.name || 'character'}.json`, exportCardV2(rec.card, splitList(tags), book && loreToBook(book.entries, book.name)));
  };

  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={id === 'new' ? 'Новый персонаж' : 'Персонаж'}
      footer={
        <>
          {id !== 'new' && (
            <Button variant="outline" onClick={() => void remove()}>
              Удалить
            </Button>
          )}
          {id !== 'new' && <Button onClick={() => void exportJson()}>Экспорт</Button>}
          <Button variant="primary" disabled={!rec.card.name.trim()} onClick={() => void save()}>
            Сохранить
          </Button>
        </>
      }
    >
      <div className="flex items-center gap-3">
        <Avatar src={rec.avatar} name={rec.card.name || '?'} size={64} />
        <label className="cursor-pointer rounded-lg bg-ink-700 px-3 py-2 text-sm text-ink-100">
          Выбрать аватар
          <input
            type="file"
            accept="image/*"
            className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) setRec({ ...rec, avatar: await compressImage(f) });
            }}
          />
        </label>
      </div>
      <Field label="Имя">
        <Input value={rec.card.name} onChange={(e) => setCard({ name: e.target.value })} />
      </Field>
      <Field label="Описание">
        <Textarea value={rec.card.description} onChange={(e) => setCard({ description: e.target.value })} />
      </Field>
      <Field label="Характер">
        <Textarea value={rec.card.personality ?? ''} onChange={(e) => setCard({ personality: e.target.value })} />
      </Field>
      <Field label="Сценарий">
        <Textarea value={rec.card.scenario ?? ''} onChange={(e) => setCard({ scenario: e.target.value })} />
      </Field>
      <Field label="Первое сообщение">
        <Textarea value={rec.card.first_mes ?? ''} onChange={(e) => setCard({ first_mes: e.target.value })} />
      </Field>
      <Field label="Примеры диалога">
        <Textarea value={rec.card.mes_example ?? ''} onChange={(e) => setCard({ mes_example: e.target.value })} />
      </Field>
      <Field label="Теги (через запятую)">
        <Input value={tags} onChange={(e) => setTags(e.target.value)} />
      </Field>
      <p className="text-xs text-ink-500">Макросы: {'{{char}}'} — имя персонажа, {'{{user}}'} — имя вашей Persona.</p>
    </Modal>
  );
}
