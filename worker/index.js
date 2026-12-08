/**
 * NOXE backend — Cloudflare Worker (один файл, вставляется в «Edit code» или деплоится через wrangler).
 *
 * /api/*  — аккаунты, сессии, зашифрованное хранилище ключей, шлюз к LLM-провайдерам, лимиты.
 * /v1/*   — прежний прозрачный прокси (оставлен для совместимости, ключ в заголовке Authorization).
 *
 * Привязки и переменные (Settings → Bindings / Variables and Secrets):
 *   DB                  — D1 база (схема в schema.sql)
 *   KEY_SECRET (secret) — 32 случайных байта в base64: мастер-ключ шифрования пользовательских API-ключей
 *   PEPPER (secret)     — случайная строка: соль для хэшей IP
 *   ALLOWED_ORIGIN      — адрес сайта без пути (https://логин.github.io)
 *   OWNER_EMAIL         — e-mail владельца: сервер выдаёт ему постоянный Premium (после подтверждения почты)
 *   APP_URL             — адрес сайта для ссылок в письмах
 *   RESEND_API_KEY (secret), MAIL_FROM — отправка писем через Resend (если не задано, письма не уходят)
 *   DEV_RETURN_TOKENS=1 — ТОЛЬКО для разработки: токены писем возвращаются в ответе
 *   PLATFORM_API_KEY (secret), PLATFORM_BASE_URL, PLATFORM_MODELS — API платформы (режим «NOXE»), модели через запятую
 *   FREE_DAILY / PREMIUM_DAILY — суточные лимиты запросов платформенного API (числа; по умолчанию 40 / 400, не цена)
 *   UPSTREAM            — для устаревшего прокси /v1 (по умолчанию OpenRouter)
 */

const enc = new TextEncoder();
const SESSION_TTL = 30 * 24 * 3600;
const PASS_ITER = 100_000; // максимум, который Workers разрешает для PBKDF2
const now = () => Math.floor(Date.now() / 1000);

// ───────────── криптография ─────────────
const b64 = (buf) => { let s = ''; for (const b of new Uint8Array(buf)) s += String.fromCharCode(b); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const rand = (n) => crypto.getRandomValues(new Uint8Array(n));
const token = () => b64(rand(32)).replace(/[+/=]/g, (c) => ({ '+': '-', '/': '_', '=': '' })[c]);
async function sha256(s) { return b64(await crypto.subtle.digest('SHA-256', enc.encode(s))); }
function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
async function pbkdf2(pw, salt) {
  const k = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
  return b64(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PASS_ITER }, k, 256));
}
export async function hashPassword(pw) { const salt = rand(16); return { hash: await pbkdf2(pw, salt), salt: b64(salt) }; }
export async function verifyPassword(pw, hash, salt) { return safeEqual(await pbkdf2(pw, unb64(salt)), hash); }
async function aesKey(env) {
  if (!env.KEY_SECRET) throw new HttpError(500, 'Сервер не настроен: нет KEY_SECRET');
  const raw = unb64(env.KEY_SECRET);
  if (raw.length !== 32) throw new HttpError(500, 'KEY_SECRET должен быть 32 байта в base64');
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
export async function encryptSecret(env, plain, aad) {
  const iv = rand(12);
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(aad) }, await aesKey(env), enc.encode(plain));
  return { iv: b64(iv), ct: b64(ct) };
}
export async function decryptSecret(env, { iv, ct }, aad) {
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv), additionalData: enc.encode(aad) }, await aesKey(env), unb64(ct));
  return new TextDecoder().decode(pt);
}

// ───────────── утилиты ─────────────
class HttpError extends Error { constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; } }
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

/** Защита от SSRF: свой API URL только https и только публичный хост. */
export function checkBaseUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { throw new HttpError(400, 'Некорректный API URL'); }
  const h = u.hostname.toLowerCase();
  const bad =
    u.protocol !== 'https:' || u.username || u.password ||
    h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.localhost') ||
    h.startsWith('[') || // IPv6-литералы не принимаем
    /^(0|10|127)\./.test(h) || /^169\.254\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) ||
    /^\d+$/.test(h) || /^0x/i.test(h);
  if (bad) throw new HttpError(400, 'API URL должен быть публичным https-адресом');
  return u.origin + u.pathname.replace(/\/+$/, '');
}

function cors(env, req) {
  const allowed = (env.ALLOWED_ORIGIN || '').replace(/\/+$/, '');
  const origin = req.headers.get('Origin') || '';
  const ok = !allowed || origin === allowed; // пусто = режим разработки
  return {
    ok,
    headers: {
      'Access-Control-Allow-Origin': allowed ? (ok ? origin : 'null') : '*',
      'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type, HTTP-Referer, X-Title, X-Admin-Token',
      'Access-Control-Max-Age': '86400',
      Vary: 'Origin',
    },
  };
}
const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers } });

async function audit(env, actor, action, target, meta) {
  await env.DB.prepare('INSERT INTO audit_log(ts,actor,action,target,meta) VALUES(?,?,?,?,?)')
    .bind(now(), actor, action, target ?? null, meta ? JSON.stringify(meta) : null).run();
}

/** Фиксированное окно. true — можно, false — лимит исчерпан. */
async function allow(env, key, max, windowSec) {
  const w = Math.floor(now() / windowSec);
  const k = `${key}:${w}`;
  await env.DB.prepare('INSERT INTO rate_limits(k,n,exp) VALUES(?,1,?) ON CONFLICT(k) DO UPDATE SET n=n+1').bind(k, (w + 1) * windowSec).run();
  const r = await env.DB.prepare('SELECT n FROM rate_limits WHERE k=?').bind(k).first();
  if (Math.random() < 0.02) await env.DB.prepare('DELETE FROM rate_limits WHERE exp<?').bind(now()).run();
  return r.n <= max;
}
async function guard(env, key, max, windowSec) {
  if (!(await allow(env, key, max, windowSec))) {
    await count(env, 'rate_limited', key.split(':')[0]).catch(() => {});
    throw new HttpError(429, 'Слишком много запросов, попробуйте позже');
  }
}
const ipOf = (req) => req.headers.get('CF-Connecting-IP') || 'local';
const ipHash = async (env, req) => (await sha256((env.PEPPER || '') + ipOf(req))).slice(0, 22);

