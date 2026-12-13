'use strict';

const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const { get, run, uid, nowIso } = require('./db');
const config = require('./config');
const sync = require('./supabase-sync');

const COOKIE = 'hv_session';
// Sessão longa: quem pagou continua logado sem precisar do código de novo.
const SESSION_DAYS = 180;

function hashPassword(password) {
  return bcrypt.hashSync(password, 10);
}
function checkPassword(password, hash) {
  return bcrypt.compareSync(password, hash);
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(value);
    } catch {
      out[key] = value;
    }
  }
  return out;
}

function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const created = new Date();
  const expires = new Date(created.getTime() + SESSION_DAYS * 86400_000);
  run(
    'INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
    token,
    userId,
    created.toISOString(),
    expires.toISOString(),
  );
  sync.syncSession(token).catch(() => {});
  return token;
}

function destroySession(token) {
  if (!token) return;
  run('DELETE FROM sessions WHERE token = ?', token);
  sync.deleteSession(token).catch(() => {});
}

function userFromSession(token) {
  if (!token) return null;
  const row = get(
    `SELECT u.*, s.expires_at AS session_expires
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token = ?`,
    token,
  );
  if (!row) return null;
  if (new Date(row.session_expires).getTime() < Date.now()) {
    destroySession(token);
    return null;
  }
  return row;
}

function setSessionCookie(res, token) {
  const maxAge = SESSION_DAYS * 86400;
  const secure = config.isProd ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`,
  );
}
function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

function attachUser(req, _res, next) {
  req.cookies = parseCookies(req);
  const token = req.cookies[COOKIE];
  req.sessionToken = token || null;
  req.user = token ? userFromSession(token) : null;
  next();
}

function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Faça login para continuar.' });
  next();
}
function requireAdmin(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Faça login para continuar.' });
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Acesso restrito.' });
  next();
}

function activeSubscription(userId) {
  return get(
    `SELECT * FROM subscriptions
      WHERE user_id = ? AND status = 'active' AND expires_at > ?
      ORDER BY expires_at DESC LIMIT 1`,
    userId,
    nowIso(),
  );
}

function isVip(user) {
  if (!user) return false;
  if (user.role === 'admin') return true;
  return Boolean(activeSubscription(user.id));
}

// ------------------------------------------------------------ rate limiting
const buckets = new Map();
function rateLimit(key, max = 10, windowMs = 60_000) {
  const now = Date.now();
  const bucket = buckets.get(key);
  if (!bucket || bucket.reset < now) {
    buckets.set(key, { count: 1, reset: now + windowMs });
    return true;
  }
  bucket.count += 1;
  return bucket.count <= max;
}

// cleanup
run('DELETE FROM sessions WHERE expires_at < ?', nowIso());
setInterval(() => {
  run('DELETE FROM sessions WHERE expires_at < ?', nowIso());
  const now = Date.now();
  for (const [key, bucket] of buckets) if (bucket.reset < now) buckets.delete(key);
}, 3600_000).unref();

function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    role: user.role,
    createdAt: user.created_at,
  };
}

module.exports = {
  COOKIE,
  uid,
  hashPassword,
  checkPassword,
  parseCookies,
  createSession,
  destroySession,
  userFromSession,
  setSessionCookie,
  clearSessionCookie,
  attachUser,
  requireAuth,
  requireAdmin,
  activeSubscription,
  isVip,
  rateLimit,
  publicUser,
};
