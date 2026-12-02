import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { db } from '@/db/schema';
import { useToast } from '@/features/nav/useToast';
import { useChatStore } from '@/features/chat/useChatStore';
import { uid } from '@/lib/uid';
import { splitList } from '@/lib/utils';
import type { LoreEntry, WorldInfoBook } from '@/types';
import { Button } from '@/ui/button';
import { Check, Field, Input, Textarea } from '@/ui/input';
import { Modal } from '@/ui/modal';
import { Shell } from '@/ui/shell';

type Draft = Omit<LoreEntry, 'keys' | 'secondaryKeys'> & { keysText: string; secText: string };

const toDraft = ({ keys, secondaryKeys, ...rest }: LoreEntry): Draft => ({
  ...rest,
  keysText: keys.join(', '),
  secText: (secondaryKeys ?? []).join(', '),
});
const fromDraft = ({ keysText, secText, ...rest }: Draft): LoreEntry => ({
  ...rest,
  keys: splitList(keysText),
  secondaryKeys: splitList(secText),
});

const scopeLabel = { global: 'глобальная', character: 'персонажа', chat: 'чата', world: 'мир' } as const;

function BookEditor({ id, onClose }: { id: string; onClose: () => void }) {
  const [book, setBook] = useState<WorldInfoBook | null>(null);
  const [drafts, setDrafts] = useState<Draft[]>([]);

  useEffect(() => {
    void db.worldInfo.get(id).then((b) => {
      if (b) {
        setBook(b);
        setDrafts(b.entries.map(toDraft));
      }
    });
  }, [id]);
  if (!book) return null;

  const patch = (n: number, p: Partial<Draft>) => setDrafts((d) => d.map((x, i) => (i === n ? { ...x, ...p } : x)));

  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Лорбук (${scopeLabel[book.scope]})`}
      footer={
        <>
          <Button
            variant="outline"
            onClick={async () => {
              await db.worldInfo.update(book.id, { deletedAt: Date.now() });
              useToast
                .getState()
                .show(`Книга «${book.name}» удалена`, () => db.worldInfo.update(book.id, { deletedAt: null }).then(() => undefined));
              onClose();
            }}
          >
            Удалить
          </Button>
          <Button
            variant="primary"
            onClick={async () => {
              await db.worldInfo.put({ ...book, entries: drafts.map(fromDraft) });
              onClose();
            }}
          >
            Сохранить
          </Button>
        </>
      }
    >
      <Field label="Название книги">
        <Input value={book.name} onChange={(e) => setBook({ ...book, name: e.target.value })} />
      </Field>
      {drafts.map((d, n) => (
        <div key={d.id} className="space-y-2 rounded-xl border border-ink-700 p-3">
          <Input placeholder="Название записи (необязательно)" value={d.name ?? ''} onChange={(e) => patch(n, { name: e.target.value })} />
          <Input placeholder="Ключи через запятую" value={d.keysText} onChange={(e) => patch(n, { keysText: e.target.value })} />
          <Textarea placeholder="Текст, который попадёт в контекст" value={d.content} onChange={(e) => patch(n, { content: e.target.value })} />
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Check label="Включена" checked={d.enabled} onChange={(v) => patch(n, { enabled: v })} />
            <Check label="Всегда (constant)" checked={!!d.constant} onChange={(v) => patch(n, { constant: v })} />
            <Check label="Нужен вторичный ключ" checked={!!d.selective} onChange={(v) => patch(n, { selective: v })} />
          </div>
          {d.selective && (
            <Input placeholder="Вторичные ключи через запятую" value={d.secText} onChange={(e) => patch(n, { secText: e.target.value })} />
          )}
          <div className="flex items-center gap-2">
            <span className="text-sm text-ink-300">Приоритет</span>
            <Input className="w-24" type="number" value={d.priority} onChange={(e) => patch(n, { priority: Number(e.target.value) || 0 })} />
            <Button size="sm" variant="outline" className="ml-auto" onClick={() => setDrafts((x) => x.filter((_, i) => i !== n))}>
              Удалить запись
            </Button>
          </div>
        </div>
      ))}
      <Button
        onClick={() => setDrafts((d) => [...d, toDraft({ id: uid(), keys: [], content: '', priority: 0, enabled: true })])}
      >
        Добавить запись
      </Button>
    </Modal>
  );
}

export function LoreView() {
  const allBooks = useLiveQuery(() => db.worldInfo.toArray(), []);
  const books = allBooks?.filter((b) => !b.deletedAt);
  const chat = useChatStore((s) => s.chat);
  const [editing, setEditing] = useState<string | null>(null);

  const create = async (scope: 'global' | 'chat') => {
    const b: WorldInfoBook = {
      id: uid(),
      name: 'Новая книга',
      scope,
      ownerId: scope === 'chat' ? chat?.id : undefined,
      entries: [],
    };
    await db.worldInfo.put(b);
    setEditing(b.id);
  };

  return (
    <Shell
      title="Лорбуки"
      actions={
        <>
          {chat && (
            <Button size="sm" onClick={() => void create('chat')}>
              Для чата
            </Button>
          )}
          <Button size="sm" variant="primary" onClick={() => void create('global')}>
            Глобальная
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {books && books.length === 0 && (
          <p className="mt-10 text-center text-ink-500">
            Лорбук — набор записей, которые попадают в контекст, когда в последних сообщениях встречаются их ключи.
            Книги из карточек персонажей появляются здесь автоматически.
          </p>
        )}
        {books?.map((b) => (
          <button
            key={b.id}
            onClick={() => setEditing(b.id)}
            className="flex w-full items-center justify-between rounded-xl border border-ink-800 bg-ink-900 p-3 text-left"
          >
            <span className="truncate font-medium">{b.name}</span>
            <span className="ml-3 shrink-0 text-xs text-ink-500">
              {scopeLabel[b.scope]} · {b.entries.length}
            </span>
          </button>
        ))}
      </div>
      {editing && <BookEditor id={editing} onClose={() => setEditing(null)} />}
    </Shell>
  );
}