// ───────────── счётчики и системные настройки ─────────────
/** Статистика обращений к провайдеру: только счётчики, без содержимого запросов. */
async function providerResult(env, host, mode, userId, status) {
  try {
    await count(env, 'req', mode);
    await count(env, 'req_user', userId);
    if (status >= 200 && status < 300) await count(env, 'prov_ok', host);
    else {
      await count(env, 'prov_err', host);
      await count(env, 'err', mode);
      await count(env, 'err_user', userId);
      await env.DB.prepare("INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(`prov_last:${host}`, JSON.stringify({ ts: now(), status })).run();
    }
  } catch { /* статистика не должна ломать генерацию */ }
}

const today = () => new Date().toISOString().slice(0, 10);
async function count(env, kind, key, n = 1) {
  await env.DB.prepare('INSERT INTO counters(day,kind,key,n) VALUES(?,?,?,?) ON CONFLICT(day,kind,key) DO UPDATE SET n=n+excluded.n')
    .bind(today(), kind, String(key).slice(0, 80), n).run();
}
const DEFAULT_CFG = { freeDaily: null, premiumDaily: null, platformEnabled: true, maintenance: false, disabledModels: [], disabledProviders: [] };
async function getCfg(env) {
  const r = await env.DB.prepare("SELECT v FROM kv WHERE k='cfg'").bind().first();
  try { return { ...DEFAULT_CFG, ...(r ? JSON.parse(r.v) : {}) }; } catch { return { ...DEFAULT_CFG }; }
}
async function setCfg(env, cfg) {
  await env.DB.prepare("INSERT INTO kv(k,v) VALUES('cfg',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(JSON.stringify(cfg)).run();
}

async function readJson(req, max = 2_000_000) {
  if (Number(req.headers.get('content-length') || 0) > max) throw new HttpError(413, 'Запрос слишком большой');
  // Тело читаем потоком с жёстким лимитом: заголовок Content-Length можно не прислать или соврать.
  const reader = req.body && req.body.getReader();
  if (!reader) throw new HttpError(400, 'Ожидается JSON');
  const chunks = []; let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > max) { reader.cancel().catch(() => {}); throw new HttpError(413, 'Запрос слишком большой'); }
    chunks.push(value);
  }
  const buf = new Uint8Array(total); let o = 0;
  for (const c of chunks) { buf.set(c, o); o += c.length; }
  try { return JSON.parse(new TextDecoder().decode(buf)); } catch { throw new HttpError(400, 'Ожидается JSON'); }
}

export const isOwner = (user, env) => !!env.OWNER_EMAIL && user.email === env.OWNER_EMAIL.trim().toLowerCase() && !!user.email_verified;
export function effectivePlan(user, env) {
  const owner = (env.OWNER_EMAIL || '').trim().toLowerCase();
  // Premium владельца назначается сервером по подтверждённой почте — не браузером и не платёжкой.
  if (owner && user.email === owner && user.email_verified) return 'premium';
  if (user.plan === 'premium' && user.plan_until && user.plan_until < now()) return 'free'; // срок истёк
  return user.plan;
}

async function sendMail(env, to, subject, text) {
  if (!env.RESEND_API_KEY) return false;
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: env.MAIL_FROM || 'NOXE <noreply@example.com>', to, subject, text }),
  });
  return r.ok;
}
async function issueEmailToken(env, userId, kind, ttl) {
  const t = token();
  await env.DB.prepare('INSERT INTO email_tokens(token_hash,user_id,kind,expires_at) VALUES(?,?,?,?)').bind(await sha256(t), userId, kind, now() + ttl).run();
  return t;
}
async function consumeEmailToken(env, t, kind) {
  const h = await sha256(String(t || ''));
  const row = await env.DB.prepare('SELECT user_id, expires_at FROM email_tokens WHERE token_hash=? AND kind=?').bind(h, kind).first();
  if (!row || row.expires_at < now()) throw new HttpError(400, 'Ссылка недействительна или устарела');
  await env.DB.prepare('DELETE FROM email_tokens WHERE token_hash=?').bind(h).run(); // одноразовая
  return row.user_id;
}

async function newSession(env, req, userId) {
  const t = token();
  const id = crypto.randomUUID();
  await env.DB.prepare('INSERT INTO sessions(id,token_hash,user_id,created_at,expires_at,device,ip_hash) VALUES(?,?,?,?,?,?,?)')
    .bind(id, await sha256(t), userId, now(), now() + SESSION_TTL, (req.headers.get('User-Agent') || '').slice(0, 120), await ipHash(env, req)).run();
  return { token: t, sessionId: id };
}

async function auth(env, req) {
  const m = /^Bearer (.+)$/.exec(req.headers.get('Authorization') || '');
  if (!m) throw new HttpError(401, 'Требуется вход');
  const row = await env.DB.prepare(
    `SELECT u.id,u.email,u.email_verified,u.plan,u.plan_until,u.role,u.disabled,s.id AS sid,s.expires_at
     FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=?`).bind(await sha256(m[1])).first();
  if (!row || row.expires_at < now() || row.disabled) throw new HttpError(401, 'Сессия недействительна');
  return row;
}
const publicUser = (u, env) => ({ id: u.id, email: u.email, emailVerified: !!u.email_verified, plan: effectivePlan(u, env), role: isOwner(u, env) ? 'owner' : u.role });

