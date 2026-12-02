/**
 * Импорт лора из файлов: TXT / PDF / DOCX. Чистая логика без React и БД.
 * Всё выполняется в браузере: файлы на сервер не отправляются. Файл считается недоверенным:
 * проверяем размер и сигнатуру (а не только расширение), ограничиваем распаковку (защита от zip-бомб),
 * вытаскиваем только текст (никакие макросы/скрипты/ссылки не исполняются).
 */

export const LIMITS = {
  maxFiles: 5,
  maxFileBytes: 5 * 1024 * 1024,
  maxCharsPerUpload: 60_000,
  /** Верхняя граница распакованного word/document.xml (защита от zip-бомб). */
  maxXmlBytes: 25 * 1024 * 1024,
  maxPdfPages: 400,
  chunkChars: 1200,
} as const;

export type LoreFileKind = 'txt' | 'pdf' | 'docx';

export class LoreImportError extends Error {}

const fail = (m: string): never => {
  throw new LoreImportError(m);
};

// ───────── проверка файла ─────────
export function validateFile(name: string, size: number, head: Uint8Array): LoreFileKind {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? '';
  if (!['txt', 'pdf', 'docx'].includes(ext)) return fail('Поддерживаются только файлы TXT, PDF и DOCX (картинки пока не поддерживаются).');
  if (size <= 0) return fail('Файл пустой.');
  if (size > LIMITS.maxFileBytes) return fail(`Файл больше ${LIMITS.maxFileBytes / 1024 / 1024} МБ.`);
  const kind = ext as LoreFileKind;
  const ascii = (a: number, b: number) => String.fromCharCode(...head.slice(a, b));
  if (kind === 'pdf' && !ascii(0, 1024).includes('%PDF-')) return fail('Файл не похож на PDF (повреждён или переименован).');
  if (kind === 'docx' && !(head[0] === 0x50 && head[1] === 0x4b && head[2] === 3 && head[3] === 4))
    return fail('Файл не похож на DOCX (повреждён или переименован). Старый формат .doc не поддерживается.');
  if (kind === 'txt' && head.slice(0, 8192).includes(0)) return fail('Файл не похож на текстовый (содержит двоичные данные).');
  return kind;
}

// ───────── ZIP (нужен только для DOCX) ─────────
const u16 = (b: Uint8Array, o: number) => b[o]! | (b[o + 1]! << 8);
const u32 = (b: Uint8Array, o: number) => (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24)) >>> 0;

async function inflateRaw(data: Uint8Array, maxOut: number): Promise<Uint8Array> {
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  void writer.write(data as unknown as BufferSource).then(() => writer.close()).catch(() => undefined);
  const reader = ds.readable.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maxOut) {
      void reader.cancel().catch(() => undefined);
      return fail('Документ слишком большой после распаковки (возможна «бомба»).');
    }
    parts.push(value);
  }
  const out = new Uint8Array(total);
  let p = 0;
  for (const c of parts) {
    out.set(c, p);
    p += c.length;
  }
  return out;
}

export async function readZipEntry(zip: Uint8Array, entryName: string, maxOut: number): Promise<Uint8Array | null> {
  let eocd = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 65_535); i--) {
    if (u32(zip, i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return fail('Повреждённый архив DOCX.');
  const count = u16(zip, eocd + 10);
  let p = u32(zip, eocd + 16);
  if (count === 0xffff || p === 0xffffffff) return fail('Слишком большой архив DOCX (ZIP64 не поддерживается).');
  for (let n = 0; n < count && n < 10_000; n++) {
    if (p + 46 > zip.length || u32(zip, p) !== 0x02014b50) return fail('Повреждённый архив DOCX.');
    const flags = u16(zip, p + 8);
    const method = u16(zip, p + 10);
    const csize = u32(zip, p + 20);
    const usize = u32(zip, p + 24);
    const nlen = u16(zip, p + 28);
    const elen = u16(zip, p + 30);
    const clen = u16(zip, p + 32);
    const lho = u32(zip, p + 42);
    const name = new TextDecoder().decode(zip.slice(p + 46, p + 46 + nlen));
    if (name === entryName) {
      if (flags & 1) return fail('DOCX защищён паролем.');
      if (usize > maxOut) return fail('Документ слишком большой после распаковки.');
      if (lho + 30 > zip.length || u32(zip, lho) !== 0x04034b50) return fail('Повреждённый архив DOCX.');
      const start = lho + 30 + u16(zip, lho + 26) + u16(zip, lho + 28);
      if (start + csize > zip.length) return fail('Повреждённый архив DOCX.');
      const raw = zip.subarray(start, start + csize);
      if (method === 0) return raw.length > maxOut ? fail('Документ слишком большой.') : raw.slice();
      if (method === 8) return inflateRaw(raw, maxOut);
      return fail('Неподдерживаемый способ сжатия в DOCX.');
    }
    p += 46 + nlen + elen + clen;
  }
  return null;
}

// ───────── извлечение текста ─────────
const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decodeEntities = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1]!.toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    }
    return ENT[e.toLowerCase()] ?? m;
  });

