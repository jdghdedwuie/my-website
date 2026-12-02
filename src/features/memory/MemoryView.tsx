import { useLiveQuery } from 'dexie-react-hooks';
import { useRef, useState } from 'react';
import { FIELD_LABEL, KIND_LABEL, MEMORY_KINDS, CHARACTER_FIELDS, mergeIncoming } from '@/core/memory';
import { db } from '@/db/schema';
import { useChatStore } from '@/features/chat/useChatStore';
import { useToast } from '@/features/nav/useToast';
import { useSettings } from '@/features/settings/useSettings';
import { uid } from '@/lib/uid';
import type { MemoryEntry, MemoryKind } from '@/types';
import { Button } from '@/ui/button';
import { Check, Field, Input, Textarea } from '@/ui/input';
import { Modal } from '@/ui/modal';
import { Shell } from '@/ui/shell';
import { deleteLoreDoc, ingestLoreFiles, type IngestResult } from './loreFiles';
import { compressTimeline, runMemoryUpdate } from './service';

const select = 'w-full rounded-lg border border-ink-700 bg-ink-900 px-3 py-2 text-ink-100 focus:border-tide-500 focus:outline-none';

interface Draft {
  id?: string;
  kind: MemoryKind;
  subject: string;
  field: string;
  text: string;
  secret: boolean;
  when: string;
}
const blank: Draft = { kind: 'character', subject: '', field: 'personality', text: '', secret: false, when: '' };

