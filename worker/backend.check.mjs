// Запуск: node --test worker/   (нужен Node 22+; D1 имитируется через node:sqlite с той же схемой schema.sql)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import worker, { checkBaseUrl, effectivePlan } from './index.js';

function makeEnv(extra = {}) {
  const sql = new DatabaseSync(':memory:');
  sql.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  const DB = {
    prepare: (q) => ({
      bind: (...a) => ({
        first: async () => sql.prepare(q).get(...a) ?? null,
        all: async () => ({ results: sql.prepare(q).all(...a) }),
        run: async () => { sql.prepare(q).run(...a); return {}; },
      }),
    }),
  };
  return { DB, sql, KEY_SECRET: Buffer.alloc(32, 7).toString('base64'), PEPPER: 'p', DEV_RETURN_TOKENS: '1', OWNER_EMAIL: 'owner@x.io', ...extra };
}
let ipN = 0;
const call = (env, method, path, body, token, ip) =>
  worker.fetch(new Request('https://w.test' + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip ?? `1.1.1.${++ipN}`, ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }), env);

async function signup(env, email, pw = 'correct-horse-battery') {
  const r = await (await call(env, 'POST', '/api/register', { email, password: pw })).json();
  assert.ok(r.devToken);
  await call(env, 'POST', '/api/verify', { token: r.devToken });
  const l = await (await call(env, 'POST', '/api/login', { email, password: pw })).json();
  return l.token;
}

test('регистрация → подтверждение → вход; без подтверждения вход закрыт', async () => {
  const env = makeEnv();
  const r = await (await call(env, 'POST', '/api/register', { email: 'a@x.io', password: 'correct-horse-battery' })).json();
  const early = await call(env, 'POST', '/api/login', { email: 'a@x.io', password: 'correct-horse-battery' });
  assert.equal(early.status, 403);
  await call(env, 'POST', '/api/verify', { token: r.devToken });
  const again = await call(env, 'POST', '/api/verify', { token: r.devToken });
  assert.equal(again.status, 400, 'токен одноразовый');
  const l = await (await call(env, 'POST', '/api/login', { email: 'a@x.io', password: 'correct-horse-battery' })).json();
  const me = await (await call(env, 'GET', '/api/me', null, l.token)).json();
  assert.equal(me.user.plan, 'free');
  assert.equal(env.sql.prepare('SELECT COUNT(*) n FROM sessions WHERE token_hash=?').get(l.token).n, 0, 'токен не лежит в базе открытым');
});

test('пароль хранится хэшем, слабый пароль и занятый e-mail не раскрываются', async () => {
  const env = makeEnv();
  assert.equal((await call(env, 'POST', '/api/register', { email: 'b@x.io', password: 'short' })).status, 400);
  await call(env, 'POST', '/api/register', { email: 'b@x.io', password: 'correct-horse-battery' });
  const dup = await call(env, 'POST', '/api/register', { email: 'b@x.io', password: 'another-long-password' });
  assert.equal(dup.status, 202);
  assert.ok(!JSON.stringify(env.sql.prepare('SELECT * FROM users').all()).includes('correct-horse'));
});

test('брутфорс блокируется (429)', async () => {
  const env = makeEnv();
  await signup(env, 'c@x.io');
  let last;
  for (let i = 0; i < 10; i++) last = await call(env, 'POST', '/api/login', { email: 'c@x.io', password: 'wrong-password-1' });
  assert.equal(last.status, 429);
});

