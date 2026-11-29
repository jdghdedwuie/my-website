import { exportAll } from '@/db/export-import';
import { db } from '@/db/schema';
import { useSettings } from '@/features/settings/useSettings';
import { downloadJson } from './download';

export { BACKUP_INTERVAL_MS, backupDue } from '@/core/backup-due';

export async function hasChats(): Promise<boolean> {
  return (await db.chats.filter((c) => !c.deletedAt).count()) > 0;
}

/** Скачивает копию без ключей и запоминает дату. Вызывать только из нажатия пользователя. */
export async function runBackup(): Promise<void> {
  const snap = await exportAll(false);
  downloadJson(`noxe-backup-${new Date().toISOString().slice(0, 10)}.json`, snap);
  await useSettings.getState().save({ lastBackupAt: Date.now() });
}
