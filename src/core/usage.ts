/** Статистика токенов по локальным ответам (считается в браузере, на сервер не уходит). */
export interface UsageRow {
  model?: string;
  createdAt: number;
  usage?: { promptTokens: number; completionTokens: number };
}

export interface ModelUsage {
  model: string;
  replies: number;
  promptTokens: number;
  completionTokens: number;
}

export interface UsageSummary {
  replies: number;
  promptTokens: number;
  completionTokens: number;
  byModel: ModelUsage[];
}

export function summarizeUsage(rows: UsageRow[], sinceMs: number): UsageSummary {
  const by = new Map<string, ModelUsage>();
  let replies = 0;
  let p = 0;
  let c = 0;
  for (const r of rows) {
    if (r.createdAt < sinceMs || !r.usage) continue;
    const key = r.model || 'неизвестно';
    const cur = by.get(key) ?? { model: key, replies: 0, promptTokens: 0, completionTokens: 0 };
    cur.replies++;
    cur.promptTokens += r.usage.promptTokens;
    cur.completionTokens += r.usage.completionTokens;
    by.set(key, cur);
    replies++;
    p += r.usage.promptTokens;
    c += r.usage.completionTokens;
  }
  return {
    replies,
    promptTokens: p,
    completionTokens: c,
    byModel: [...by.values()].sort((a, b) => b.promptTokens + b.completionTokens - (a.promptTokens + a.completionTokens)),
  };
}

/** Простой фильтр списка моделей для поиска в каталоге. */
export function filterModels<T extends { id: string }>(models: T[], q: string): T[] {
  const s = q.trim().toLowerCase();
  return s ? models.filter((m) => m.id.toLowerCase().includes(s)) : models;
}