test('ключ шифруется, наружу только last4, чужой ключ не удалить и не использовать', async () => {
  const env = makeEnv();
  const t1 = await signup(env, 'u1@x.io');
  const t2 = await signup(env, 'u2@x.io');
  const SECRET = 'sk-test-SECRET-1234567890';
  const add = await (await call(env, 'POST', '/api/keys', { apiKey: SECRET, baseUrl: 'https://api.z.ai/api/paas/v4', label: 'Z' }, t1)).json();
  assert.equal(add.last4, '7890');
  const dump = JSON.stringify(env.sql.prepare('SELECT * FROM api_keys').all());
  assert.ok(!dump.includes(SECRET), 'в базе нет открытого ключа');
  const list = JSON.stringify(await (await call(env, 'GET', '/api/keys', null, t1)).json());
  assert.ok(!list.includes(SECRET));
  await call(env, 'DELETE', '/api/keys/' + add.id, null, t2);
  assert.equal(env.sql.prepare('SELECT COUNT(*) n FROM api_keys').get().n, 1, 'чужой ключ не удалился');
  const steal = await call(env, 'POST', '/api/chat', { keyId: add.id, model: 'm', messages: [{ role: 'user', content: 'hi' }] }, t2);
  assert.equal(steal.status, 404);
});

