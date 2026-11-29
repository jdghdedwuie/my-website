import { create } from 'zustand';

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

/** Высота видимой области (учитывает экранную клавиатуру iOS) → CSS-переменная --app-h. */
export function trackViewport() {
  const vv = window.visualViewport;
  const apply = () => {
    document.documentElement.style.setProperty('--app-h', `${vv ? vv.height : window.innerHeight}px`);
    if (window.scrollY !== 0) window.scrollTo(0, 0); // iOS любит «подпрыгивать» страницу при фокусе на поле
  };
  apply();
  vv?.addEventListener('resize', apply);
  vv?.addEventListener('scroll', apply);
  window.addEventListener('resize', apply);
  window.addEventListener('orientationchange', apply);
}
