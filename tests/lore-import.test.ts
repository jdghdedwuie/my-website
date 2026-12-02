import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  LIMITS,
  chunkText,
  cleanText,
  docxToText,
  docxXmlToText,
  readZipEntry,
  txtToText,
  validateFile,
} from '../src/core/lore-import/index';

/** Минимальный ZIP-писатель для тестов. */
function makeZip(files: Record<string, Uint8Array | string>, opts: { store?: boolean; claimSize?: number } = {}): Uint8Array {
  const enc = new TextEncoder();
  const chunks: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = typeof content === 'string' ? enc.encode(content) : content;
    const comp = opts.store ? Buffer.from(data) : deflateRawSync(data);
    const nb = Buffer.from(name);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(opts.store ? 0 : 8, 8);
    lh.writeUInt32LE(comp.length, 18);
    lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(nb.length, 26);
    chunks.push(lh, nb, comp);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(opts.store ? 0 : 8, 10);
    ch.writeUInt32LE(comp.length, 20);
    ch.writeUInt32LE(opts.claimSize ?? data.length, 24);
    ch.writeUInt16LE(nb.length, 28);
    ch.writeUInt32LE(offset, 42);
    central.push(ch, nb);
    offset += lh.length + nb.length + comp.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...chunks, cd, end]));
}
const docXml = (paras: string[]) =>
  `<?xml version="1.0"?><w:document><w:body>${paras.map((p) => `<w:p><w:r><w:t xml:space="preserve">${p}</w:t></w:r></w:p>`).join('')}</w:body></w:document>`;

describe('validateFile', () => {
  const pdf = new TextEncoder().encode('%PDF-1.7\n...');
  const zip = new Uint8Array([0x50, 0x4b, 3, 4, 0]);
  it('принимает корректные файлы', () => {
    expect(validateFile('a.TXT', 10, new TextEncoder().encode('привет'))).toBe('txt');
    expect(validateFile('a.pdf', 10, pdf)).toBe('pdf');
    expect(validateFile('a.docx', 10, zip)).toBe('docx');
  });
  it('отклоняет по размеру, типу и подделке расширения', () => {
    expect(() => validateFile('a.txt', LIMITS.maxFileBytes + 1, new Uint8Array(1))).toThrow('МБ');
    expect(() => validateFile('a.png', 10, new Uint8Array(1))).toThrow('TXT, PDF и DOCX');
    expect(() => validateFile('a.doc', 10, new Uint8Array(1))).toThrow('TXT, PDF и DOCX');
    expect(() => validateFile('a.txt', 0, new Uint8Array(1))).toThrow('пустой');
    expect(() => validateFile('evil.pdf', 10, new TextEncoder().encode('MZ\x90 exe'))).toThrow('не похож на PDF');
    expect(() => validateFile('evil.docx', 10, pdf)).toThrow('не похож на DOCX');
    expect(() => validateFile('bin.txt', 10, new Uint8Array([65, 0, 66]))).toThrow('двоичные');
  });
});

describe('DOCX', () => {
  it('достаёт текст абзацев, таблиц и спецсимволы', async () => {
    const zip = makeZip({ 'word/document.xml': docXml(['Глава 1', 'Алиса &amp; Боб &lt;друзья&gt; &#1103;']), '[Content_Types].xml': '<x/>' });
    const t = cleanText(await docxToText(zip));
    expect(t).toContain('Глава 1');
    expect(t).toContain('Алиса & Боб <друзья> я');
    const tbl = docxXmlToText('<w:tc><w:p><w:r><w:t>A</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>B</w:t></w:r></w:p></w:tc>');
    expect(tbl).toContain('A');
    expect(tbl).toContain('B');
  });
  it('работает и с несжатыми записями; чужой тип без document.xml — ошибка', async () => {
    expect(await docxToText(makeZip({ 'word/document.xml': docXml(['hi']) }, { store: true }))).toContain('hi');
    await expect(docxToText(makeZip({ 'other.xml': 'x' }))).rejects.toThrow('не найден текст');
  });
  it('защита от zip-бомбы: и по заявленному размеру, и по факту распаковки', async () => {
    const huge = new Uint8Array(LIMITS.maxXmlBytes + 1024); // сжимается в крошечный архив
    const bomb = makeZip({ 'word/document.xml': huge });
    expect(bomb.length < 100_000).toBe(true);
    await expect(docxToText(bomb)).rejects.toThrow('слишком большой');
    const lying = makeZip({ 'word/document.xml': huge }, { claimSize: 10 }); // в заголовке соврали
    await expect(readZipEntry(lying, 'word/document.xml', 1_000_000)).rejects.toThrow('слишком большой');
  });
  it('повреждённый архив не роняет приложение', async () => {
    await expect(docxToText(new Uint8Array([0x50, 0x4b, 3, 4, 1, 2, 3]))).rejects.toThrow('Повреждённый');
  });
});

describe('TXT и очистка', () => {
  it('UTF-8 и windows-1251', () => {
    expect(txtToText(new TextEncoder().encode('Привет'))).toBe('Привет');
    expect(txtToText(new Uint8Array([0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2]))).toBe('Привет'); // «Привет» в cp1251
  });
  it('cleanText убирает мусор, но не текст', () => {
    expect(cleanText('﻿a​b\r\n\r\n\r\n\r\nc\u0000  ')).toBe('ab\n\nc');
  });
});

describe('chunkText', () => {
  it('режет по заголовкам, держит размер и порядок, не теряет текст', () => {
    const text = `ГЛАВА 1\n\n${'Алиса пришла в замок. '.repeat(30)}\n\nМир:\n\nМагия запрещена законом.\n\n${'Долгий абзац без точек '.repeat(150)}`;
    const ch = chunkText(text, 'Лор', 500);
    expect(ch.length > 3).toBe(true);
    expect(ch.every((c) => c.text.length <= 500)).toBe(true);
    expect(ch[0]!.subject).toBe('ГЛАВА 1');
    expect(ch.some((c) => c.subject === 'Мир' && c.text.includes('Магия запрещена'))).toBe(true);
    const joined = ch.map((c) => c.text).join(' ').replace(/\s+/g, ' ');
    expect(joined).toContain('Магия запрещена законом.');
    expect(new Set(ch.map((c) => c.subject)).size).toBe(ch.length); // темы уникальны
  });
  it('без заголовков называет записи по документу', () => {
    const ch = chunkText('Просто текст. '.repeat(200), 'Мир', 400);
    expect(ch[0]!.subject).toBe('Мир · 1');
    expect(chunkText('', 'x')).toHaveLength(0);
  });
});