test('шлюз подставляет расшифрованный ключ и не отдаёт его в ошибках', async () => {
  const env = makeEnv();
  const t = await signup(env, 'g@x.io');
  const SECRET = 'sk-gateway-SECRET-0001';
  const k = await (await call(env, 'POST', '/api/keys', { apiKey: SECRET, baseUrl: 'https://provider.test/v1' }, t)).json();
  const realFetch = globalThis.fetch;
  let seen;
  globalThis.fetch = async (url, init) => { seen = { url, auth: init.headers.Authorization }; return new Response('data: {"choices":[]}\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } }); };
  const ok = await call(env, 'POST', '/api/chat', { keyId: k.id, model: 'glm', messages: [{ role: 'user', content: 'hi' }], evil: 1 }, t);
  assert.equal(ok.status, 200);
  assert.equal(seen.url, 'https://provider.test/v1/chat/completions');
  assert.equal(seen.auth, 'Bearer ' + SECRET);
  globalThis.fetch = async () => new Response(`bad key ${SECRET}`, { status: 401 });
  const err = await call(env, 'POST', '/api/chat', { keyId: k.id, model: 'glm', messages: [{ role: 'user', content: 'hi' }] }, t);
  assert.equal(err.status, 401);
  assert.ok(!(await err.text()).includes(SECRET));
  globalThis.fetch = realFetch;
});

test('SSRF: приватные и небезопасные адреса отклоняются', () => {
  for (const u of ['http://api.x.com', 'https://localhost/v1', 'https://127.0.0.1', 'https://10.0.0.5', 'https://192.168.1.1', 'https://169.254.169.254', 'https://[::1]', 'https://u:p@a.com', 'https://2130706433', 'https://svc.internal'])
    assert.throws(() => checkBaseUrl(u), undefined, u);
  assert.equal(checkBaseUrl('https://api.z.ai/api/paas/v4/'), 'https://api.z.ai/api/paas/v4');
});

test('Premium владельца назначает сервер, и только после подтверждения почты', async () => {
  const env = makeEnv();
  assert.equal(effectivePlan({ email: 'owner@x.io', email_verified: 0, plan: 'free' }, env), 'free');
  const t = await signup(env, 'owner@x.io');
  assert.equal((await (await call(env, 'GET', '/api/me', null, t)).json()).user.plan, 'premium');
  const t2 = await signup(env, 'other@x.io');
  assert.equal((await (await call(env, 'GET', '/api/me', null, t2)).json()).user.plan, 'free');
});

test('сессии: logout-all, сброс пароля закрывает сессии, удаление аккаунта чистит данные', async () => {
  const env = makeEnv();
  const t = await signup(env, 's@x.io');
  await call(env, 'POST', '/api/keys', { apiKey: 'sk-1234567890', baseUrl: 'https://a.test/v1' }, t);
  await call(env, 'POST', '/api/logout-all', null, t);
  assert.equal((await call(env, 'GET', '/api/me', null, t)).status, 401);
  const t2 = (await (await call(env, 'POST', '/api/login', { email: 's@x.io', password: 'correct-horse-battery' })).json()).token;
  const f = await (await call(env, 'POST', '/api/password/forgot', { email: 's@x.io' })).json();
  await call(env, 'POST', '/api/password/reset', { token: f.devToken, password: 'brand-new-password-1' });
  assert.equal((await call(env, 'GET', '/api/me', null, t2)).status, 401);
  const t3 = (await (await call(env, 'POST', '/api/login', { email: 's@x.io', password: 'brand-new-password-1' })).json()).token;
  assert.equal((await call(env, 'DELETE', '/api/account', { password: 'wrong' }, t3)).status, 403);
  assert.equal((await call(env, 'DELETE', '/api/account', { password: 'brand-new-password-1' }, t3)).status, 200);
  for (const tb of ['users', 'sessions', 'api_keys']) assert.equal(env.sql.prepare(`SELECT COUNT(*) n FROM ${tb}`).get().n, 0, tb);
});

test('журнал не содержит паролей и ключей; CORS закрыт для чужих сайтов', async () => {
  const env = makeEnv({ ALLOWED_ORIGIN: 'https://me.github.io' });
  const bad = await worker.fetch(new Request('https://w.test/api/me', { headers: { Origin: 'https://evil.com' } }), env);
  assert.equal(bad.status, 403);
  const env2 = makeEnv();
  const t = await signup(env2, 'l@x.io');
  await call(env2, 'POST', '/api/keys', { apiKey: 'sk-LOGSECRET-9999', baseUrl: 'https://a.test/v1' }, t);
  const log = JSON.stringify(env2.sql.prepare('SELECT * FROM audit_log').all());
  assert.ok(!log.includes('LOGSECRET') && !log.includes('correct-horse'));
});

// ───────────── админ-панель ─────────────
const PW = 'correct-horse-battery';
const acall = (env, method, path, body, token, adminToken) =>
  worker.fetch(new Request('https://w.test' + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': `2.2.2.${++ipN % 250}`, ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(adminToken ? { 'X-Admin-Token': adminToken } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }), env);
async function adminLogin(env, token) {
  const r = await acall(env, 'POST', '/api/admin/login', { password: PW }, token);
  assert.equal(r.status, 200);
  return (await r.json()).adminToken;
}
const userId = (env, email) => env.sql.prepare('SELECT id FROM users WHERE email=?').get(email).id;

test('админка: нужны роль, повторный вход и админ-токен', async () => {
  const env = makeEnv();
  const user = await signup(env, 'plain@x.io');
  const owner = await signup(env, 'owner@x.io');
  assert.equal((await acall(env, 'GET', '/api/admin/overview', null, user)).status, 403, 'обычный пользователь');
  assert.equal((await acall(env, 'POST', '/api/admin/login', { password: PW }, user)).status, 403);
  assert.equal((await acall(env, 'GET', '/api/admin/overview', null, owner)).status, 401, 'владелец без админ-токена');
  const bad = await acall(env, 'POST', '/api/admin/login', { password: 'wrong-password-1' }, owner);
  assert.equal(bad.status, 401);
  const at = await adminLogin(env, owner);
  assert.equal((await acall(env, 'GET', '/api/admin/overview', null, owner, at)).status, 200);
  assert.equal((await acall(env, 'GET', '/api/admin/overview', null, owner, 'x'.repeat(40))).status, 401);
  assert.equal((await acall(env, 'GET', '/api/me', null, owner)).status, 200);
  assert.equal((await (await acall(env, 'GET', '/api/me', null, owner)).json()).user.role, 'owner');
  // токен привязан к пользователю и закрывается
  env.sql.prepare("UPDATE users SET role='admin' WHERE email='plain@x.io'").run();
  assert.equal((await acall(env, 'GET', '/api/admin/overview', null, user, at)).status, 401, 'чужой админ-токен не подходит');
  await acall(env, 'POST', '/api/admin/logout', null, owner, at);
  assert.equal((await acall(env, 'GET', '/api/admin/overview', null, owner, at)).status, 401);
  // истёкший токен
  const at2 = await adminLogin(env, owner);
  env.sql.prepare('UPDATE admin_sessions SET expires_at=1').run();
  assert.equal((await acall(env, 'GET', '/api/admin/overview', null, owner, at2)).status, 401);
});

test('админка: управление тарифами и блокировкой, защита владельца, журнал', async () => {
  const env = makeEnv();
  const owner = await signup(env, 'owner@x.io');
  const bob = await signup(env, 'bob@x.io');
  const adm = await signup(env, 'adm@x.io');
  const at = await adminLogin(env, owner);
  const bobId = userId(env, 'bob@x.io'), admId = userId(env, 'adm@x.io'), ownerId = userId(env, 'owner@x.io');

  const list = await (await acall(env, 'GET', '/api/admin/users?q=bo', null, owner, at)).json();
  assert.equal(list.users.length, 1);
  assert.equal((await (await acall(env, 'GET', '/api/admin/users?q=%25', null, owner, at)).json()).users.length, 0, 'LIKE-спецсимволы экранируются');

  assert.equal((await acall(env, 'POST', '/api/admin/users/' + bobId, { plan: 'premium', days: 30 }, owner, at)).status, 200);
  assert.equal((await (await acall(env, 'GET', '/api/me', null, bob)).json()).user.plan, 'premium');
  env.sql.prepare('UPDATE users SET plan_until=1 WHERE id=?').run(bobId); // срок вышел
  assert.equal((await (await acall(env, 'GET', '/api/me', null, bob)).json()).user.plan, 'free');
  assert.equal((await acall(env, 'POST', '/api/admin/users/' + bobId, { plan: 'gold' }, owner, at)).status, 400);
  assert.equal((await acall(env, 'POST', '/api/admin/users/' + bobId, { plan: 'premium', days: 0 }, owner, at)).status, 400);

  assert.equal((await acall(env, 'POST', '/api/admin/users/' + ownerId, { disabled: true }, owner, at)).status, 403, 'владельца нельзя отключить');
  assert.equal((await acall(env, 'POST', '/api/admin/users/' + ownerId, { plan: 'free' }, owner, at)).status, 403);
  assert.equal((await acall(env, 'POST', '/api/admin/users/' + ownerId, { role: 'user' }, owner, at)).status, 403);

  // роли назначает только владелец; обычный админ не может ни повысить, ни отключить владельца
  assert.equal((await acall(env, 'POST', '/api/admin/users/' + admId, { role: 'admin' }, owner, at)).status, 200);
  const at2 = await adminLogin(env, adm);
  assert.equal((await acall(env, 'POST', '/api/admin/users/' + bobId, { role: 'admin' }, adm, at2)).status, 403);
  assert.equal((await acall(env, 'POST', '/api/admin/users/' + ownerId, { disabled: true }, adm, at2)).status, 403);
  assert.equal((await acall(env, 'POST', '/api/admin/users/' + admId, { disabled: true }, adm, at2)).status, 403, 'нельзя отключить себя');

  // блокировка закрывает сессии
  assert.equal((await acall(env, 'POST', '/api/admin/users/' + bobId, { disabled: true }, owner, at)).status, 200);
  assert.equal((await acall(env, 'GET', '/api/me', null, bob)).status, 401);
  assert.equal((await call(env, 'POST', '/api/login', { email: 'bob@x.io', password: PW })).status, 401);

  const audit = await (await acall(env, 'GET', '/api/admin/audit', null, owner, at)).json();
  const upd = audit.entries.filter((e) => e.action === 'admin.user.update');
  assert.ok(upd.length >= 3 && upd.every((e) => e.actorEmail));
  assert.ok(!JSON.stringify(audit).includes(PW));
  // нет маршрутов к чужим ключам и перепискам
  assert.equal((await acall(env, 'GET', '/api/admin/keys', null, owner, at)).status, 404);
  assert.equal((await acall(env, 'GET', '/api/admin/chats', null, owner, at)).status, 404);
});

test('админка: лимиты, провайдеры, модели, техработы, мониторинг', async () => {
  const env = makeEnv({ PLATFORM_API_KEY: 'plat-KEY-123456', PLATFORM_BASE_URL: 'https://plat.test/v1', PLATFORM_MODELS: 'm1,m2' });
  const owner = await signup(env, 'owner@x.io');
  const u = await signup(env, 'u@x.io');
  const at = await adminLogin(env, owner);
  const realFetch = globalThis.fetch;
  let status = 200;
  globalThis.fetch = async () => new Response(status === 200 ? 'data: [DONE]\n\n' : 'boom', { status });
  const chat = (tok, extra = {}) => acall(env, 'POST', '/api/chat', { model: 'm1', messages: [{ role: 'user', content: 'hi' }], ...extra }, tok);

  assert.equal((await acall(env, 'POST', '/api/admin/settings', { freeDaily: 2 }, owner, at)).status, 200);
  assert.equal((await chat(u)).status, 200);
  assert.equal((await chat(u)).status, 200);
  assert.equal((await chat(u)).status, 429, 'лимит free из настроек админа');
  assert.equal((await chat(owner)).status, 200, 'у владельца Premium-лимит');
  assert.equal((await acall(env, 'POST', '/api/admin/settings', { freeDaily: -5 }, owner, at)).status, 400);
  assert.equal((await acall(env, 'POST', '/api/admin/settings', { maintenance: 'yes' }, owner, at)).status, 400);

  await acall(env, 'POST', '/api/admin/settings', { disabledModels: ['m2'] }, owner, at);
  assert.equal((await chat(owner, { model: 'm2' })).status, 503);
  await acall(env, 'POST', '/api/admin/settings', { disabledModels: [] }, owner, at);

  status = 500;
  assert.equal((await chat(owner)).status, 500);
  const prov = await (await acall(env, 'GET', '/api/admin/providers', null, owner, at)).json();
  const p = prov.providers.find((x) => x.host === 'plat.test');
  assert.equal(p.okToday, 3);
  assert.equal(p.errToday, 1);
  assert.equal(p.lastError.status, 500);
  assert.equal(prov.platform.configured, true);
  assert.ok(!JSON.stringify(prov).includes('plat-KEY'), 'ключ платформы не показывается');

  await acall(env, 'POST', '/api/admin/providers/disable', { host: 'plat.test', disabled: true }, owner, at);
  status = 200;
  assert.equal((await chat(owner)).status, 503, 'отключённый провайдер');
  assert.equal((await acall(env, 'POST', '/api/admin/providers/disable', { host: 'bad host!', disabled: true }, owner, at)).status, 400);
  await acall(env, 'POST', '/api/admin/providers/disable', { host: 'plat.test', disabled: false }, owner, at);

  await acall(env, 'POST', '/api/admin/settings', { maintenance: true }, owner, at);
  assert.equal((await chat(u)).status, 503, 'техработы закрывают обычных');
  assert.equal((await chat(owner)).status, 200, 'владелец работает');
  await acall(env, 'POST', '/api/admin/settings', { maintenance: false, platformEnabled: false }, owner, at);
  assert.equal((await chat(owner)).status, 503, 'платформа выключена');
  globalThis.fetch = realFetch;

  const ov = await (await acall(env, 'GET', '/api/admin/overview', null, owner, at)).json();
  assert.equal(ov.users.total, 2);
  assert.ok(ov.today.requests.platform >= 5);
  assert.ok(ov.series.length >= 1);
});

test('админка: подозрительная активность видна в сводке безопасности', async () => {
  const env = makeEnv();
  const owner = await signup(env, 'owner@x.io');
  await signup(env, 'victim@x.io');
  for (let i = 0; i < 5; i++) await worker.fetch(new Request('https://w.test/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '9.9.9.9' }, body: JSON.stringify({ email: 'victim@x.io', password: 'wrong-password-' + i }) }), env);
  const at = await adminLogin(env, owner);
  const sec = await (await acall(env, 'GET', '/api/admin/security', null, owner, at)).json();
  assert.equal(sec.loginFailByIp[0].n, 5);
  assert.ok(!JSON.stringify(sec).includes('9.9.9.9'), 'IP хранится только хэшем');
  const ov = await (await acall(env, 'GET', '/api/admin/overview', null, owner, at)).json();
  assert.equal(ov.today.loginFail, 5);
});

// ───────────── безопасность запросов ─────────────
test('тело запроса ограничено даже без Content-Length; есть защитные заголовки', async () => {
  const env = makeEnv();
  const big = JSON.stringify({ email: 'a@x.io', password: 'x'.repeat(50_000) });
  const stream = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(big)); c.close(); } });
  const r = await worker.fetch(new Request('https://w.test/api/register', { method: 'POST', body: stream, duplex: 'half', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '7.7.7.7' } }), env);
  assert.equal(r.status, 413);
  const ok = await call(env, 'GET', '/api/me');
  assert.equal(ok.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(ok.headers.get('Referrer-Policy'), 'no-referrer');
  assert.ok(ok.headers.get('Content-Security-Policy').includes("default-src 'none'"));
  assert.equal((await call(env, 'POST', '/api/login', null)).status, 400);
});

test('каталог моделей: по своему ключу, ключ не утекает; статистика только своя', async () => {
  const env = makeEnv({ PLATFORM_API_KEY: 'plat-key-123456', PLATFORM_MODELS: 'a/m1, b/m2' });
  const t1 = await signup(env, 'm1@x.io');
  const t2 = await signup(env, 'm2@x.io');
  const SECRET = 'sk-models-SECRET-0002';
  const k = await (await call(env, 'POST', '/api/keys', { apiKey: SECRET, baseUrl: 'https://provider.test/v1' }, t1)).json();
  const realFetch = globalThis.fetch;
  let seen;
  globalThis.fetch = async (url, init) => {
    seen = { url, auth: init.headers.Authorization };
    if (String(url).endsWith('/models')) return new Response(JSON.stringify({ data: [{ id: 'glm-4.6', context_length: 128000 }, { id: 'x' }] }));
    return new Response('data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
  };
  const r = await (await call(env, 'GET', '/api/models?keyId=' + k.id, null, t1)).json();
  assert.equal(r.ok, true);
  assert.deepEqual(r.models.map((m) => m.id), ['glm-4.6', 'x']);
  assert.equal(seen.url, 'https://provider.test/v1/models');
  assert.ok(!JSON.stringify(r).includes(SECRET));
  assert.equal((await call(env, 'GET', '/api/models?keyId=' + k.id, null, t2)).status, 404, 'чужой ключ недоступен');
  globalThis.fetch = async () => new Response('no', { status: 401 });
  const bad = await (await call(env, 'GET', '/api/models?keyId=' + k.id, null, t1)).json();
  assert.equal(bad.ok, false);
  const plat = await (await call(env, 'GET', '/api/models', null, t1)).json();
  assert.deepEqual(plat.models.map((m) => m.id), ['a/m1', 'b/m2']);
  globalThis.fetch = async () => new Response('data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
  await call(env, 'POST', '/api/chat', { keyId: k.id, model: 'glm-4.6', messages: [{ role: 'user', content: 'hi' }] }, t1);
  await call(env, 'POST', '/api/chat', { model: 'a/m1', messages: [{ role: 'user', content: 'hi' }] }, t1);
  globalThis.fetch = realFetch;
  const u1 = await (await call(env, 'GET', '/api/usage?days=7', null, t1)).json();
  assert.equal(u1.days[0].requests, 2);
  assert.deepEqual(u1.models.map((m) => m.model).sort(), ['a/m1', 'glm-4.6']);
  assert.equal(u1.platform.used, 1);
  const u2 = await (await call(env, 'GET', '/api/usage', null, t2)).json();
  assert.equal(u2.days.length, 0, 'чужая статистика не видна');
});
