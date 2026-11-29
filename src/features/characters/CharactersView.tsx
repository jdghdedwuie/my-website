import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { db } from '@/db/schema';
import { useChatStore } from '@/features/chat/useChatStore';
import { useNav } from '@/features/nav/useNav';
import { cn } from '@/lib/utils';
import { Avatar } from '@/ui/avatar';
import { Button } from '@/ui/button';
import { Input } from '@/ui/input';
import { Shell } from '@/ui/shell';
import { CharacterEditor } from './CharacterEditor';
import { importCardFiles } from './importCards';

export function CharactersView() {
  const all = useLiveQuery(() => db.characters.toArray(), []);
  const [q, setQ] = useState('');
  const [tag, setTag] = useState<string | null>(null);
  const [sel, setSel] = useState<string[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const setView = useNav((s) => s.setView);

  const list = (all ?? []).filter((c) => !c.deletedAt);
  const tags = [...new Set(list.flatMap((c) => c.tags))].sort();
  const needle = q.trim().toLowerCase();
  const shown = list.filter(
    (c) =>
      (!tag || c.tags.includes(tag)) &&
      (!needle || `${c.name} ${c.tags.join(' ')} ${c.card.description}`.toLowerCase().includes(needle)),
  );

  const importFiles = async (files: FileList | null) => {
    const { errors } = await importCardFiles(Array.from(files ?? []));
    setErr(errors.join('\n'));
  };

  const toggle = (id: string) => setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  return (
    <Shell
      title="Персонажи"
      actions={
        <>
          <label className="cursor-pointer rounded-lg bg-ink-800 px-3 py-1.5 text-sm text-ink-300">
            Импорт
            <input
              type="file"
              accept=".json,.png,application/json,image/png"
              multiple
              className="hidden"
              onChange={(e) => {
                void importFiles(e.target.files);
                e.target.value = '';
              }}
            />
          </label>
          <Button size="sm" variant="primary" onClick={() => setEditing('new')}>
            Создать
          </Button>
        </>
      }
    >
      <div className="space-y-3 pb-16">
        <Input placeholder="Поиск по имени, тегам, описанию" value={q} onChange={(e) => setQ(e.target.value)} />
        {tags.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {tags.map((t) => (
              <button
                key={t}
                onClick={() => setTag(tag === t ? null : t)}
                className={cn(
                  'rounded-full px-3 py-1 text-xs',
                  tag === t ? 'bg-tide-600 text-white' : 'bg-ink-800 text-ink-300',
                )}
              >
                {t}
              </button>
            ))}
          </div>
        )}
        {err && <div className="whitespace-pre-wrap rounded-lg border border-ember-500/50 bg-ember-500/10 p-3 text-sm text-ember-500">{err}</div>}
        {all && list.length === 0 && (
          <p className="mt-10 text-center text-ink-500">
            Пока нет персонажей. Импортируйте карточку SillyTavern (.json или .png) или создайте своего. Персонаж не
            обязателен — можно играть и без него.
          </p>
        )}
        {shown.map((c) => (
          <div
            key={c.id}
            className={cn(
              'flex items-center gap-3 rounded-xl border p-3',
              sel.includes(c.id) ? 'border-tide-500 bg-tide-600/10' : 'border-ink-800 bg-ink-900',
            )}
          >
            <button className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => toggle(c.id)}>
              <Avatar src={c.avatar} name={c.name} />
              <div className="min-w-0">
                <div className="truncate font-medium">{c.name}</div>
                <div className="truncate text-xs text-ink-500">{c.tags.join(', ') || c.card.description.slice(0, 60)}</div>
              </div>
            </button>
            <Button size="sm" onClick={() => setEditing(c.id)}>
              Править
            </Button>
          </div>
        ))}
      </div>

      {sel.length > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-10 flex items-center justify-between gap-3 border-t border-ink-800 bg-ink-900 px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3">
          <span className="text-sm text-ink-300">
            Выбрано: {sel.length}
            {sel.length > 1 ? ' (групповой чат)' : ''}
          </span>
          <div className="flex gap-2">
            <Button size="sm" onClick={() => setSel([])}>
              Сбросить
            </Button>
            <Button
              size="sm"
              variant="primary"
              onClick={async () => {
                await useChatStore.getState().startChat(sel);
                setSel([]);
                setView('chat');
              }}
            >
              Начать чат
            </Button>
          </div>
        </div>
      )}

      {editing && <CharacterEditor id={editing} onClose={() => setEditing(null)} />}
    </Shell>
  );
}