// ───────────── админ-панель ─────────────
// Отдельная авторизация: нужна роль admin/owner (проверяется на сервере) + админ-токен (X-Admin-Token),
// который выдаётся на 30 минут после повторного ввода пароля. Здесь НЕТ маршрутов к перепискам и API-ключам пользователей.
const ADMIN_TTL = 30 * 60;
const HOST_RE = /^[a-z0-9]([a-z0-9.-]{0,120})(:\d{1,5})?$/i;
const likeEscape = (q) => q.replace(/[\\%_]/g, '\\$&');

async function admin(req, env, me, path, method) {
  if (!(isOwner(me, env) || me.role === 'admin')) throw new HttpError(403, 'Недостаточно прав');
  await guard(env, `admin:${me.id}`, 120, 60);

  if (method === 'POST' && path === '/admin/login') {
    await guard(env, `admin-login:${me.id}`, 5, 900);
    const { password } = await readJson(req, 5_000);
    const u = await env.DB.prepare('SELECT pass_hash,pass_salt FROM users WHERE id=?').bind(me.id).first();
    if (!(await verifyPassword(String(password || ''), u.pass_hash, u.pass_salt))) {
      await audit(env, me.id, 'admin.login.fail', null, { ip: await ipHash(env, req) });
      await count(env, 'login_fail', await ipHash(env, req));
      throw new HttpError(401, 'Неверный пароль');
    }
    const t = token();
    await env.DB.prepare('INSERT INTO admin_sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').bind(await sha256(t), me.id, now() + ADMIN_TTL).run();
    await env.DB.prepare('DELETE FROM admin_sessions WHERE expires_at<?').bind(now()).run();
    await audit(env, me.id, 'admin.login', null);
    return json({ adminToken: t, expiresIn: ADMIN_TTL });
  }

  // Все остальные маршруты — только с действующим админ-токеном этого же пользователя.
  const at = req.headers.get('X-Admin-Token') || '';
  const sess = at && await env.DB.prepare('SELECT user_id,expires_at FROM admin_sessions WHERE token_hash=?').bind(await sha256(at)).first();
  if (!sess || sess.user_id !== me.id || sess.expires_at < now()) throw new HttpError(401, 'Нужен повторный вход в админ-панель');

  if (method === 'POST' && path === '/admin/logout') {
    await env.DB.prepare('DELETE FROM admin_sessions WHERE token_hash=?').bind(await sha256(at)).run();
    return json({ ok: true });
  }

  if (method === 'GET' && path === '/admin/overview') {
    const d = today();
    const c = async (sql, ...a) => (await env.DB.prepare(sql).bind(...a).first()).n;
    const users = {
      total: await c('SELECT COUNT(*) n FROM users'),
      verified: await c('SELECT COUNT(*) n FROM users WHERE email_verified=1'),
      premium: await c("SELECT COUNT(*) n FROM users WHERE plan='premium' AND (plan_until IS NULL OR plan_until>?)", now()),
      disabled: await c('SELECT COUNT(*) n FROM users WHERE disabled=1'),
      new7d: await c('SELECT COUNT(*) n FROM users WHERE created_at>?', now() - 7 * 86400),
      activeSessions: await c('SELECT COUNT(*) n FROM sessions WHERE expires_at>?', now()),
    };
    const sum = async (kind) => Object.fromEntries((await env.DB.prepare('SELECT key,SUM(n) n FROM counters WHERE day=? AND kind=? GROUP BY key').bind(d, kind).all()).results.map((r) => [r.key, r.n]));
    const since = new Date(Date.now() - 6 * 86400_000).toISOString().slice(0, 10);
    const series = (await env.DB.prepare("SELECT day,SUM(n) req FROM counters WHERE kind='req' AND day>=? GROUP BY day ORDER BY day").bind(since).all()).results;
    return json({ users, today: { requests: await sum('req'), errors: await sum('err'), rateLimited: await sum('rate_limited'), loginFail: Object.values(await sum('login_fail')).reduce((a, b) => a + b, 0) }, series });
  }

  if (method === 'GET' && path === '/admin/users') {
    const url = new URL(req.url);
    const q = (url.searchParams.get('q') || '').trim().toLowerCase().slice(0, 100);
    const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 50, 1), 100);
    const offset = Math.max(Number(url.searchParams.get('offset')) || 0, 0);
    const r = await env.DB.prepare(
      `SELECT u.id,u.email,u.email_verified,u.plan,u.plan_until,u.role,u.disabled,u.created_at,
        COALESCE((SELECT n FROM counters WHERE day=? AND kind='req_user' AND key=u.id),0) AS req_today
       FROM users u WHERE u.email LIKE ? ESCAPE '\\' ORDER BY u.created_at DESC LIMIT ? OFFSET ?`)
      .bind(today(), `%${likeEscape(q)}%`, limit, offset).all();
    return json({ users: r.results.map((u) => ({ id: u.id, email: u.email, emailVerified: !!u.email_verified, plan: effectivePlan(u, env), planUntil: u.plan_until, role: isOwner(u, env) ? 'owner' : u.role, disabled: !!u.disabled, createdAt: u.created_at, requestsToday: u.req_today })) });
  }

  let m;
  if (method === 'POST' && (m = /^\/admin\/users\/([\w-]+)$/.exec(path))) {
    const b = await readJson(req, 5_000);
    const t = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(m[1]).first();
    if (!t) throw new HttpError(404, 'Пользователь не найден');
    const targetIsOwner = isOwner(t, env);
    const changes = {};
    const sets = [], args = [];
    if (b.plan !== undefined) {
      if (!['free', 'premium'].includes(b.plan)) throw new HttpError(400, 'Тариф: free или premium');
      if (targetIsOwner) throw new HttpError(403, 'Тариф владельца назначается сервером и не меняется');
      let until = null;
      if (b.plan === 'premium' && b.days !== undefined && b.days !== null) {
        const days = Number(b.days);
        if (!Number.isInteger(days) || days < 1 || days > 3650) throw new HttpError(400, 'Срок: от 1 до 3650 дней');
        until = now() + days * 86400;
      }
      sets.push('plan=?', 'plan_until=?'); args.push(b.plan, b.plan === 'premium' ? until : null);
      changes.plan = [t.plan, b.plan]; if (until) changes.planUntil = until;
    }
    if (b.disabled !== undefined) {
      if (targetIsOwner) throw new HttpError(403, 'Владельца нельзя отключить');
      if (t.id === me.id) throw new HttpError(403, 'Нельзя отключить самого себя');
      sets.push('disabled=?'); args.push(b.disabled ? 1 : 0);
      changes.disabled = [!!t.disabled, !!b.disabled];
    }
    if (b.role !== undefined) {
      if (!isOwner(me, env)) throw new HttpError(403, 'Роли назначает только владелец');
      if (!['user', 'admin'].includes(b.role)) throw new HttpError(400, 'Роль: user или admin');
      if (targetIsOwner) throw new HttpError(403, 'Роль владельца не меняется');
      sets.push('role=?'); args.push(b.role);
      changes.role = [t.role, b.role];
    }
    if (!sets.length) throw new HttpError(400, 'Нечего менять');
    await env.DB.prepare(`UPDATE users SET ${sets.join(',')} WHERE id=?`).bind(...args, t.id).run();
    if (b.disabled) {
      await env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(t.id).run();
      await env.DB.prepare('DELETE FROM admin_sessions WHERE user_id=?').bind(t.id).run();
    }
    if (b.role === 'user') await env.DB.prepare('DELETE FROM admin_sessions WHERE user_id=?').bind(t.id).run();
    await audit(env, me.id, 'admin.user.update', t.id, changes);
    return json({ ok: true });
  }

  if (method === 'GET' && path === '/admin/providers') {
    const since = new Date(Date.now() - 6 * 86400_000).toISOString().slice(0, 10);
    const rows = (await env.DB.prepare("SELECT kind,key,SUM(n) n, SUM(CASE WHEN day=? THEN n ELSE 0 END) today FROM counters WHERE kind IN ('prov_ok','prov_err') AND day>=? GROUP BY kind,key").bind(today(), since).all()).results;
    const cfg = await getCfg(env);
    const hosts = new Set([...rows.map((r) => r.key), ...cfg.disabledProviders]);
    const out = [];
    for (const h of hosts) {
      const ok = rows.find((r) => r.kind === 'prov_ok' && r.key === h), er = rows.find((r) => r.kind === 'prov_err' && r.key === h);
      const last = await env.DB.prepare('SELECT v FROM kv WHERE k=?').bind(`prov_last:${h}`).first();
      out.push({ host: h, ok7d: ok?.n ?? 0, err7d: er?.n ?? 0, okToday: ok?.today ?? 0, errToday: er?.today ?? 0, lastError: last ? JSON.parse(last.v) : null, disabled: cfg.disabledProviders.includes(h) });
    }
    let platformHost = null; try { platformHost = new URL(env.PLATFORM_BASE_URL || 'https://openrouter.ai/api/v1').host; } catch { /* */ }
    return json({ providers: out, platform: { configured: !!env.PLATFORM_API_KEY, host: platformHost, enabled: cfg.platformEnabled, models: (env.PLATFORM_MODELS || '').split(',').map((x) => x.trim()).filter(Boolean) } });
  }
  if (method === 'POST' && path === '/admin/providers/disable') {
    const { host, disabled } = await readJson(req, 2_000);
    if (typeof host !== 'string' || !HOST_RE.test(host)) throw new HttpError(400, 'Некорректный адрес провайдера');
    const cfg = await getCfg(env);
    const set = new Set(cfg.disabledProviders);
    if (disabled) set.add(host.toLowerCase()); else set.delete(host.toLowerCase());
    cfg.disabledProviders = [...set].slice(0, 100);
    await setCfg(env, cfg);
    await audit(env, me.id, 'admin.provider.' + (disabled ? 'disable' : 'enable'), host);
    return json({ ok: true });
  }

  if (method === 'GET' && path === '/admin/settings') return json({ settings: await getCfg(env), defaults: { freeDaily: Number(env.FREE_DAILY || 40), premiumDaily: Number(env.PREMIUM_DAILY || 400) } });
  if (method === 'POST' && path === '/admin/settings') {
    const b = await readJson(req, 10_000);
    const cfg = await getCfg(env);
    const before = JSON.stringify(cfg);
    for (const k of ['freeDaily', 'premiumDaily']) {
      if (b[k] === undefined) continue;
      if (b[k] !== null && (!Number.isInteger(b[k]) || b[k] < 0 || b[k] > 1_000_000)) throw new HttpError(400, `Некорректный лимит: ${k}`);
      cfg[k] = b[k];
    }
    for (const k of ['platformEnabled', 'maintenance']) {
      if (b[k] === undefined) continue;
      if (typeof b[k] !== 'boolean') throw new HttpError(400, `Некорректное значение: ${k}`);
      cfg[k] = b[k];
    }
    if (b.disabledModels !== undefined) {
      if (!Array.isArray(b.disabledModels) || b.disabledModels.length > 100 || b.disabledModels.some((x) => typeof x !== 'string' || !x || x.length > 120)) throw new HttpError(400, 'Некорректный список моделей');
      cfg.disabledModels = [...new Set(b.disabledModels)];
    }
    await setCfg(env, cfg);
    await audit(env, me.id, 'admin.settings', null, { before: JSON.parse(before), after: cfg });
    return json({ ok: true, settings: cfg });
  }

  if (method === 'GET' && path === '/admin/audit') {
    const url = new URL(req.url);
    const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 100, 1), 200);
    const before = Number(url.searchParams.get('before')) || 9e15;
    const r = await env.DB.prepare('SELECT a.id,a.ts,a.actor,u.email AS actor_email,a.action,a.target,a.meta FROM audit_log a LEFT JOIN users u ON u.id=a.actor WHERE a.id<? ORDER BY a.id DESC LIMIT ?').bind(before, limit).all();
    return json({ entries: r.results.map((e) => ({ id: e.id, ts: e.ts, actor: e.actor, actorEmail: e.actor_email, action: e.action, target: e.target, meta: e.meta ? JSON.parse(e.meta) : null })) });
  }

  if (method === 'GET' && path === '/admin/security') {
    const d = today();
    const top = async (kind, n = 10) => (await env.DB.prepare('SELECT key,n FROM counters WHERE day=? AND kind=? ORDER BY n DESC LIMIT ?').bind(d, kind, n).all()).results;
    const errUsers = (await env.DB.prepare("SELECT c.key AS id,u.email,c.n FROM counters c LEFT JOIN users u ON u.id=c.key WHERE c.day=? AND c.kind='err_user' AND c.n>=10 ORDER BY c.n DESC LIMIT 10").bind(d).all()).results;
    const heavyUsers = (await env.DB.prepare("SELECT c.key AS id,u.email,c.n FROM counters c LEFT JOIN users u ON u.id=c.key WHERE c.day=? AND c.kind='req_user' AND c.n>=200 ORDER BY c.n DESC LIMIT 10").bind(d).all()).results;
    return json({ loginFailByIp: await top('login_fail'), rateLimited: await top('rate_limited'), usersWithManyErrors: errUsers, heavyUsers });
  }

  throw new HttpError(404, 'Не найдено');
}

