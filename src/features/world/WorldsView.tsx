import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState } from 'react';
import { CATEGORIES, categoryLabel, exportWorld, parseWorldImport, worldStats, WorldImportError } from '@/core/world';
import { db } from '@/db/schema';
import { useChatStore } from '@/features/chat/useChatStore';
import { useToast } from '@/features/nav/useToast';
import { downloadJson } from '@/lib/download';
import { uid } from '@/lib/uid';
import { splitList } from '@/lib/utils';
import type { LoreEntry, WorldCategory, WorldInfoBook } from '@/types';
import { Button } from '@/ui/button';
import { Check, Field, Input, Textarea } from '@/ui/input';
import { Modal } from '@/ui/modal';
import { Shell } from '@/ui/shell';

type Draft = Omit<LoreEntry, 'keys' | 'secondaryKeys'> & { keysText: string };
const toDraft = ({ keys, secondaryKeys: _s, ...rest }: LoreEntry): Draft => ({ ...rest, keysText: keys.join(', ') });
const fromDraft = ({ keysText, ...rest }: Draft): LoreEntry => ({ ...rest, keys: splitList(keysText) });
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

function WorldEditor({ id, onClose }: { id: string; onClose: () => void }) {
  const [book, setBook] = useState<WorldInfoBook | null>(null);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [tab, setTab] = useState<WorldCategory | 'base'>('base');

  useEffect(() => {
    void db.worldInfo.get(id).then((b) => {
      if (b) {
        setBook(b);
        setDrafts(b.entries.map(toDraft));
      }
    });
  }, [id]);
  if (!book) return null;

  const patch = (entryId: string, p: Partial<Draft>) => setDrafts((d) => d.map((x) => (x.id === entryId ? { ...x, ...p } : x)));
  const current: WorldInfoBook = { ...book, entries: drafts.map(fromDraft) };
  const st = worldStats(current);
  const shown = drafts.filter((d) => (d.category ?? 'lore') === tab);
  const count = (c: WorldCategory) => drafts.filter((d) => (d.category ?? 'lore') === c).length;

  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title="Конструктор мира"
      footer={
        <>
          <Button
            variant="outline"
            onClick={async () => {
              await db.worldInfo.update(book.id, { deletedAt: Date.now() });
              useToast.getState().show(`Мир «${book.name}» удалён`, () => db.worldInfo.update(book.id, { deletedAt: null }).then(() => undefined));
              onClose();
            }}
          >
            Удалить
          </Button>
          <Button variant="outline" onClick={() => downloadJson(`${book.name || 'world'}.noxe-world.json`, JSON.parse(exportWorld(current)))}>
            Экспорт
          </Button>
          <Button
            variant="primary"
            onClick={async () => {
              await db.worldInfo.put({ ...current, name: book.name.trim() || 'Без названия', updatedAt: Date.now() });
              // Открытый чат должен сразу увидеть изменения мира.
              await useChatStore.getState().reloadCtx();
              onClose();
            }}
          >
            Сохранить
          </Button>
        </>
      }
    >
      <Field label="Название мира">
        <Input value={book.name} maxLength={120} onChange={(e) => setBook({ ...book, name: e.target.value })} />
      </Field>
      <p className="text-xs text-ink-500">
        Записей: {st.total} (включено {st.enabled}), символов: {st.chars.toLocaleString('ru-RU')}.
        {st.noKeys > 0 && ` Без ключей и без «Всегда»: ${st.noKeys} — такие записи не сработают.`}
      </p>

      <div className="flex flex-wrap gap-1.5">
        <Button size="sm" variant={tab === 'base' ? 'primary' : 'ghost'} onClick={() => setTab('base')}>
          Основа
        </Button>
        {CATEGORIES.map((c) => (
          <Button key={c.id} size="sm" variant={tab === c.id ? 'primary' : 'ghost'} onClick={() => setTab(c.id)}>
            {c.label}
            {count(c.id) ? ` · ${count(c.id)}` : ''}
          </Button>
        ))}
      </div>

      {tab === 'base' ? (
        <Field label="Основа мира: жанр, тон, суть. Всегда попадает в контекст">
          <Textarea
            rows={8}
            maxLength={6000}
            value={book.description ?? ''}
            placeholder="Например: тёмное фэнтези, мир после падения империи; магия стоит жизни; люди боятся ночи…"
            onChange={(e) => setBook({ ...book, description: e.target.value })}
          />
        </Field>
      ) : (
        <>
          <p className="text-xs text-ink-500">{CATEGORIES.find((c) => c.id === tab)?.hint}</p>
          {shown.map((d) => (
            <div key={d.id} className="space-y-2 rounded-xl border border-ink-700 p-3">
              <Input placeholder="Название (например: Город Эрин)" maxLength={120} value={d.name ?? ''} onChange={(e) => patch(d.id, { name: e.target.value })} />
              <Textarea placeholder="Текст, который попадёт в контекст" maxLength={8000} value={d.content} onChange={(e) => patch(d.id, { content: e.target.value })} />
              <Input placeholder="Ключи через запятую: когда упомянуто — запись подключается" value={d.keysText} onChange={(e) => patch(d.id, { keysText: e.target.value })} />
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <Check label="Включена" checked={d.enabled} onChange={(v) => patch(d.id, { enabled: v })} />
                <Check label="Всегда в контексте" checked={!!d.constant} onChange={(v) => patch(d.id, { constant: v })} />
                <select
                  aria-label="Раздел"
                  className="rounded-lg border border-ink-700 bg-ink-900 px-2 py-1 text-sm text-ink-100"
                  value={d.category ?? 'lore'}
                  onChange={(e) => patch(d.id, { category: e.target.value as WorldCategory })}
                >
                  {CATEGORIES.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
                <Button size="sm" variant="outline" className="ml-auto" onClick={() => setDrafts((x) => x.filter((e) => e.id !== d.id))}>
                  Удалить
                </Button>
              </div>
            </div>
          ))}
          <Button onClick={() => setDrafts((x) => [...x, toDraft({ id: uid(), keys: [], content: '', priority: 0, enabled: true, constant: tab === 'rules', category: tab })])}>
            Добавить: {categoryLabel(tab)}
          </Button>
        </>
      )}
    </Modal>
  );
}

