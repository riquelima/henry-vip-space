'use strict';

const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const bcrypt = require('bcryptjs');
const config = require('./config');

const db = new DatabaseSync(path.join(config.dataDir, 'henry-vip.db'));

db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA busy_timeout = 5000;');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  phone TEXT,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS plans (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  price_cents INTEGER NOT NULL,
  days INTEGER NOT NULL,
  hours INTEGER NOT NULL DEFAULT 0,
  badge TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan_id TEXT REFERENCES plans(id),
  status TEXT NOT NULL DEFAULT 'active',
  started_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  plan_id TEXT NOT NULL REFERENCES plans(id),
  subscription_id TEXT,
  txid TEXT NOT NULL UNIQUE,
  amount_cents INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  pix_payload TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'static',
  payer_name TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  paid_at TEXT
);

CREATE TABLE IF NOT EXISTS media (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  file_path TEXT NOT NULL,
  poster_path TEXT,
  preview_path TEXT,
  blur_path TEXT,
  mime TEXT,
  size INTEGER DEFAULT 0,
  duration REAL DEFAULT 0,
  visibility TEXT NOT NULL DEFAULT 'vip',
  status TEXT NOT NULL DEFAULT 'ready',
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS media_views (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  media_id TEXT NOT NULL,
  user_id TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sender TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  read_at TEXT
);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS favorites (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  media_id TEXT NOT NULL REFERENCES media(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, media_id)
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_subs_user ON subscriptions(user_id, status);
CREATE INDEX IF NOT EXISTS idx_payments_user ON payments(user_id);
CREATE INDEX IF NOT EXISTS idx_messages_user ON messages(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_media_visibility ON media(visibility, created_at);
`);

// ------------------------------------------------------------ migrations
// payments.user_id nullable (checkout sem cadastro: conta é criada após o Pix)
// + colunas provider/payer_name em bancos antigos.
{
  const cols = db.prepare('PRAGMA table_info(payments)').all();
  const colMap = Object.fromEntries(cols.map((c) => [c.name, c]));
  const addColumn = (name, ddl) => {
    if (!colMap[name]) {
      db.exec(`ALTER TABLE payments ADD COLUMN ${ddl}`);
      colMap[name] = { name };
    }
  };
  addColumn('provider', "provider TEXT NOT NULL DEFAULT 'static'");
  addColumn('payer_name', 'payer_name TEXT');

  if (colMap.user_id && colMap.user_id.notnull === 1) {
    db.exec('BEGIN');
    try {
      db.exec(`
        CREATE TABLE payments_new (
          id TEXT PRIMARY KEY,
          user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
          plan_id TEXT NOT NULL REFERENCES plans(id),
          subscription_id TEXT,
          txid TEXT NOT NULL UNIQUE,
          amount_cents INTEGER NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending',
          pix_payload TEXT NOT NULL,
          provider TEXT NOT NULL DEFAULT 'static',
          payer_name TEXT,
          created_at TEXT NOT NULL,
          expires_at TEXT NOT NULL,
          paid_at TEXT
        );
        INSERT INTO payments_new
          (id, user_id, plan_id, subscription_id, txid, amount_cents, status, pix_payload, provider, payer_name, created_at, expires_at, paid_at)
        SELECT id, user_id, plan_id, subscription_id, txid, amount_cents, status, pix_payload,
               COALESCE(provider, 'static'), payer_name, created_at, expires_at, paid_at
          FROM payments;
        DROP TABLE payments;
        ALTER TABLE payments_new RENAME TO payments;
        CREATE INDEX IF NOT EXISTS idx_payments_user ON payments(user_id);
        COMMIT;
      `);
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
}

// media.preview_path/blur_path: prévias públicas curtas (a desfocada é
// gerada já desfocada no servidor, não é só CSS).
{
  const cols = db.prepare('PRAGMA table_info(media)').all();
  if (!cols.some((c) => c.name === 'preview_path')) db.exec('ALTER TABLE media ADD COLUMN preview_path TEXT');
  if (!cols.some((c) => c.name === 'blur_path')) db.exec('ALTER TABLE media ADD COLUMN blur_path TEXT');
}

// plans.hours: planos curtos (ex.: VIP Fap Rápido, 6h) somam horas aos dias.
{
  const cols = db.prepare('PRAGMA table_info(plans)').all();
  if (!cols.some((c) => c.name === 'hours')) {
    db.exec('ALTER TABLE plans ADD COLUMN hours INTEGER NOT NULL DEFAULT 0');
  }
}

const nowIso = () => new Date().toISOString();
const uid = (prefix = '') => prefix + crypto.randomUUID();

function get(sql, ...params) {
  return db.prepare(sql).get(...params);
}
function all(sql, ...params) {
  return db.prepare(sql).all(...params);
}
function run(sql, ...params) {
  return db.prepare(sql).run(...params);
}

function getSetting(key, fallback = null) {
  const row = get('SELECT value FROM settings WHERE key = ?', key);
  return row ? row.value : fallback;
}
function setSetting(key, value) {
  run(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    key,
    value == null ? null : String(value),
  );
}

// ---------------------------------------------------------------- seed admin
const adminExists = get("SELECT id FROM users WHERE role = 'admin' LIMIT 1");
if (!adminExists) {
  const existing = get('SELECT id FROM users WHERE email = ?', config.adminEmail);
  if (existing) {
    run("UPDATE users SET role = 'admin' WHERE id = ?", existing.id);
  } else {
    run(
      'INSERT INTO users (id, name, email, phone, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      config.adminUserId || uid('usr_'),
      config.adminName,
      config.adminEmail,
      null,
      bcrypt.hashSync(config.adminPassword, 10),
      'admin',
      nowIso(),
    );
    console.log(`[admin] conta criada: ${config.adminEmail}`);
  }
}

// ---------------------------------------------------------------- seed plans
if (!get('SELECT id FROM plans LIMIT 1')) {
  const plans = [
    ['plan_mensal', 'VIP Mensal', 'Acesso total ao Espaço VIP por 30 dias.', 3490, 30, null, 1],
    ['plan_trimestral', 'VIP Trimestral', '90 dias de acesso. Economize no pacote.', 9990, 90, 'Mais escolhido', 2],
    ['plan_anual', 'VIP Anual', 'Um ano inteiro dentro do Espaço VIP.', 29990, 365, 'Melhor valor', 3],
  ];
  for (const p of plans) {
    run(
      'INSERT INTO plans (id, name, description, price_cents, days, badge, sort) VALUES (?, ?, ?, ?, ?, ?, ?)',
      ...p,
    );
  }
}

// Plano baratinho de 6 horas (primeiro da lista, o mais barato).
if (!get('SELECT id FROM plans WHERE id = ?', 'plan_fap')) {
  run(
    'INSERT INTO plans (id, name, description, price_cents, days, hours, badge, active, sort) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    'plan_fap', 'VIP Fap Rápido', '6 horas de acesso total, sem compromisso.', 990, 0, 6, 'Mais barato', 1, 0,
  );
}

// ---------------------------------------------------------- default settings
const defaults = {
  site_name: 'Henry VIP Space',
  site_tagline: 'O seu espaço privado com o Henry.',
  pix_key: '',
  pix_key_type: 'aleatoria',
  pix_name: 'HENRY LIMA',
  pix_city: 'SAO PAULO',
  pix_bank: 'FBAN',
  chat_greeting: 'Oi! Que bom ter você aqui no meu espaço. Me manda uma mensagem que eu respondo.',
  vip_banner: 'Conteúdo novo toda semana. Entra no espaço VIP e vem comigo.',
};
for (const [key, value] of Object.entries(defaults)) {
  if (getSetting(key) === null) setSetting(key, value);
}

module.exports = { db, get, all, run, uid, nowIso, getSetting, setSetting };
