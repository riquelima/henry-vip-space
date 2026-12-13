'use strict';

// Sincronização opcional SQLite → Supabase (projeto Intelektus, tabelas hv_*).
// O SQLite continua sendo o banco operacional; o Supabase guarda uma cópia
// durável (sessões, usuários, assinaturas, pagamentos, push…) para sobreviver
// a reinstalações/redeploys. Sem SUPABASE_SERVICE_ROLE_KEY vira no-op.
//
// Config no .env:
//   SUPABASE_URL=https://<ref>.supabase.co
//   SUPABASE_SERVICE_ROLE_KEY=<service_role do projeto>

const config = require('./config');
const { get, all } = require('./db');

function supabaseConfig() {
  return {
    url: (process.env.SUPABASE_URL || '').replace(/\/+$/, ''),
    key: process.env.SUPABASE_SERVICE_ROLE_KEY || '',
  };
}

function isConfigured() {
  const { url, key } = supabaseConfig();
  return Boolean(url && key);
}

async function rest(method, table, query, body) {
  const { url, key } = supabaseConfig();
  if (!url || !key) return;
  const res = await fetch(`${url}/rest/v1/${table}${query ? `?${query}` : ''}`, {
    method,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=minimal',
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Supabase ${method} ${table} -> ${res.status} ${text.slice(0, 200)}`);
  }
}

function upsert(table, row, conflict = 'id') {
  if (!isConfigured() || !row) return Promise.resolve();
  return rest('POST', table, `on_conflict=${encodeURIComponent(conflict)}`, row).catch((error) => {
    console.warn(`[supabase-sync] ${table}:`, error.message);
  });
}

function remove(table, column, value) {
  if (!isConfigured()) return Promise.resolve();
  return rest('DELETE', table, `${column}=eq.${encodeURIComponent(value)}`).catch((error) => {
    console.warn(`[supabase-sync] DELETE ${table}:`, error.message);
  });
}

// ------------------------------------------------------------- mappers
const userRow = (u) =>
  u && {
    id: u.id,
    name: u.name,
    email: u.email,
    phone: u.phone || null,
    password_hash: u.password_hash,
    role: u.role,
    created_at: u.created_at,
  };

const sessionRow = (s) =>
  s && {
    token: s.token,
    user_id: s.user_id,
    created_at: s.created_at,
    expires_at: s.expires_at,
  };

const planRow = (p) =>
  p && {
    id: p.id,
    name: p.name,
    description: p.description || null,
    price_cents: p.price_cents,
    days: p.days,
    badge: p.badge || null,
    active: p.active,
    sort: p.sort,
  };

const subscriptionRow = (s) =>
  s && {
    id: s.id,
    user_id: s.user_id,
    plan_id: s.plan_id || null,
    status: s.status,
    started_at: s.started_at,
    expires_at: s.expires_at,
    created_at: s.created_at,
  };

const paymentRow = (p) =>
  p && {
    id: p.id,
    user_id: p.user_id || null,
    plan_id: p.plan_id,
    subscription_id: p.subscription_id || null,
    txid: p.txid,
    amount_cents: p.amount_cents,
    status: p.status,
    pix_payload: p.pix_payload,
    provider: p.provider || 'static',
    payer_name: p.payer_name || null,
    created_at: p.created_at,
    expires_at: p.expires_at,
    paid_at: p.paid_at || null,
  };

const mediaRow = (m) =>
  m && {
    id: m.id,
    type: m.type,
    title: m.title,
    description: m.description || null,
    file_path: m.file_path,
    poster_path: m.poster_path || null,
    mime: m.mime || null,
    size: m.size || 0,
    duration: m.duration || 0,
    visibility: m.visibility,
    status: m.status,
    sort: m.sort,
    created_at: m.created_at,
  };

const messageRow = (m) =>
  m && {
    id: m.id,
    user_id: m.user_id,
    sender: m.sender,
    body: m.body,
    created_at: m.created_at,
    read_at: m.read_at || null,
  };

const notificationRow = (n) =>
  n && {
    id: n.id,
    user_id: n.user_id || null,
    title: n.title,
    body: n.body,
    created_at: n.created_at,
  };

const pushRow = (p) =>
  p && {
    id: p.id,
    user_id: p.user_id,
    endpoint: p.endpoint,
    p256dh: p.p256dh,
    auth: p.auth,
    created_at: p.created_at,
  };

const syncUser = (userOrId) => {
  const user = typeof userOrId === 'string' ? get('SELECT * FROM users WHERE id = ?', userOrId) : userOrId;
  return upsert('hv_users', userRow(user));
};
const syncSession = async (token) => {
  const s = token ? get('SELECT * FROM sessions WHERE token = ?', token) : null;
  if (!s) return;
  await syncUser(s.user_id).catch(() => {});
  await upsert('hv_sessions', sessionRow(s), 'token');
};
const deleteSession = (token) => (token ? remove('hv_sessions', 'token', token) : Promise.resolve());
const syncPlan = (planOrId) => {
  const p = typeof planOrId === 'string' ? get('SELECT * FROM plans WHERE id = ?', planOrId) : planOrId;
  return upsert('hv_plans', planRow(p));
};
const syncSubscription = async (subOrId) => {
  const s = typeof subOrId === 'string' ? get('SELECT * FROM subscriptions WHERE id = ?', subOrId) : subOrId;
  if (!s) return;
  await syncUser(s.user_id).catch(() => {});
  if (s.plan_id) await syncPlan(s.plan_id).catch(() => {});
  await upsert('hv_subscriptions', subscriptionRow(s));
};
const syncPayment = async (payOrId) => {
  const p = typeof payOrId === 'string' ? get('SELECT * FROM payments WHERE id = ?', payOrId) : payOrId;
  if (!p) return;
  if (p.user_id) await syncUser(p.user_id).catch(() => {});
  if (p.plan_id) await syncPlan(p.plan_id).catch(() => {});
  await upsert('hv_payments', paymentRow(p));
};
const syncMedia = (mediaOrId) => {
  const m = typeof mediaOrId === 'string' ? get('SELECT * FROM media WHERE id = ?', mediaOrId) : mediaOrId;
  return upsert('hv_media', mediaRow(m));
};
const deleteMedia = (id) => remove('hv_media', 'id', id);
const syncMessage = async (msgOrId) => {
  const m = typeof msgOrId === 'string' ? get('SELECT * FROM messages WHERE id = ?', msgOrId) : msgOrId;
  if (!m) return;
  await syncUser(m.user_id).catch(() => {});
  await upsert('hv_messages', messageRow(m));
};
const syncNotification = async (nOrId) => {
  const n = typeof nOrId === 'string' ? get('SELECT * FROM notifications WHERE id = ?', nOrId) : nOrId;
  if (!n) return;
  if (n.user_id) await syncUser(n.user_id).catch(() => {});
  await upsert('hv_notifications', notificationRow(n));
};
const syncPush = async (pushOrId) => {
  const p =
    typeof pushOrId === 'string'
      ? get('SELECT * FROM push_subscriptions WHERE id = ?', pushOrId)
      : pushOrId;
  if (!p) return;
  await syncUser(p.user_id).catch(() => {});
  await upsert('hv_push_subscriptions', pushRow(p));
};
const deletePushByEndpoint = (endpoint) => remove('hv_push_subscriptions', 'endpoint', endpoint);
const syncSetting = (key, value) =>
  key === 'vapid_private'
    ? Promise.resolve()
    : upsert('hv_settings', { key, value: value == null ? null : String(value) }, 'key');

// Sobe o estado atual (boot): usuários, planos, assinaturas, pagamentos,
// mídia (metadados), mensagens, avisos, push e settings não-secretos.
async function syncBootstrap() {
  if (!isConfigured()) return { skipped: true };
  // Fase 1: usuários e planos (base das FKs). Fase 2: dependentes.
  const base = [];
  for (const u of all('SELECT * FROM users')) base.push(upsert('hv_users', userRow(u)));
  for (const p of all('SELECT * FROM plans')) base.push(upsert('hv_plans', planRow(p)));
  await Promise.allSettled(base);

  const jobs = [];
  for (const s of all('SELECT * FROM subscriptions')) jobs.push(upsert('hv_subscriptions', subscriptionRow(s)));
  for (const p of all('SELECT * FROM payments WHERE status IN (\'pending\',\'paid\')')) {
    jobs.push(upsert('hv_payments', paymentRow(p)));
  }
  for (const m of all('SELECT * FROM media ORDER BY created_at DESC LIMIT 500')) {
    jobs.push(upsert('hv_media', mediaRow(m)));
  }
  for (const m of all('SELECT * FROM messages ORDER BY created_at DESC LIMIT 1000')) {
    jobs.push(upsert('hv_messages', messageRow(m)));
  }
  for (const n of all('SELECT * FROM notifications ORDER BY created_at DESC LIMIT 200')) {
    jobs.push(upsert('hv_notifications', notificationRow(n)));
  }
  for (const p of all('SELECT * FROM push_subscriptions')) {
    jobs.push(upsert('hv_push_subscriptions', pushRow(p)));
  }
  for (const s of all("SELECT * FROM settings WHERE key != 'vapid_private'")) {
    jobs.push(upsert('hv_settings', { key: s.key, value: s.value }, 'key'));
  }
  for (const s of all('SELECT * FROM sessions')) {
    jobs.push(upsert('hv_sessions', sessionRow(s), 'token'));
  }
  await Promise.allSettled(jobs);
  return { jobs: base.length + jobs.length };
}

module.exports = {
  isConfigured,
  upsert,
  remove,
  syncUser,
  syncSession,
  deleteSession,
  syncPlan,
  syncSubscription,
  syncPayment,
  syncMedia,
  deleteMedia,
  syncMessage,
  syncNotification,
  syncPush,
  deletePushByEndpoint,
  syncSetting,
  syncBootstrap,
  mappers: { userRow, sessionRow, planRow, subscriptionRow, paymentRow, mediaRow, messageRow, notificationRow, pushRow },
};
