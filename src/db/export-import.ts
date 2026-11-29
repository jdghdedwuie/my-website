import { db } from './schema';
import { makeSnapshot, parseSnapshot, SECRET_KEYS, TABLES, type Snapshot, type TableName } from './snapshot';

export async function exportAll(includeSecrets: boolean): Promise<Snapshot> {
  const tables = {} as Record<TableName, unknown[]>;
  for (const t of TABLES) tables[t] = await db.table(t).toArray();
  return makeSnapshot(tables, db.verno, { includeSecrets });
}

export async function importAll(raw: unknown, mode: 'replace' | 'merge'): Promise<void> {
  const snap = parseSnapshot(raw, db.verno);
  const current = (await db.settings.get('app'))?.value as Record<string, unknown> | undefined;

  // Пустые секреты из копии не должны затирать ключи, уже сохранённые на этом устройстве.
  const rows = snap.tables.settings as { key: string; value: unknown }[];
  for (const r of rows) {
    if (r.key !== 'app' || !r.value || typeof r.value !== 'object') continue;
    const v = r.value as Record<string, unknown>;
    for (const k of SECRET_KEYS) if (!v[k] && current?.[k]) v[k] = current[k];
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
