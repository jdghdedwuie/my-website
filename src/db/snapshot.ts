/** Чистая логика экспорта/импорта (без обращения к БД): сборка, проверка и миграция снимка. */
export const TABLES = [
  'chats',
  'messages',
  'variants',
  'characters',
  'worldInfo',
  'presets',
  'settings',
  'personas',
  'memory',
  'loreDocs',
] as const;
export type TableName = (typeof TABLES)[number];

export interface Snapshot {
  app: 'rp-client';
  schemaVersion: number;
  exportedAt: string;
  tables: Record<TableName, unknown[]>;
}

export const SECRET_KEYS = ['apiKey', 'tavilyKey'] as const;

/**
 * Защита от «отравленной» резервной копии. Если взять адрес API из чужого файла, а ключ оставить свой, ключ уйдёт на сервер злоумышленника.
 * Поэтому:
 *  — адрес сервера NOXE и режим шлюза никогда не берутся из файла;
 *  — baseUrl берётся из файла, только если файл принёс СВОЙ ключ (тогда наш ключ не затрагивается);
 *  — пустые секреты в файле не затирают ключи этого устройства.
 */
export function guardImportedSettings(
  imported: Record<string, unknown>,
  current: Record<string, unknown> | undefined,
  defaults: Record<string, unknown>,
): Record<string, unknown> {
  const out = { ...imported };
  for (const k of SECRET_KEYS) if (!out[k] && current?.[k]) out[k] = current[k];
  const fileBringsKey = typeof imported.apiKey === 'string' && imported.apiKey !== '';
  if (!fileBringsKey) out.baseUrl = current?.baseUrl ?? defaults.baseUrl;
  for (const k of ['backendUrl', 'gatewayMode', 'gatewayKeyId']) out[k] = current?.[k] ?? defaults[k];
  return out;
}

/**
 * Миграции снимков между версиями схемы: ключ N — преобразование снимка версии N-1 в версию N.
 * Сейчас схема v1; при появлении v2 здесь добавляется функция вместе с `this.version(2)` в schema.ts.
 */
export const SNAPSHOT_MIGRATIONS: Record<number, (s: Snapshot) => Snapshot> = {};

export function makeSnapshot(
  tables: Record<TableName, unknown[]>,
  schemaVersion: number,
  opts: { includeSecrets: boolean },
): Snapshot {
  const settings = (tables.settings as { key: string; value: unknown }[])
    .filter((r) => !r.key.startsWith('draft:'))
    .map((r) => {
      if (r.key !== 'app' || opts.includeSecrets || !r.value || typeof r.value !== 'object') return r;
      const v: Record<string, unknown> = { ...(r.value as Record<string, unknown>) };
      for (const k of SECRET_KEYS) if (k in v) v[k] = '';
      return { ...r, value: v };
    });
  return {
    app: 'rp-client',
    schemaVersion,
    exportedAt: new Date().toISOString(),
    tables: { ...tables, settings },
  };
}

export function parseSnapshot(raw: unknown, currentVersion: number): Snapshot {
  if (!raw || typeof raw !== 'object') throw new Error('Файл не похож на резервную копию');
  const o = raw as Partial<Snapshot>;
  if (o.app !== 'rp-client') throw new Error('Это не резервная копия NOXE');
  if (typeof o.schemaVersion !== 'number') throw new Error('В копии не указана версия схемы');
  if (o.schemaVersion > currentVersion)
    throw new Error('Копия создана более новой версией приложения — обновите приложение и повторите импорт');
  const src = (o.tables ?? {}) as Partial<Record<TableName, unknown>>;
  const tables = Object.fromEntries(
    TABLES.map((t) => {
      const rows = src[t];
      if (rows !== undefined && !Array.isArray(rows)) throw new Error(`Таблица «${t}» повреждена`);
      return [t, rows ?? []];
    }),
  ) as Record<TableName, unknown[]>;
  let snap: Snapshot = { app: 'rp-client', schemaVersion: o.schemaVersion, exportedAt: o.exportedAt ?? '', tables };
  for (let v = snap.schemaVersion + 1; v <= currentVersion; v++) {
    const migrate = SNAPSHOT_MIGRATIONS[v];
    if (migrate) snap = migrate(snap);
    snap.schemaVersion = v;
  }
  return snap;
}
