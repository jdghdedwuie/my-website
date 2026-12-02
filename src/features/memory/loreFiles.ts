import {
  LIMITS,
  LoreImportError,
  chunkText,
  cleanText,
  docxToText,
  txtToText,
  validateFile,
} from '@/core/lore-import';
import { db } from '@/db/schema';
import { uid } from '@/lib/uid';
import type { LoreDoc, MemoryEntry } from '@/types';

export interface IngestResult {
  name: string;
  ok: boolean;
  chars?: number;
  chunks?: number;
  updated?: boolean;
  error?: string;
}

const withTimeout = <T,>(p: Promise<T>, ms: number): Promise<T> =>
  Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new LoreImportError('Файл обрабатывается слишком долго.')), ms))]);

async function extract(kind: LoreDocKind, bytes: Uint8Array): Promise<string> {
  if (kind === 'txt') return txtToText(bytes);
  if (kind === 'docx') return docxToText(bytes);
  const { pdfToText } = await import('@/core/lore-import/pdf');
  return pdfToText(bytes);
}
type LoreDocKind = LoreDoc['kind'];

const sourceOf = (docId: string) => `lore:${docId}`;

async function dropEntries(chatId: string, docId: string) {
  const now = Date.now();
  const old = await db.memory.where('chatId').equals(chatId).filter((e) => e.source === sourceOf(docId) && !e.deletedAt).toArray();
  if (old.length) await db.memory.bulkPut(old.map((e) => ({ ...e, deletedAt: now })));
}

/**
 * Загружает файлы в память мира выбранного чата. Лимиты: ≤5 файлов, ≤5 МБ, ≤60 000 символов за раз.
 * Файл с тем же именем (или replaceDocId) заменяет прежнюю версию документа. Ничего не отправляется на сервер.
 */
export async function ingestLoreFiles(chatId: string, files: File[], opts: { replaceDocId?: string } = {}): Promise<IngestResult[]> {
  const results: IngestResult[] = [];
  const docs = await db.loreDocs.where('chatId').equals(chatId).toArray();
  let budget: number = LIMITS.maxCharsPerUpload;

  for (const [i, file] of files.entries()) {
    const name = file.name;
    try {
      if (i >= LIMITS.maxFiles) throw new LoreImportError(`За один раз — не больше ${LIMITS.maxFiles} файлов.`);
      const head = new Uint8Array(await file.slice(0, 8192).arrayBuffer());
      const kind = validateFile(name, file.size, head);
      const bytes = new Uint8Array(await file.arrayBuffer());
      const text = cleanText(await withTimeout(extract(kind, bytes), 60_000));
      if (!text) throw new LoreImportError(kind === 'pdf' ? 'В PDF нет текста (похоже на скан или картинки — они пока не поддерживаются).' : 'В файле нет текста.');
      if (text.length > budget)
        throw new LoreImportError(
          `Не помещается: в файле ${text.length.toLocaleString('ru')} символов, а за один раз можно ${LIMITS.maxCharsPerUpload.toLocaleString('ru')} (осталось ${budget.toLocaleString('ru')}). Загрузите его частями.`,
        );
      const title = name.replace(/\.[^.]+$/, '').slice(0, 40) || 'Лор';
      const chunks = chunkText(text, title);
      const prev = (opts.replaceDocId && i === 0 ? docs.find((d) => d.id === opts.replaceDocId) : undefined) ?? docs.find((d) => d.name === name);
      const id = prev?.id ?? uid();
      const now = Date.now();
      const doc: LoreDoc = { id, chatId, name, kind, size: file.size, chars: text.length, chunks: chunks.length, addedAt: prev?.addedAt ?? now, updatedAt: now };
      const entries: MemoryEntry[] = chunks.map((c, k) => ({
        id: uid(),
        chatId,
        kind: 'world',
        subject: c.subject,
        text: c.text,
        // Лор — канон от пользователя: автоматическое обновление памяти его не перезаписывает.
        manual: true,
        source: sourceOf(id),
        asOf: 0, // присутствует в любой ветке сюжета
        createdAt: now + k,
        updatedAt: now,
      }));
      await db.transaction('rw', db.memory, db.loreDocs, async () => {
        if (prev) await dropEntries(chatId, id);
        await db.memory.bulkPut(entries);
        await db.loreDocs.put(doc);
      });
      if (prev) docs.splice(docs.indexOf(prev), 1, doc);
      else docs.push(doc);
      budget -= text.length;
      results.push({ name, ok: true, chars: text.length, chunks: chunks.length, updated: !!prev });
    } catch (e) {
      results.push({ name, ok: false, error: e instanceof LoreImportError ? e.message : 'Не удалось обработать файл.' });
    }
  }
  return results;
}

export async function deleteLoreDoc(chatId: string, docId: string) {
  await db.transaction('rw', db.memory, db.loreDocs, async () => {
    await dropEntries(chatId, docId);
    await db.loreDocs.delete(docId);
  });
}
