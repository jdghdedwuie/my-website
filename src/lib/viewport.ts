export interface ViewportInput {
  innerHeight: number;
  vvHeight: number;
  vvOffsetTop: number;
  vvScale: number;
}

export interface ViewportMetrics {
  /** высота видимой области */
  height: number;
  /** смещение видимой области от верха layout viewport */
  top: number;
  /** сколько пикселей снизу (от layout viewport) перекрыто клавиатурой */
  bottom: number;
  keyboard: boolean;
}

/** Считает «живую» область экрана с учётом клавиатуры iOS. Чистая функция — легко тестировать. */
export function computeViewport(v: ViewportInput): ViewportMetrics {
  const height = Math.round(v.vvHeight);
  const top = Math.max(0, Math.round(v.vvOffsetTop));
  const bottom = Math.max(0, Math.round(v.innerHeight - v.vvHeight - v.vvOffsetTop));
  // при pinch-zoom visualViewport тоже уменьшается — это не клавиатура
  const keyboard = v.vvScale <= 1.01 && v.innerHeight - v.vvHeight > 120;
  return { height, top, bottom, keyboard };
}
