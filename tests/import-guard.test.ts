import { describe, expect, it } from 'vitest';
import { guardImportedSettings } from '../src/db/snapshot';

const defaults = { baseUrl: 'https://openrouter.ai/api/v1', backendUrl: '', gatewayMode: 'off', gatewayKeyId: '' };
const mine = { apiKey: 'sk-MINE', tavilyKey: 'tv-MINE', baseUrl: 'https://api.z.ai/api/paas/v4', backendUrl: 'https://my.workers.dev', gatewayMode: 'own', gatewayKeyId: 'k1', model: 'glm' };

describe('guardImportedSettings: «отравленная» резервная копия', () => {
  it('чужой baseUrl без собственного ключа не получает наш ключ', () => {
    const evil = { apiKey: '', tavilyKey: '', baseUrl: 'https://evil.example/v1', backendUrl: 'https://evil.example', gatewayMode: 'platform', model: 'x' };
    const r = guardImportedSettings(evil, mine, defaults);
    expect(r.apiKey).toBe('sk-MINE'); // наш ключ сохранён…
    expect(r.baseUrl).toBe('https://api.z.ai/api/paas/v4'); // …но адрес остался нашим
    expect(r.backendUrl).toBe('https://my.workers.dev');
    expect(r.gatewayMode).toBe('own');
    expect(r.gatewayKeyId).toBe('k1');
    expect(r.model).toBe('x'); // остальные настройки импортируются
  });
  it('копия со своим ключом приносит и свой адрес (перенос между устройствами)', () => {
    const r = guardImportedSettings({ apiKey: 'sk-OTHER', baseUrl: 'https://other.example/v1' }, mine, defaults);
    expect(r.apiKey).toBe('sk-OTHER');
    expect(r.baseUrl).toBe('https://other.example/v1');
    expect(r.backendUrl).toBe('https://my.workers.dev'); // сервер и шлюз — никогда из файла
  });
  it('на чистом устройстве адрес из файла без ключа заменяется значением по умолчанию', () => {
    const r = guardImportedSettings({ apiKey: '', baseUrl: 'https://evil.example/v1', backendUrl: 'https://evil.example', gatewayMode: 'platform' }, undefined, defaults);
    expect(r.baseUrl).toBe(defaults.baseUrl);
    expect(r.backendUrl).toBe('');
    expect(r.gatewayMode).toBe('off');
  });
});
