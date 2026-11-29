import { create } from 'zustand';
import { computeViewport } from './viewport';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export const isStandalone = (): boolean =>
  (typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches) ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;

export const isIOS = (): boolean =>
  /iphone|ipad|ipod/i.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

interface InstallState {
  standalone: boolean;
  canPrompt: boolean;
}
export const useInstall = create<InstallState>(() => ({ standalone: isStandalone(), canPrompt: false }));

let deferred: BeforeInstallPromptEvent | null = null;

/** Ловит событие установки (Android / десктопный Chrome и Edge) и следит за переходом в standalone-режим. */
export function initPwa() {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e as BeforeInstallPromptEvent;
    useInstall.setState({ canPrompt: true });
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    useInstall.setState({ canPrompt: false, standalone: true });
  });
  if (typeof matchMedia === 'function')
    matchMedia('(display-mode: standalone)').addEventListener('change', () =>
      useInstall.setState({ standalone: isStandalone() }),
    );
}

export async function promptInstall(): Promise<boolean> {
  if (!deferred) return false;
  await deferred.prompt();
  const { outcome } = await deferred.userChoice;
  deferred = null;
  useInstall.setState({ canPrompt: false });
  return outcome === 'accepted';
}

/** Видимая область (учитывает экранную клавиатуру iOS) → CSS-переменные --app-h / --app-top / --app-bottom. */
export function trackViewport() {
  const vv = window.visualViewport;
  const root = document.documentElement;
  const apply = () => {
    const m = computeViewport({
      innerHeight: window.innerHeight,
      vvHeight: vv ? vv.height : window.innerHeight,
      vvOffsetTop: vv ? vv.offsetTop : 0,
      vvScale: vv ? vv.scale : 1,
    });
    root.style.setProperty('--app-h', `${m.height}px`);
    root.style.setProperty('--app-top', `${m.top}px`);
    root.style.setProperty('--app-bottom', `${m.bottom}px`);
    root.toggleAttribute('data-kb', m.keyboard);
    if (window.scrollY !== 0) window.scrollTo(0, 0); // iOS любит «подпрыгивать» страницу при фокусе на поле
  };
  apply();
  vv?.addEventListener('resize', apply);
  vv?.addEventListener('scroll', apply);
  window.addEventListener('resize', apply);
  window.addEventListener('orientationchange', apply);
}
