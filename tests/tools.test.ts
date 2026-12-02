import { describe, expect, it } from 'vitest';
import { calculate, executeTool, rollDice, toolSpecs } from '@/core/tools';

describe('calculate', () => {
  it('приоритеты и скобки', () => {
    expect(calculate('2+3*4')).toBe(14);
    expect(calculate('(2+3)*4')).toBe(20);
    expect(calculate('10/4')).toBe(2.5);
    expect(calculate('7%4')).toBe(3);
  });
  it('степень правоассоциативна, унарный минус ниже степени', () => {
    expect(calculate('2^3^2')).toBe(512);
    expect(calculate('-2^2')).toBe(-4);
    expect(calculate('2^-1')).toBe(0.5);
  });
  it('ошибки', () => {
    expect(() => calculate('1/0')).toThrow('Деление на ноль');
    expect(() => calculate('2+')).toThrow();
    expect(() => calculate('process.exit()')).toThrow();
    expect(() => calculate('(1+2')).toThrow('скобки');
  });
});

describe('rollDice', () => {
  it('считает сумму и модификатор', () => {
    const r = rollDice('3d6+2', () => 0.5); // 0.5*6 → 3+1 = 4 на каждой
    expect(r.rolls).toEqual([4, 4, 4]);
    expect(r.total).toBe(14);
  });
  it('d20 по умолчанию одна кость; границы', () => {
    expect(rollDice('d20', () => 0).rolls).toEqual([1]);
    expect(rollDice('d20', () => 0.999999).rolls).toEqual([20]);
    expect(() => rollDice('0d6')).toThrow();
    expect(() => rollDice('abc')).toThrow();
  });
});

describe('executeTool', () => {
  const ctx = (enabled: string[]) => ({
    signal: new AbortController().signal,
    lang: 'ru',
    searchProvider: 'wikipedia' as const,
    tavilyKey: '',
    enabled,
  });
  it('выполняет включённый инструмент', async () => {
    const r = await executeTool('calculator', '{"expression":"6*7"}', ctx(['calculator']));
    expect(r).toEqual({ text: '42', error: false });
  });
  it('не выполняет выключенный или несуществующий', async () => {
    expect((await executeTool('calculator', '{}', ctx([]))).error).toBe(true);
    expect((await executeTool('rm_rf', '{}', ctx(['rm_rf']))).error).toBe(true);
  });
  it('плохой JSON и ошибки инструмента возвращаются как текст, а не исключение', async () => {
    expect((await executeTool('calculator', '{oops', ctx(['calculator']))).error).toBe(true);
    expect((await executeTool('calculator', '{"expression":"1/0"}', ctx(['calculator']))).text).toContain('Деление');
  });
  it('toolSpecs отдаёт только включённые', () => {
    expect(toolSpecs(['roll_dice']).map((t) => t.function.name)).toEqual(['roll_dice']);
  });
});
