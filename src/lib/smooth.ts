/**
 * Плавный вывод стрима: сеть отдаёт текст кусками, а на экране он «подтекает» равномерно.
 * Чем больше накопилось невыведенного текста, тем быстрее догоняем (экспоненциально).
 */
export function nextShown(shown: number, total: number, dtMs: number): number {
  const lag = total - shown;
  if (lag <= 0) return total;
  const perSec = Math.max(40, lag * 6);
  const step = Math.max(1, Math.round((perSec * Math.min(Math.max(dtMs, 0), 100)) / 1000));
  return Math.min(total, shown + step);
}

/** Срез по длине без разрыва суррогатной пары (эмодзи не должны мигать «ромбиком»). */
export function safeSlice(text: string, n: number): string {
  if (n >= text.length) return text;
  if (n <= 0) return '';
  const c = text.charCodeAt(n - 1);
  return text.slice(0, c >= 0xd800 && c <= 0xdbff ? n + 1 : n);
}
