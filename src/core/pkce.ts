/** PKCE для входа через OpenRouter (RFC 7636): проверочная строка, её SHA-256 и адрес авторизации. */
export const AUTH_URL = 'https://openrouter.ai/auth';

export function base64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function randomVerifier(): string {
  const b = new Uint8Array(48);
  crypto.getRandomValues(b);
  return base64url(b); // 64 символа
}

export async function challengeFor(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64url(new Uint8Array(digest));
}

export function buildAuthUrl(callbackUrl: string, challenge: string): string {
  return `${AUTH_URL}?callback_url=${encodeURIComponent(callbackUrl)}&code_challenge=${encodeURIComponent(challenge)}&code_challenge_method=S256`;
}
