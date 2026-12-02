import { DEFAULT_SETTINGS } from '@/features/settings/useSettings';
import { db } from './schema';
import { guardImportedSettings, makeSnapshot, parseSnapshot, TABLES, type Snapshot, type TableName } from './snapshot';

export async function exportAll(includeSecrets: boolean): Promise<Snapshot> {
  const tables = {} as Record<TableName, unknown[]>;
  for (const t of TABLES) tables[t] = await db.table(t).toArray();
  return makeSnapshot(tables, db.verno, { includeSecrets });
}

export async function importAll(raw: unknown, mode: 'replace' | 'merge'): Promise<void> {
  const snap = parseSnapshot(raw, db.verno);
  const current = (await db.settings.get('app'))?.value as Record<string, unknown> | undefined;

  // Секреты и адреса подключения из файла не должны уводить ключи этого устройства (см. guardImportedSettings).
  const rows = snap.tables.settings as { key: string; value: unknown }[];
  for (const r of rows) {
    if (r.key !== 'app' || !r.value || typeof r.value !== 'object') continue;
    r.value = guardImportedSettings(r.value as Record<string, unknown>, current, DEFAULT_SETTINGS as unknown as Record<string, unknown>);
  }

  if (mode === 'replace' && current && !rows.some((r) => r.key === 'app')) rows.push({ key: 'app', value: current });

  await db.transaction('rw', db.tables, async () => {
    for (const t of TABLES) {
      const table = db.table(t);
      if (mode === 'replace') await table.clear();
      await table.bulkPut(snap.tables[t]);
    }
  });
}