// ───────────── маршруты /api ─────────────
async function api(req, env, url) {
  const path = url.pathname.replace(/^\/api/, '');
  const method = req.method;
  const ip = ipOf(req);

  if (method === 'POST' && path === '/register') {
    await guard(env, `reg:${ip}`, 5, 3600);
    const { email: rawEmail, password } = await readJson(req, 10_000);
    const email = String(rawEmail || '').trim().toLowerCase();
    if (!EMAIL_RE.test(email)) throw new HttpError(400, 'Некорректный e-mail');
    if (typeof password !== 'string' || password.length < 10 || password.length > 200)
      throw new HttpError(400, 'Пароль: от 10 до 200 символов');
    const exists = await env.DB.prepare('SELECT id FROM users WHERE email=?').bind(email).first();
    const out = { ok: true, message: 'Если адрес свободен, на него отправлено письмо для подтверждения.' }; // не раскрываем, занят ли e-mail
    if (exists) return json(out, 202);
    const { hash, salt } = await hashPassword(password);
    const id = crypto.randomUUID();
    await env.DB.prepare('INSERT INTO users(id,email,pass_hash,pass_salt,created_at) VALUES(?,?,?,?,?)').bind(id, email, hash, salt, now()).run();
    const t = await issueEmailToken(env, id, 'verify', 24 * 3600);
    const link = `${env.APP_URL || ''}/#/verify?token=${t}`;
    await sendMail(env, email, 'Подтвердите почту NOXE', `Перейдите по ссылке, чтобы подтвердить адрес:\n${link}`);
    await audit(env, id, 'user.register', id);
    if (env.DEV_RETURN_TOKENS === '1') out.devToken = t;
    return json(out, 202);
  }

  // Публичная конфигурация для экрана входа (Client ID не секрет).
  if (method === 'GET' && path === '/config') {
    return json({ googleClientId: env.GOOGLE_CLIENT_ID || '' });
  }

  // Вход / регистрация через Google (Google Identity Services): приложение присылает ID-токен, мы проверяем его у Google.
  if (method === 'POST' && path === '/google') {
    await guard(env, `google:${ip}`, 30, 900);
    if (!env.GOOGLE_CLIENT_ID) throw new HttpError(501, 'Вход через Google не настроен на сервере');
    const { credential } = await readJson(req, 10_000);
    if (typeof credential !== 'string' || credential.length < 20) throw new HttpError(400, 'Нет токена Google');
    let info;
    try {
      const r = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`);
      info = r.ok ? await r.json() : null;
    } catch {
      info = null;
    }
    if (!info || info.aud !== env.GOOGLE_CLIENT_ID || !['accounts.google.com', 'https://accounts.google.com'].includes(info.iss) || String(info.email_verified) !== 'true' || !info.email)
      throw new HttpError(401, 'Google не подтвердил вход. Попробуйте ещё раз');
    const email = String(info.email).trim().toLowerCase();
    let u = await env.DB.prepare('SELECT * FROM users WHERE email=?').bind(email).first();
    if (u?.disabled) throw new HttpError(403, 'Аккаунт отключён');
    if (!u) {
      const { hash, salt } = await hashPassword(token()); // случайный пароль: входить будут через Google или «Забыли пароль»
      const id = crypto.randomUUID();
      await env.DB.prepare('INSERT INTO users(id,email,pass_hash,pass_salt,email_verified,created_at) VALUES(?,?,?,?,1,?)').bind(id, email, hash, salt, now()).run();
      await audit(env, id, 'user.register.google', id);
      u = await env.DB.prepare('SELECT * FROM users WHERE id=?').bind(id).first();
    } else if (!u.email_verified) {
      await env.DB.prepare('UPDATE users SET email_verified=1 WHERE id=?').bind(u.id).run(); // Google уже подтвердил владение почтой
      u.email_verified = 1;
    }
    const s = await newSession(env, req, u.id);
    await audit(env, u.id, 'login.google', s.sessionId);
    return json({ token: s.token, user: publicUser(u, env) });
  }

  if (method === 'POST' && path === '/verify') {
    await guard(env, `ver:${ip}`, 20, 3600);
    const { token: t } = await readJson(req, 5_000);
    const uid = await consumeEmailToken(env, t, 'verify');
    await env.DB.prepare('UPDATE users SET email_verified=1 WHERE id=?').bind(uid).run();
    await audit(env, uid, 'user.verify', uid);
    return json({ ok: true });
  }

  if (method === 'POST' && path === '/login') {
    // Защита от брутфорса: и по IP, и по адресу.
    const { email: rawEmail, password } = await readJson(req, 10_000);
    const email = String(rawEmail || '').trim().toLowerCase();
    await guard(env, `login-ip:${ip}`, 20, 900);
    await guard(env, `login-acc:${email}`, 8, 900);
    const u = await env.DB.prepare('SELECT * FROM users WHERE email=?').bind(email).first();
    // Хэшируем и для несуществующего аккаунта — одинаковое время ответа.
    const ok = u ? await verifyPassword(String(password || ''), u.pass_hash, u.pass_salt) : (await pbkdf2('x', rand(16)), false);
    if (!u || !ok || u.disabled) { const ih = await ipHash(env, req); await audit(env, u?.id ?? 'anon', 'login.fail', null, { ip: ih }); await count(env, 'login_fail', ih); throw new HttpError(401, 'Неверный e-mail или пароль'); }
    if (!u.email_verified && env.REQUIRE_VERIFY !== '0') throw new HttpError(403, 'Подтвердите e-mail по ссылке из письма');
    const s = await newSession(env, req, u.id);
    await audit(env, u.id, 'login.ok', s.sessionId);
    return json({ token: s.token, user: publicUser(u, env) });
  }

  if (method === 'POST' && path === '/password/forgot') {
    await guard(env, `forgot:${ip}`, 5, 3600);
    const { email: rawEmail } = await readJson(req, 5_000);
    const email = String(rawEmail || '').trim().toLowerCase();
    const u = await env.DB.prepare('SELECT id FROM users WHERE email=?').bind(email).first();
    const out = { ok: true, message: 'Если аккаунт существует, письмо отправлено.' };
    if (u) {
      const t = await issueEmailToken(env, u.id, 'reset', 3600);
      await sendMail(env, email, 'Сброс пароля NOXE', `Ссылка для нового пароля (действует час):\n${env.APP_URL || ''}/#/reset?token=${t}`);
      if (env.DEV_RETURN_TOKENS === '1') out.devToken = t;
    }
    return json(out);
  }

  if (method === 'POST' && path === '/password/reset') {
    await guard(env, `reset:${ip}`, 10, 3600);
    const { token: t, password } = await readJson(req, 10_000);
    if (typeof password !== 'string' || password.length < 10 || password.length > 200) throw new HttpError(400, 'Пароль: от 10 до 200 символов');
    const uid = await consumeEmailToken(env, t, 'reset');
    const { hash, salt } = await hashPassword(password);
    await env.DB.prepare('UPDATE users SET pass_hash=?, pass_salt=? WHERE id=?').bind(hash, salt, uid).run();
    await env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(uid).run(); // старые сессии закрываются
    await audit(env, uid, 'password.reset', uid);
    return json({ ok: true });
  }

  // ── дальше только для вошедших ──
  const me = await auth(env, req);
  await guard(env, `user:${me.id}`, 600, 60);

  if (path.startsWith('/admin/')) return admin(req, env, me, path, method);

  if (method === 'GET' && path === '/me') return json({ user: publicUser(me, env) });

  if (method === 'POST' && path === '/logout') {
    await env.DB.prepare('DELETE FROM sessions WHERE id=?').bind(me.sid).run();
    return json({ ok: true });
  }
  if (method === 'POST' && path === '/logout-all') {
    await env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(me.id).run();
    await audit(env, me.id, 'session.revoke_all', me.id);
    return json({ ok: true });
  }
  if (method === 'GET' && path === '/sessions') {
    const r = await env.DB.prepare('SELECT id,created_at,expires_at,device FROM sessions WHERE user_id=? ORDER BY created_at DESC').bind(me.id).all();
    return json({ sessions: r.results.map((s) => ({ ...s, current: s.id === me.sid })) });
  }
  let m;
  if (method === 'DELETE' && (m = /^\/sessions\/([\w-]+)$/.exec(path))) {
    await env.DB.prepare('DELETE FROM sessions WHERE id=? AND user_id=?').bind(m[1], me.id).run();
    return json({ ok: true });
  }

  // Хранилище ключей: наружу уходит только метка и последние 4 символа.
  if (method === 'GET' && path === '/keys') {
    const r = await env.DB.prepare('SELECT id,label,base_url,last4,created_at FROM api_keys WHERE user_id=? ORDER BY created_at').bind(me.id).all();
    return json({ keys: r.results.map((k) => ({ id: k.id, label: k.label, baseUrl: k.base_url, last4: k.last4, createdAt: k.created_at })) });
  }
  if (method === 'POST' && path === '/keys') {
    const b = await readJson(req, 20_000);
    const apiKey = String(b.apiKey || '').trim();
    if (apiKey.length < 8 || apiKey.length > 500) throw new HttpError(400, 'Некорректный ключ');
    const baseUrl = checkBaseUrl(b.baseUrl);
    const cnt = await env.DB.prepare('SELECT COUNT(*) AS n FROM api_keys WHERE user_id=?').bind(me.id).first();
    if (cnt.n >= 20) throw new HttpError(400, 'Слишком много ключей');
    const id = crypto.randomUUID();
    const sealed = await encryptSecret(env, apiKey, me.id);
    await env.DB.prepare('INSERT INTO api_keys(id,user_id,label,base_url,last4,iv,ct,created_at) VALUES(?,?,?,?,?,?,?,?)')
      .bind(id, me.id, String(b.label || 'Мой ключ').slice(0, 60), baseUrl, apiKey.slice(-4), sealed.iv, sealed.ct, now()).run();
    await audit(env, me.id, 'key.add', id);
    return json({ id, last4: apiKey.slice(-4) }, 201);
  }
  if (method === 'DELETE' && (m = /^\/keys\/([\w-]+)$/.exec(path))) {
    await env.DB.prepare('DELETE FROM api_keys WHERE id=? AND user_id=?').bind(m[1], me.id).run(); // чужой ключ не удалить
    await audit(env, me.id, 'key.delete', m[1]);
    return json({ ok: true });
  }

  // Шлюз: ключ расшифровывается на сервере и во frontend не попадает.
  if (method === 'POST' && path === '/chat') {
    const b = await readJson(req);
    if (!me.email_verified && env.REQUIRE_VERIFY !== '0') throw new HttpError(403, 'Подтвердите e-mail');
    const cfg = await getCfg(env);
    if (cfg.maintenance && !isOwner(me, env) && me.role !== 'admin') throw new HttpError(503, 'Сервис на техническом обслуживании, попробуйте позже');
    if (cfg.disabledModels.includes(String(b.model))) throw new HttpError(503, 'Эта модель временно отключена администратором');
    let baseUrl, apiKey;
    const mode = b.keyId ? 'own' : 'platform';
    if (b.keyId) {
      const row = await env.DB.prepare('SELECT * FROM api_keys WHERE id=? AND user_id=?').bind(String(b.keyId), me.id).first();
      if (!row) throw new HttpError(404, 'Ключ не найден');
      baseUrl = row.base_url;
      apiKey = await decryptSecret(env, row, me.id);
    } else {
      if (!env.PLATFORM_API_KEY) throw new HttpError(503, 'API платформы не настроен');
      if (!cfg.platformEnabled) throw new HttpError(503, 'API платформы временно отключён');
      const allowedModels = (env.PLATFORM_MODELS || '').split(',').map((x) => x.trim()).filter(Boolean);
      if (allowedModels.length && !allowedModels.includes(b.model)) throw new HttpError(403, 'Эта модель недоступна на вашем тарифе');
      const plan = effectivePlan(me, env);
      const limit = Number(plan === 'premium' ? cfg.premiumDaily ?? env.PREMIUM_DAILY ?? 400 : cfg.freeDaily ?? env.FREE_DAILY ?? 40);
      if (!(await allow(env, `platform:${me.id}`, limit, 86400))) throw new HttpError(429, 'Суточный лимит платформенного API исчерпан');
      baseUrl = env.PLATFORM_BASE_URL || 'https://openrouter.ai/api/v1';
      apiKey = env.PLATFORM_API_KEY;
    }
    const host = new URL(baseUrl).host;
    if (cfg.disabledProviders.includes(host)) throw new HttpError(503, 'Этот провайдер временно отключён администратором');
    await guard(env, `chat:${me.id}`, 30, 60);
    if (!Array.isArray(b.messages) || !b.messages.length) throw new HttpError(400, 'Нет сообщений');
    // Передаём только известные параметры (адаптер под OpenAI-совместимые провайдеры).
    const body = { model: String(b.model || ''), messages: b.messages, stream: b.stream !== false };
    for (const k of ['temperature', 'top_p', 'max_tokens', 'tools', 'tool_choice', 'stream_options', 'response_format']) if (b[k] !== undefined) body[k] = b[k];
    let res;
    try {
      res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify(body),
      });
    } catch {
      await providerResult(env, host, mode, me.id, 0);
      throw new HttpError(502, 'Провайдер недоступен');
    }
    await providerResult(env, host, mode, me.id, res.status);
    await count(env, 'u_model', `${me.id}:${body.model}`).catch(() => {}); // только счётчик, без содержимого
    if (!res.ok) {
      const text = (await res.text()).slice(0, 2000).split(apiKey).join('***'); // ключ не утекает через текст ошибки
      const h = {}; const ra = res.headers.get('retry-after'); if (ra) h['Retry-After'] = ra;
      return new Response(text, { status: res.status, headers: { 'Content-Type': res.headers.get('content-type') || 'text/plain', 'Cache-Control': 'no-store', ...h } });
    }
    return new Response(res.body, { status: 200, headers: { 'Content-Type': res.headers.get('content-type') || 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' } });
  }

  // Каталог моделей: список id у провайдера (по своему ключу) или разрешённые модели платформы.
  if (method === 'GET' && path === '/models') {
    await guard(env, `models:${me.id}`, 20, 60);
    const cfg = await getCfg(env);
    const keyId = url.searchParams.get('keyId');
    let baseUrl, apiKey, source;
    if (keyId) {
      const row = await env.DB.prepare('SELECT * FROM api_keys WHERE id=? AND user_id=?').bind(keyId, me.id).first();
      if (!row) throw new HttpError(404, 'Ключ не найден');
      baseUrl = row.base_url; apiKey = await decryptSecret(env, row, me.id); source = 'own';
    } else {
      if (!env.PLATFORM_API_KEY || !cfg.platformEnabled) throw new HttpError(503, 'API платформы недоступен');
      const fixed = (env.PLATFORM_MODELS || '').split(',').map((x) => x.trim()).filter(Boolean);
      if (fixed.length) return json({ source: 'platform', ok: true, models: fixed.filter((x) => !cfg.disabledModels.includes(x)).map((id) => ({ id })) });
      baseUrl = env.PLATFORM_BASE_URL || 'https://openrouter.ai/api/v1'; apiKey = env.PLATFORM_API_KEY; source = 'platform';
    }
    let res;
    try {
      res = await fetch(`${baseUrl}/models`, { headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(10_000) });
    } catch {
      return json({ source, ok: false, error: 'Провайдер не отвечает', models: [] });
    }
    if (!res.ok) return json({ source, ok: false, status: res.status, error: res.status === 401 || res.status === 403 ? 'Ключ не принят провайдером' : `Провайдер ответил ${res.status}`, models: [] });
    let data; try { data = await res.json(); } catch { data = null; }
    const list = Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : [];
    const models = list.map((x) => ({ id: String(x?.id ?? x?.name ?? '').slice(0, 120), context: Number(x?.context_length) || undefined }))
      .filter((x) => x.id && !cfg.disabledModels.includes(x.id)).slice(0, 1000);
    return json({ source, ok: true, models });
  }

  // Статистика пользователя: только его счётчики (без содержимого чатов).
  if (method === 'GET' && path === '/usage') {
    const d = Math.min(90, Math.max(1, Number(url.searchParams.get('days')) || 30));
    const from = new Date(Date.now() - (d - 1) * 86400_000).toISOString().slice(0, 10);
    const q = (kind) => env.DB.prepare('SELECT day,key,n FROM counters WHERE kind=? AND (key=? OR key LIKE ?) AND day>=? ORDER BY day').bind(kind, me.id, `${me.id}:%`, from).all();
    const [req_, err_, mod_] = await Promise.all([q('req_user'), q('err_user'), q('u_model')]);
    const byModel = {};
    for (const r of mod_.results) { const m = r.key.slice(me.id.length + 1); byModel[m] = (byModel[m] || 0) + r.n; }
    const cfg = await getCfg(env);
    const plan = effectivePlan(me, env);
    const limit = Number(plan === 'premium' ? cfg.premiumDaily ?? env.PREMIUM_DAILY ?? 400 : cfg.freeDaily ?? env.FREE_DAILY ?? 40);
    const used = await env.DB.prepare('SELECT n FROM rate_limits WHERE k=?').bind(`platform:${me.id}:${Math.floor(now() / 86400)}`).first();
    return json({
      days: req_.results.map((r) => ({ day: r.day, requests: r.n, errors: err_.results.find((e) => e.day === r.day)?.n || 0 })),
      models: Object.entries(byModel).map(([model, n]) => ({ model, requests: n })).sort((a, b) => b.requests - a.requests).slice(0, 30),
      platform: { plan, limit, used: used?.n || 0 },
    });
  }

  if (method === 'DELETE' && path === '/account') {
    const { password } = await readJson(req, 5_000);
    const u = await env.DB.prepare('SELECT pass_hash,pass_salt FROM users WHERE id=?').bind(me.id).first();
    if (!(await verifyPassword(String(password || ''), u.pass_hash, u.pass_salt))) throw new HttpError(403, 'Неверный пароль');
    await env.DB.prepare('DELETE FROM users WHERE id=?').bind(me.id).run(); // каскадом: сессии, ключи, токены
    await env.DB.prepare("DELETE FROM counters WHERE kind IN ('req_user','err_user','u_model') AND (key=? OR key LIKE ?)").bind(me.id, `${me.id}:%`).run().catch(() => {});
    await audit(env, 'system', 'account.delete', me.id);
    return json({ ok: true });
  }

  throw new HttpError(404, 'Не найдено');
}

// ───────────── устаревший прозрачный прокси /v1 ─────────────
const PASS_HEADERS = ['authorization', 'content-type', 'http-referer', 'x-title'];
async function legacyProxy(request, env, url, corsHeaders) {
  const upstream = (env.UPSTREAM || 'https://openrouter.ai/api').replace(/\/+$/, '');
  const headers = new Headers();
  for (const [k, v] of request.headers) if (PASS_HEADERS.includes(k.toLowerCase())) headers.set(k, v);
  let res;
  try {
    res = await fetch(upstream + url.pathname + url.search, {
      method: request.method, headers,
      body: request.method === 'GET' || request.method === 'HEAD' ? undefined : request.body,
    });
  } catch (e) {
    return json({ error: { message: 'Прокси не смог связаться с API' } }, 502, corsHeaders);
  }
  const out = new Headers(res.headers);
  for (const [k, v] of Object.entries(corsHeaders)) out.set(k, v);
  out.set('Cache-Control', 'no-store'); out.set('X-Accel-Buffering', 'no');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: out });
}