export function docxXmlToText(xml: string): string {
  const out: string[] = [];
  const re = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\s*\/>|<w:br\s*\/>|<\/w:p>|<\/w:tc>/g;
  for (let m = re.exec(xml); m; m = re.exec(xml)) {
    const t = m[0];
    if (m[1] !== undefined) out.push(decodeEntities(m[1]));
    else if (t.startsWith('<w:tab')) out.push('\t');
    else if (t.startsWith('<w:br')) out.push('\n');
    else if (t === '</w:tc>') out.push('\t');
    else out.push('\n');
  }
  return out.join('');
}

export async function docxToText(bytes: Uint8Array): Promise<string> {
  const xml = await readZipEntry(bytes, 'word/document.xml', LIMITS.maxXmlBytes);
  if (!xml) return fail('В файле не найден текст документа (это не DOCX из Word/LibreOffice?).');
  return docxXmlToText(new TextDecoder('utf-8').decode(xml));
}

export function txtToText(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    // Частый случай для русских файлов из старых редакторов.
    return new TextDecoder('windows-1251').decode(bytes);
  }
}

/** Нормализация: без BOM/управляющих символов, не больше одной пустой строки подряд. */
export function cleanText(s: string): string {
  return s
    .replace(/^﻿/, '')
    .replace(/[​-‍⁠﻿]/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// ───────── нарезка на записи памяти ─────────
export interface LoreChunk {
  subject: string;
  text: string;
}

const looksLikeHeading = (l: string) => {
  const t = l.trim();
  if (!t || t.length > 80) return false;
  if (/^#{1,6}\s+\S/.test(t)) return true;
  if (/[.!?…,;]$/.test(t)) return false;
  const letters = t.replace(/[^\p{L}]/gu, '');
  return (letters.length >= 3 && t === t.toUpperCase()) || /^(глава|часть|раздел|chapter|part)\b/i.test(t) || /:$/.test(t);
};

/**
 * Делит текст на записи ≤ ~chunkChars по абзацам. Тема записи — ближайший заголовок, иначе «Название · N».
 * Оригинальный порядок сохраняется. Слишком длинные абзацы режутся по предложениям.
 */
export function chunkText(text: string, title: string, max: number = LIMITS.chunkChars): LoreChunk[] {
  const paras: { t: string; heading?: string }[] = [];
  let heading = '';
  for (const block of text.split(/\n{2,}/)) {
    const lines = block.split('\n');
    const first = lines[0] ?? '';
    if (lines.length >= 1 && looksLikeHeading(first)) {
      heading = first.replace(/^#{1,6}\s+/, '').replace(/:$/, '').trim();
      const rest = lines.slice(1).join('\n').trim();
      if (rest) paras.push({ t: rest, heading });
    } else if (block.trim()) paras.push({ t: block.trim(), heading });
  }
  const pieces: { t: string; heading?: string }[] = [];
  for (const p of paras) {
    if (p.t.length <= max) {
      pieces.push(p);
      continue;
    }
    let cur = '';
    for (const sent of p.t.split(/(?<=[.!?…])\s+|\n/)) {
      if (cur && cur.length + sent.length + 1 > max) {
        pieces.push({ t: cur, heading: p.heading });
        cur = '';
      }
      // Одно «предложение» длиннее лимита — режем жёстко.
      for (let s = sent; s; s = s.slice(max)) {
        if (s.length <= max) {
          cur = cur ? `${cur} ${s}` : s;
          break;
        }
        pieces.push({ t: s.slice(0, max), heading: p.heading });
      }
    }
    if (cur) pieces.push({ t: cur, heading: p.heading });
  }
  const chunks: LoreChunk[] = [];
  let buf = '';
  let bufHeading: string | undefined;
  const flush = () => {
    if (!buf) return;
    chunks.push({ subject: (bufHeading || `${title} · ${chunks.length + 1}`).slice(0, 80), text: buf });
    buf = '';
    bufHeading = undefined;
  };
  for (const p of pieces) {
    if (buf && (buf.length + p.t.length + 2 > max || (p.heading && p.heading !== bufHeading))) flush();
    buf = buf ? `${buf}\n\n${p.t}` : p.t;
    bufHeading ??= p.heading;
  }
  flush();
  // Один заголовок на несколько записей: «Тема», «Тема (2)»…
  const seen = new Map<string, number>();
  return chunks.map((c) => {
    const n = (seen.get(c.subject) ?? 0) + 1;
    seen.set(c.subject, n);
    return n === 1 ? c : { ...c, subject: `${c.subject} (${n})`.slice(0, 80) };
  });
}