export function MemoryView() {
  const chat = useChatStore((s) => s.chat);
  const { settings, save } = useSettings();
  const toast = useToast.getState().show;
  const [edit, setEdit] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const loreRef = useRef<HTMLInputElement>(null);
  const replaceId = useRef<string | undefined>(undefined);
  const [loreBusy, setLoreBusy] = useState(false);
  const [loreResults, setLoreResults] = useState<IngestResult[]>([]);
  const docs = useLiveQuery(() => (chat ? db.loreDocs.where('chatId').equals(chat.id).toArray() : []), [chat?.id]);

  const entries = useLiveQuery(
    () => (chat ? db.memory.where('chatId').equals(chat.id).filter((e) => !e.deletedAt).toArray() : []),
    [chat?.id],
  );
  const reload = () => void useChatStore.getState().reloadCtx();

  if (!chat)
    return (
      <Shell title="Память и миры">
        <p className="mt-16 text-center text-ink-500">Откройте или создайте чат — у каждого чата своя память.</p>
      </Shell>
    );

  const list = (entries ?? []).filter((e) => showArchived || !e.archived);
  const act = async (fn: () => Promise<string>) => {
    setBusy(true);
    try {
      toast(await fn(), undefined, undefined, 6000);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), undefined, undefined, 8000);
    } finally {
      setBusy(false);
      reload();
    }
  };

  const saveDraft = async () => {
    if (!edit || !edit.text.trim()) return;
    const now = Date.now();
    const existing = (entries ?? []).find((e) => e.id === edit.id);
    if (existing) {
      // Ручная правка: запись становится «ручной» и получает приоритет над автообновлениями.
      await db.memory.put({
        ...existing,
        kind: edit.kind,
        subject: edit.kind === 'scene' ? 'scene' : edit.subject.trim() || existing.subject,
        field: edit.kind === 'character' ? edit.field : undefined,
        text: edit.text.trim(),
        secret: edit.secret || undefined,
        when: edit.when.trim() || undefined,
        manual: true,
        updatedAt: now,
      });
    } else {
      const { upserts } = mergeIncoming(
        entries ?? [],
        [{ kind: edit.kind, subject: edit.subject, field: edit.field, text: edit.text, secret: edit.secret, when: edit.when.trim() || undefined }],
        { chatId: chat.id, now, asOf: now, uid, manual: true, source: 'manual' },
      );
      await db.memory.bulkPut(upserts);
    }
    setEdit(null);
    reload();
  };

  const uploadLore = async (files: File[]) => {
    if (!files.length) return;
    setLoreBusy(true);
    try {
      const r = await ingestLoreFiles(chat.id, files, { replaceDocId: replaceId.current });
      setLoreResults(r);
      const ok = r.filter((x) => x.ok).length;
      toast(ok ? `Лор загружен: файлов ${ok}` : 'Не удалось загрузить файлы', undefined, undefined, 5000);
      reload();
    } finally {
      replaceId.current = undefined;
      setLoreBusy(false);
    }
  };

  const exportMemory = () => {
    const blob = new Blob([JSON.stringify({ app: 'noxe-memory', version: 1, chat: chat.title, entries: entries ?? [] }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `noxe-memory-${chat.title.replace(/[^\p{L}\p{N}]+/gu, '_').slice(0, 40) || 'chat'}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const importMemory = async (file: File) => {
    try {
      const j = JSON.parse(await file.text()) as { app?: string; entries?: Partial<MemoryEntry>[] };
      if (j.app !== 'noxe-memory' || !Array.isArray(j.entries)) throw new Error('Это не файл памяти NOXE');
      const now = Date.now();
      const rows: MemoryEntry[] = j.entries
        .filter((e) => e && MEMORY_KINDS.includes(e.kind as MemoryKind) && typeof e.text === 'string' && e.text.trim())
        .slice(0, 2000)
        .map((e, i) => ({
          id: uid(),
          chatId: chat.id, // импорт всегда в текущий чат — чужие chatId из файла игнорируются
          kind: e.kind as MemoryKind,
          subject: String(e.subject ?? '').slice(0, 80),
          field: e.field ? String(e.field).slice(0, 30) : undefined,
          text: String(e.text).slice(0, 1500),
          secret: e.secret || undefined,
          pinned: e.pinned || undefined,
          manual: true,
          when: e.when ? String(e.when).slice(0, 60) : undefined,
          participants: Array.isArray(e.participants) ? e.participants.map(String).slice(0, 8) : undefined,
          archived: e.archived || undefined,
          source: 'import',
          asOf: now,
          createdAt: typeof e.createdAt === 'number' ? e.createdAt : now + i,
          updatedAt: now,
        }));
      await db.memory.bulkPut(rows);
      toast(`Импортировано записей: ${rows.length}`);
      reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Не удалось импортировать', undefined, undefined, 6000);
    }
  };

  return (
    <Shell
      title="Память и миры"
      actions={
        <Button size="sm" variant="primary" onClick={() => setEdit({ ...blank })}>
          Добавить
        </Button>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-ink-500">
          Память относится только к чату «{chat.title}». Закреплённые и исправленные вами факты автоматика не перезаписывает. Команды в чате: <code>/Noxe</code>.
        </p>
        <div className="space-y-2 rounded-2xl bg-ink-900 p-4">
          <Check label="Вести память автоматически (тратит запросы к модели)" checked={settings.memoryAuto} onChange={(v) => void save({ memoryAuto: v })} />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={busy} onClick={() => void act(async () => {
              const r = await runMemoryUpdate(chat.id, { force: true });
              if (r.status === 'busy') return 'Память уже обновляется';
              if (r.status === 'skipped') return `Обновлять нечего${r.reason ? ` (${r.reason})` : ''}`;
              return `Готово: изменено ${r.added}${r.conflicts ? `, не применено из-за закреплённых фактов: ${r.conflicts}` : ''}`;
            })}>
              Обновить сейчас
            </Button>
            <Button size="sm" disabled={busy} onClick={() => void act(async () => {
              const n = await compressTimeline(chat.id);
              return n ? `Свёрнуто событий: ${n} (оригиналы сохранены)` : 'Пока нечего сжимать';
            })}>
              Сжать старые события
            </Button>
            <Button size="sm" onClick={exportMemory}>Экспорт</Button>
            <Button size="sm" onClick={() => fileRef.current?.click()}>Импорт</Button>
            <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void importMemory(f); }} />
          </div>
          <Check label="Показывать свёрнутые записи" checked={showArchived} onChange={setShowArchived} />
        </div>

        <section className="space-y-2 rounded-2xl bg-ink-900 p-4">
          <h3 className="text-sm font-semibold uppercase tracking-wide text-ink-500">Лор из файлов</h3>
          <p className="text-xs text-ink-500">
            TXT, PDF, DOCX: до 5 файлов за раз, до 5 МБ каждый, до 60 000 символов за раз. Большой лор загружайте частями. Файлы читаются на вашем
            устройстве и никуда не отправляются; текст сохраняется в память мира этого чата и подгружается, когда нужен.
          </p>
          <Button size="sm" variant="primary" disabled={loreBusy} onClick={() => { replaceId.current = undefined; loreRef.current?.click(); }}>
            {loreBusy ? 'Обрабатываю…' : 'Загрузить файлы'}
          </Button>
          <input
            ref={loreRef}
            type="file"
            multiple
            hidden
            accept=".txt,.pdf,.docx,text/plain,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ''; void uploadLore(f); }}
          />
          {(docs ?? []).map((d) => (
            <div key={d.id} className="flex items-center justify-between gap-2 rounded-xl bg-ink-950/60 px-3 py-2 text-xs">
              <span className="min-w-0 truncate">
                {d.name} · {d.kind.toUpperCase()} · {d.chars.toLocaleString('ru')} симв. · записей {d.chunks}
              </span>
              <span className="flex shrink-0 gap-1">
                <Button size="sm" disabled={loreBusy} onClick={() => { replaceId.current = d.id; loreRef.current?.click(); }}>Обновить</Button>
                <Button size="sm" variant="outline" disabled={loreBusy} onClick={async () => {
                  if (!window.confirm(`Удалить документ «${d.name}» и его записи из памяти?`)) return;
                  await deleteLoreDoc(chat.id, d.id);
                  reload();
                }}>✕</Button>
              </span>
            </div>
          ))}
          {loreResults.map((r, i) => (
            <p key={i} className={`text-xs ${r.ok ? 'text-ink-300' : 'text-ember-500'}`}>
              {r.ok ? `✓ ${r.name}: ${r.updated ? 'обновлён' : 'добавлен'}, записей ${r.chunks}` : `✕ ${r.name}: ${r.error}`}
            </p>
          ))}
        </section>

        {MEMORY_KINDS.map((kind) => {
          const es = list.filter((e) => e.kind === kind).sort((a, b) => a.createdAt - b.createdAt);
          if (!es.length) return null;
          return (
            <section key={kind} className="space-y-2">
              <h3 className="text-sm font-semibold uppercase tracking-wide text-ink-500">{KIND_LABEL[kind]} · {es.length}</h3>
              {es.map((e) => (
                <div key={e.id} className={`rounded-2xl bg-ink-900 p-3 text-sm ${e.archived ? 'opacity-50' : ''}`}>
                  <div className="mb-1 flex items-center justify-between gap-2 text-xs text-ink-500">
                    <span className="min-w-0 truncate">
                      {e.kind === 'character' ? `${e.subject} · ${FIELD_LABEL[e.field ?? 'bio'] ?? e.field}` : e.kind === 'world' ? e.subject : e.when ?? ''}
                      {e.secret ? ' · секрет' : ''}
                      {e.manual ? ' · ручная' : ''}
                      {e.archived ? ' · свёрнута' : ''}
                    </span>
                    {!e.archived && (
                      <span className="flex shrink-0 gap-1">
                        <Button size="sm" variant={e.pinned ? 'primary' : 'ghost'} aria-label="Закрепить" onClick={async () => { await db.memory.update(e.id, { pinned: !e.pinned || undefined, updatedAt: Date.now() }); reload(); }}>📌</Button>
                        <Button size="sm" onClick={() => setEdit({ id: e.id, kind: e.kind, subject: e.subject, field: e.field ?? 'personality', text: e.text, secret: !!e.secret, when: e.when ?? '' })}>Изменить</Button>
                        <Button size="sm" variant="outline" onClick={async () => { await db.memory.update(e.id, { deletedAt: Date.now() }); reload(); toast('Запись удалена', async () => { await db.memory.update(e.id, { deletedAt: null }); reload(); }); }}>✕</Button>
                      </span>
                    )}
                  </div>
                  <div className="whitespace-pre-wrap text-ink-100">{e.text}</div>
                </div>
              ))}
            </section>
          );
        })}
        {!list.length && <p className="mt-10 text-center text-ink-500">Память пока пуста. Она начнёт заполняться по ходу чата, или добавьте записи вручную.</p>}
      </div>

      {edit && (
        <Modal
          open
          onOpenChange={(o) => !o && setEdit(null)}
          title={edit.id ? 'Изменить запись' : 'Новая запись'}
          footer={<><Button onClick={() => setEdit(null)}>Отмена</Button><Button variant="primary" onClick={() => void saveDraft()}>Сохранить</Button></>}
        >
          <Field label="Раздел">
            <select className={select} value={edit.kind} onChange={(e) => setEdit({ ...edit, kind: e.target.value as MemoryKind })}>
              {MEMORY_KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
            </select>
          </Field>
          {(edit.kind === 'character' || edit.kind === 'world') && (
            <Field label={edit.kind === 'character' ? 'Имя персонажа' : 'Тема (место, организация, правило…)'}>
              <Input value={edit.subject} onChange={(e) => setEdit({ ...edit, subject: e.target.value })} />
            </Field>
          )}
          {edit.kind === 'character' && (
            <Field label="Что описываем">
              <select className={select} value={edit.field} onChange={(e) => setEdit({ ...edit, field: e.target.value, secret: e.target.value === 'secrets' ? true : edit.secret })}>
                {CHARACTER_FIELDS.map((f) => <option key={f} value={f}>{FIELD_LABEL[f]}</option>)}
              </select>
            </Field>
          )}
          {edit.kind === 'timeline' && (
            <Field label="Когда (необязательно)"><Input value={edit.when} onChange={(e) => setEdit({ ...edit, when: e.target.value })} /></Field>
          )}
          <Field label="Текст"><Textarea value={edit.text} onChange={(e) => setEdit({ ...edit, text: e.target.value })} /></Field>
          {edit.kind === 'character' && <Check label="Секрет (модель не раскроет его без сюжетной причины)" checked={edit.secret} onChange={(v) => setEdit({ ...edit, secret: v })} />}
        </Modal>
      )}
    </Shell>
  );
}
