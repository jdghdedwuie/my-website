/** Не даёт экрану погаснуть, пока идёт генерация (iOS усыпляет страницу вместе с экраном и рвёт соединение). */
let sentinel: WakeLockSentinel | null = null;
let wanted = false;

async function request() {
  try {
    if (!wanted || sentinel || typeof navigator === 'undefined' || !('wakeLock' in navigator)) return;
    const s = await navigator.wakeLock.request('screen');
    if (!wanted) {
      void s.release().catch(() => undefined);
      return;
    }
    sentinel = s;
    s.addEventListener('release', () => {
      if (sentinel === s) sentinel = null;
    });
  } catch {
    /* не поддерживается или отклонено — не критично */
  }
}

if (typeof document !== 'undefined')
  document.addEventListener('visibilitychange', () => {
    if (wanted && document.visibilityState === 'visible') void request(); // замок сбрасывается при сворачивании
  });

export function holdAwake() {
  wanted = true;
  void request();
}

export function releaseAwake() {
  wanted = false;
  const s = sentinel;
  sentinel = null;
  void s?.release().catch(() => undefined);
}
