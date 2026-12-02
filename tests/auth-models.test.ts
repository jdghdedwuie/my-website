import { describe, expect, it } from 'vitest';
import { buildAuthUrl, challengeFor, randomVerifier } from '@/core/pkce';
import { parseModelList } from '@/providers/openai-compat/models';

describe('PKCE', () => {
  it('считает code_challenge по тестовому вектору RFC 7636', async () => {
    expect(await challengeFor('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });
  it('verifier: 64 символа base64url, каждый раз новый', () => {
    const a = randomVerifier();
    expect(/^[A-Za-z0-9_-]{64}$/.test(a)).toBe(true);
    expect(a === randomVerifier()).toBe(false);
  });
  it('собирает адрес авторизации с кодированием параметров', () => {
    const u = buildAuthUrl('https://me.github.io/my-website/', 'abc-_');
    expect(u).toBe('https://openrouter.ai/auth?callback_url=https%3A%2F%2Fme.github.io%2Fmy-website%2F&code_challenge=abc-_&code_challenge_method=S256');
  });
});

describe('parseModelList', () => {
  it('читает список OpenRouter: бесплатные, контекст, возможности', () => {
    const list = parseModelList({
      data: [
        { id: 'meta/llama-3:free', name: 'Llama 3', context_length: 131072, pricing: { prompt: '0', completion: '0' }, architecture: { input_modalities: ['text'] }, supported_parameters: ['tools', 'temperature'] },
        { id: 'vendor/vision-pro', pricing: { prompt: '0.000003', completion: '0.000015' }, architecture: { input_modalities: ['text', 'image'] }, supported_parameters: ['response_format'] },
        { id: 'plain/model' },
        { name: 'без id' },
      ],
    });
    expect(list.length).toBe(3);
    const free = list.find((m) => m.id === 'meta/llama-3:free')!;
    expect(free.free).toBe(true);
    expect(free.contextLength).toBe(131072);
    expect(free.caps).toEqual({ supportsTools: true, supportsJSON: false, supportsVision: false });
    const vis = list.find((m) => m.id === 'vendor/vision-pro')!;
    expect(vis.free).toBe(false);
    expect(vis.caps).toEqual({ supportsTools: false, supportsJSON: true, supportsVision: true });
    expect(list.find((m) => m.id === 'plain/model')!.caps).toBe(undefined);
  });
  it('мусор вместо списка → пустой массив', () => {
    expect(parseModelList(null)).toEqual([]);
    expect(parseModelList({ data: 'x' })).toEqual([]);
  });
});