export function WorldsView() {
  const all = useLiveQuery(() => db.worldInfo.toArray(), []);
  const worlds = all?.filter((b) => b.scope === 'world' && !b.deletedAt);
  const chat = useChatStore((s) => s.chat);
  const updateChat = useChatStore((s) => s.updateChat);
  const [editing, setEditing] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const toast = useToast.getState().show;

  const create = async () => {
    const b: WorldInfoBook = { id: uid(), name: 'Новый мир', scope: 'world', description: '', entries: [], updatedAt: Date.now() };
    await db.worldInfo.put(b);
    setEditing(b.id);
  };
  const importFile = async (f: File) => {
    try {
      if (f.size > 2_000_000) throw new WorldImportError('Файл слишком большой (максимум 2 МБ).');
      const b = parseWorldImport(await f.text(), uid);
      await db.worldInfo.put(b);
      toast(`Мир «${b.name}» импортирован: записей ${b.entries.length}`);
      setEditing(b.id);
    } catch (e) {
      toast(msg(e));
    }
  };
  const attached = new Set(chat?.worldIds ?? []);
  const toggle = (id: string) =>
    void updateChat({ worldIds: attached.has(id) ? [...attached].filter((x) => x !== id) : [...attached, id] });

  return (
    <Shell
      title="Миры"
      actions={
        <>
          <Button size="sm" onClick={() => file.current?.click()}>
            Импорт
          </Button>
          <Button size="sm" variant="primary" onClick={() => void create()}>
            Новый мир
          </Button>
        </>
      }
    >
      <input
        ref={file}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void importFile(f);
        }}
      />
      <div className="space-y-3">
        {worlds && worlds.length === 0 && (
          <p className="mt-10 text-center text-ink-500">
            Мир — это ваша «библия» истории: основа, география, история, организации, правила. Соберите его один раз и подключайте к любым чатам.
            Мир можно экспортировать в файл и импортировать обратно.
          </p>
        )}
        {worlds?.map((w) => {
          const st = worldStats(w);
          return (
            <div key={w.id} className="rounded-xl border border-ink-800 bg-ink-900 p-3">
              <button onClick={() => setEditing(w.id)} className="flex w-full items-center justify-between text-left">
                <span className="truncate font-medium">{w.name}</span>
                <span className="ml-3 shrink-0 text-xs text-ink-500">{st.total} зап.</span>
              </button>
              {chat ? (
                <div className="mt-2">
                  <Check label="Подключён к этому чату" checked={attached.has(w.id)} onChange={() => toggle(w.id)} />
                </div>
              ) : (
                <p className="mt-1 text-xs text-ink-500">Откройте чат, чтобы подключить мир.</p>
              )}
            </div>
          );
        })}
      </div>
      {editing && <WorldEditor id={editing} onClose={() => setEditing(null)} />}
    </Shell>
  );
}
