/** Логика напоминания о резервной копии (чистая функция — легко тестировать). */
export const BACKUP_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;

/** Пора ли напомнить о копии: прошла неделя с последней копии (или с начала отсчёта) и в базе есть чаты. */
export function backupDue(a: {
  enabled: boolean;
  lastBackupAt: number;
  anchorAt: number;
  hasData: boolean;
  now: number;
}): boolean {
  if (!a.enabled || !a.hasData || a.anchorAt === 0) return false;
  return a.now - Math.max(a.lastBackupAt, a.anchorAt) >= BACKUP_INTERVAL_MS;
}
