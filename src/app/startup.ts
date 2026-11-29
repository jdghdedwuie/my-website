import { db } from '@/db/schema';
import { useSettings } from '@/features/settings/useSettings';
import { useToast } from '@/features/nav/useToast';
import { DEFAULT_PRESETS } from '@/features/presets/defaults';
import { backupDue } from '@/core/backup-due';
import { hasChats, runBackup } from '@/lib/backup';

/** Один раз добавляет готовые пресеты. Новому пользователю включает основной; у существующего ничего не меняет. */
export async function seedPresets() {
  const { settings, save } = useSettings.getState();
  if (settings.presetsSeeded) return;
  await db.presets.bulkPut(DEFAULT_PRESETS);
  await save({ presetsSeeded: true, ...(settings.onboarded ? {} : { activePresetId: DEFAULT_PRESETS[0]!.id }) });
  if (settings.onboarded) useToast.getState().show('Добавлены готовые пресеты: меню → Пресеты', undefined, undefined, 6000);
}

/** Раз в неделю при открытии предлагает скачать резервную копию (сам файл скачивается по нажатию — так требует браузер). */
export async function checkBackupReminder() {
  const { settings, save } = useSettings.getState();
  if (settings.backupAnchorAt === 0) {
    await save({ backupAnchorAt: Date.now() });
    return;
  }
  const due = backupDue({
    enabled: settings.backupReminder,
    lastBackupAt: settings.lastBackupAt,
    anchorAt: settings.backupAnchorAt,
    hasData: await hasChats(),
    now: Date.now(),
  });
  if (due) useToast.getState().show('Прошла неделя — сохранить резервную копию чатов?', () => runBackup(), 'Скачать', 20000);
}
