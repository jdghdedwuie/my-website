import { describe, expect, it } from 'vitest';
import { nextShown, safeSlice } from '@/lib/smooth';
import { computeViewport } from '@/lib/viewport';

describe('nextShown', () => {
  it('идёт вперёд минимум на символ и не выходит за длину', () => {
    expect(nextShown(0, 100, 16)).toBeGreaterThan(0);
    expect(nextShown(99, 100, 16)).toBe(100);
    expect(nextShown(100, 100, 16)).toBe(100);
    expect(nextShown(120, 100, 16)).toBe(100);
  });
  it('большой хвост догоняется быстрее маленького', () => {
    expect(nextShown(0, 2000, 16)).toBeGreaterThan(nextShown(0, 20, 16));
  });
  it('после долгой паузы (вкладка спала) шаг ограничен dt=100 мс, но текст всё равно доходит', () => {
    let n = 0;
    for (let i = 0; i < 200 && n < 5000; i++) n = nextShown(n, 5000, 16);
    expect(n).toBe(5000);
  });
});

describe('safeSlice', () => {
  it('не режет эмодзи пополам', () => {
    expect(safeSlice('a😀b', 2)).toBe('a😀');
    expect(safeSlice('abc', 2)).toBe('ab');
    expect(safeSlice('abc', 0)).toBe('');
    expect(safeSlice('abc', 9)).toBe('abc');
  });
});

describe('computeViewport', () => {
  it('клавиатура: видимая область ниже и уже', () => {
    const m = computeViewport({ innerHeight: 800, vvHeight: 480, vvOffsetTop: 0, vvScale: 1 });
    expect(m).toEqual({ height: 480, top: 0, bottom: 320, keyboard: true });
  });
  it('iOS сдвинул окно вниз: top и bottom согласованы', () => {
    const m = computeViewport({ innerHeight: 800, vvHeight: 480, vvOffsetTop: 120, vvScale: 1 });
    expect(m.top).toBe(120);
    expect(m.bottom).toBe(200);
  });
  it('без клавиатуры всё по нулям', () => {
    expect(computeViewport({ innerHeight: 800, vvHeight: 800, vvOffsetTop: 0, vvScale: 1 })).toEqual({
      height: 800,
      top: 0,
      bottom: 0,
      keyboard: false,
    });
  });
  it('зум не считается клавиатурой', () => {
    expect(computeViewport({ innerHeight: 800, vvHeight: 400, vvOffsetTop: 0, vvScale: 2 }).keyboard).toBe(false);
  });
});
