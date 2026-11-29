import { buildAuthUrl, challengeFor, randomVerifier } from '@/core/pkce';
import { useSettings } from '@/features/settings/useSettings';

const KEYS_URL = 'https://openrouter.ai/api/v1/auth/keys';
const STORE = 'noxe-pkce-verifier';

/** Куда OpenRouter вернёт пользователя: адрес этой же страницы без параметров. */
const callbackUrl = () => location.origin + location.pathname;

/** Отправляет на страницу входа/регистрации OpenRouter. Вернувшись, приложение само получит ключ. */
export async function startOpenRouterLogin(): Promise<void> {
  const verifier = randomVerifier();
  localStorage.setItem(STORE, verifier);
  location.href = buildAuthUrl(callbackUrl(), await challengeFor(verifier));
}

export type LoginResult = { status: 'none' } | { status: 'ok' } | { status: 'error'; error: string };

/** Если страница открыта после входа (в адресе ?code=…), меняет код на ключ и сохраняет его. */
export async function finishOpenRouterLogin(): Promise<LoginResult> {
  const code = new URLSearchParams(location.search).get('code');
  if (!code) return { status: 'none' };
  history.replaceState(null, '', location.pathname + location.hash); // убираем код из адреса
  const verifier = localStorage.getItem(STORE);
  if (!verifier)
    return {
      status: 'error',
      error: 'Вход не завершён: страница открылась в другом браузере или окне. Попробуйте ещё раз или вставьте ключ вручную.',
    };
  try {
    const res = await fetch(KEYS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: 'S256' }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = (await res.json()) as { key?: string };
    if (!json.key) throw new Error('в ответе нет ключа');
    localStorage.removeItem(STORE);
    await useSettings.getState().save({ apiKey: json.key, baseUrl: 'https://openrouter.ai/api/v1' });
    return { status: 'ok' };
  } catch (e) {
    return {
      status: 'error',
      error: `Не удалось завершить вход: ${e instanceof Error ? e.message : String(e)}. Можно вставить ключ вручную.`,
    };
  }
}
