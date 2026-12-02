import { LIMITS, LoreImportError } from './index';

/**
 * Извлечение текста из PDF через pdf.js (подгружается лениво — только при загрузке PDF).
 * Скрипты и формы не исполняются (isEvalSupported: false), число страниц ограничено.
 * Сканы без текстового слоя дадут пустой результат — вызывающий код сообщит об этом пользователю.
 */
export async function pdfToText(bytes: Uint8Array): Promise<string> {
  const pdfjs = await import('pdfjs-dist');
  if (typeof window !== 'undefined' && !pdfjs.GlobalWorkerOptions.workerSrc) {
    const w = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
    pdfjs.GlobalWorkerOptions.workerSrc = w.default;
  }
  const task = pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false, useSystemFonts: false, disableFontFace: true });
  let doc;
  try {
    doc = await task.promise;
  } catch (e) {
    void task.destroy();
    const n = e instanceof Error ? e.name : '';
    throw new LoreImportError(n === 'PasswordException' ? 'PDF защищён паролем.' : 'Не удалось прочитать PDF (файл повреждён).');
  }
  try {
    if (doc.numPages > LIMITS.maxPdfPages) throw new LoreImportError(`В PDF больше ${LIMITS.maxPdfPages} страниц — разделите файл.`);
    const pages: string[] = [];
    let chars = 0;
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      let line = '';
      const lines: string[] = [];
      for (const it of content.items) {
        if (!('str' in it)) continue;
        line += it.str;
        if (it.hasEOL) {
          lines.push(line);
          line = '';
        }
      }
      if (line) lines.push(line);
      const text = lines.join('\n');
      pages.push(text);
      chars += text.length;
      if (chars > LIMITS.maxCharsPerUpload * 3) break; // дальше всё равно не поместится — не тратим время
    }
    return pages.join('\n\n');
  } finally {
    void task.destroy(); // освобождает воркер и память
  }
}
