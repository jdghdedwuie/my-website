import { describe, expect, it } from 'vitest';
import { filterModels, summarizeUsage } from '@/core/usage';

describe('usage', () => {
  const now = Date.now();
  it('суммирует токены по моделям и игнорирует старое и без usage', () => {
    const s = summarizeUsage(
      [
        { model: 'a', createdAt: now, usage: { promptTokens: 100, completionTokens: 20 } },
        { model: 'a', createdAt: now, usage: { promptTokens: 50, completionTokens: 10 } },
        { model: 'b', createdAt: now, usage: { promptTokens: 5, completionTokens: 5 } },
        { model: 'b', createdAt: now - 99 * 86400_000, usage: { promptTokens: 999, completionTokens: 999 } },
        { model: 'c', createdAt: now },
      ],
      now - 30 * 86400_000,
    );
    expect(s.replies).toBe(3);
    expect(s.promptTokens).toBe(155);
    expect(s.completionTokens).toBe(35);
    expect(s.byModel[0]).toMatchObject({ model: 'a', replies: 2 });
  });
  it('фильтрует каталог без учёта регистра', () => {
    const m = [{ id: 'GLM-4.6' }, { id: 'gpt-4o' }];
    expect(filterModels(m, 'glm')).toHaveLength(1);
    expect(filterModels(m, '  ')).toHaveLength(2);
  });
});
