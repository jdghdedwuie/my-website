-- NOXE backend: схема D1 (SQLite). Применить: npx wrangler d1 execute noxe --file=schema.sql  (или вставить в Console на dash.cloudflare.com)
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  pass_hash TEXT NOT NULL,
  pass_salt TEXT NOT NULL,
  email_verified INTEGER NOT NULL DEFAULT 0,
  plan TEXT NOT NULL DEFAULT 'free',          -- free | premium (владелец получает premium по OWNER_EMAIL, не из этой колонки)
  plan_until INTEGER,                          -- до какого момента действует premium (NULL = бессрочно)
  role TEXT NOT NULL DEFAULT 'user',          -- user | admin
  disabled INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,                         -- публичный id сессии (для списка/завершения)
  token_hash TEXT NOT NULL UNIQUE,             -- SHA-256 токена; сам токен в базе не хранится
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  device TEXT,
  ip_hash TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS api_keys (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  base_url TEXT NOT NULL,
  last4 TEXT NOT NULL,
  iv TEXT NOT NULL,
  ct TEXT NOT NULL,                            -- AES-GCM шифртекст ключа; AAD = user_id
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_keys_user ON api_keys(user_id);
CREATE TABLE IF NOT EXISTS email_tokens (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                          -- verify | reset
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS rate_limits (k TEXT PRIMARY KEY, n INTEGER NOT NULL, exp INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  actor TEXT,                                  -- user id или 'system'
  action TEXT NOT NULL,
  target TEXT,
  meta TEXT                                    -- без паролей, ключей и содержимого чатов
);

-- Админ-панель -----------------------------------------------------------------------------------------------
-- Если базу вы создали раньше этой версии, выполните один раз:  ALTER TABLE users ADD COLUMN plan_until INTEGER;
-- Повышенная проверка: админ-токен выдаётся на 30 минут после повторного ввода пароля.
CREATE TABLE IF NOT EXISTS admin_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
-- Суточные счётчики (запросы, ошибки, подозрительная активность). Содержимого переписок здесь нет.
CREATE TABLE IF NOT EXISTS counters (
  day TEXT NOT NULL,
  kind TEXT NOT NULL,
  key TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, kind, key)
);
-- Системные настройки и служебные значения (лимиты, отключённые провайдеры и модели).
CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