/** Защитные заголовки на ВСЕХ ответах (в том числе на ошибках). */
function secure(res) {
  const h = new Headers(res.headers);
  h.set('X-Content-Type-Options', 'nosniff');
  h.set('Referrer-Policy', 'no-referrer');
  h.set('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}

export default {
  async fetch(request, env) {
    return secure(await handle(request, env));
  },
};

const handle = async (request, env) => {
  {
    const c = cors(env, request);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: c.headers });
    if (!c.ok) return new Response('Origin not allowed', { status: 403, headers: c.headers });
    const url = new URL(request.url);
    if (url.pathname === '/') return new Response('NOXE: OK', { headers: c.headers });
    try {
      if (url.pathname.startsWith('/api/')) {
        const res = await api(request, env, url);
        const h = new Headers(res.headers);
        for (const [k, v] of Object.entries(c.headers)) h.set(k, v);
        return new Response(res.body, { status: res.status, headers: h });
      }
      if (url.pathname.startsWith('/v1/')) return await legacyProxy(request, env, url, c.headers);
      return new Response('Not found', { status: 404, headers: c.headers });
    } catch (e) {
      if (e instanceof HttpError) return json({ error: { message: e.message } }, e.status, c.headers);
      console.error('internal', e && e.name); // без текста ошибки: он может содержать чувствительные данные
      return json({ error: { message: 'Внутренняя ошибка сервера' } }, 500, c.headers);
    }
  }
};
