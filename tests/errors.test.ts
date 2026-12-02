import { describe, expect, it } from 'vitest';
import { classifyError, sessionExpired } from '@/providers/openai-compat/errors';

describe('classifyError', () => {
  const kind = (s: number | undefined, d = '') => classifyError(s, d).kind;
  it('401/403/404', () => {
    expect(kind(401)).toBe('auth');
    expect(kind(403)).toBe('forbidden');
    expect(kind(404, 'model not found')).toBe('not_found');
  });
  it('нехватка средств отличается от лимита запросов', () => {
    expect(kind(402)).toBe('billing');
    expect(kind(429, 'insufficient balance')).toBe('billing');
    expect(kind(200, '余额不足 1113')).toBe('billing');
    expect(kind(429, 'rate limit')).toBe('rate_limit');
    expect(classifyError(429, 'rate limit', 5000).retryAfterMs).toBe(5000);
    expect(classifyError(429, 'rate limit').retryable).toBe(true);
    expect(classifyError(402, '').retryable).toBe(false);
  });
  it('переполнение контекста', () => {
    expect(kind(400, 'maximum context length is 8192 tokens')).toBe('context');
    expect(kind(413)).toBe('context');
  });
  it('недоступность провайдера и ошибки сервера ретраятся', () => {
    expect(kind(503)).toBe('unavailable');
    expect(classifyError(503, '').retryable).toBe(true);
    expect(classifyError(500, '').retryable).toBe(true);
  });
});

describe('просроченная сессия сервера NOXE', () => {
  it('отличается от неверного ключа провайдера', () => {
    expect(sessionExpired(classifyError(401, 'Сессия недействительна'))).toBe(true);
    expect(sessionExpired(classifyError(401, 'Требуется вход'))).toBe(true);
    expect(sessionExpired(classifyError(401, 'Incorrect API key provided'))).toBe(false);
    expect(sessionExpired(classifyError(429, 'Сессия недействительна'))).toBe(false);
    expect(sessionExpired(undefined)).toBe(false);
  });
});
