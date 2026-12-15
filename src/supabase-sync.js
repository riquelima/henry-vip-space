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
const { get, all, run } = require('./db');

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
    hours: p.hours || 0,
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
    preview_path: m.preview_path || null,
    blur_path: m.blur_path || null,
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
const syncFavorite = (userId, mediaId, favorited) => {
  if (!isConfigured() || !userId || !mediaId) return Promise.resolve();
  if (favorited) {
    return upsert('hv_favorites', { user_id: userId, media_id: mediaId, created_at: new Date().toISOString() }, 'user_id,media_id');
  }
  const { url, key } = supabaseConfig();
  return fetch(
    `${url}/rest/v1/hv_favorites?user_id=eq.${encodeURIComponent(userId)}&media_id=eq.${encodeURIComponent(mediaId)}`,
    { method: 'DELETE', headers: { apikey: key, Authorization: `Bearer ${key}` } },
  ).catch(() => {});
};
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

// ------------------------------------------------- restauração de sessão
// Numa instância fria (Vercel), o SQLite local está vazio: a sessão do cookie
// não é encontrada localmente. Aqui buscamos a sessão espelhada no Supabase
// e restauramos usuário + planos + assinaturas + mídia (arquivos no R2),
// pra o usuário continuar logado como se nada tivesse acontecido.
async function restGet(table, query, timeoutMs = 4000) {
  const { url, key } = supabaseConfig();
  if (!url || !key) return null;
  const res = await fetch(`${url}/rest/v1/${table}${query ? `?${query}` : ''}`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) return null;
  return res.json();
}

async function restoreSession(token) {
  if (!isConfigured() || !token) return false;
  try {
    const sessions = await restGet(
      'hv_sessions',
      `token=eq.${encodeURIComponent(token)}&select=token,user_id,created_at,expires_at`,
    );
    const s = Array.isArray(sessions) ? sessions[0] : null;
    if (!s || new Date(s.expires_at).getTime() <= Date.now()) return false;

    const users = await restGet('hv_users', `id=eq.${encodeURIComponent(s.user_id)}&select=*`);
    const u = Array.isArray(users) ? users[0] : null;
    if (!u) return false;

    let localUser =
      get('SELECT * FROM users WHERE id = ?', u.id) || get('SELECT * FROM users WHERE email = ?', u.email);
    if (!localUser) {
      run(
        'INSERT INTO users (id, name, email, phone, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        u.id, u.name, u.email, u.phone || null, u.password_hash, u.role, u.created_at,
      );
      localUser = u;
    }
    const localUserId = localUser.id;

    const [plans, subs, media, pushRows, msgRows, favRows] = await Promise.all([
      restGet('hv_plans', 'select=*'),
      restGet('hv_subscriptions', `user_id=eq.${encodeURIComponent(u.id)}&select=*`),
      restGet('hv_media', 'select=*&order=created_at.desc&limit=500'),
      restGet('hv_push_subscriptions', `user_id=eq.${encodeURIComponent(u.id)}&select=*`),
      restGet('hv_messages', `user_id=eq.${encodeURIComponent(u.id)}&select=*&order=created_at.desc&limit=500`),
      restGet('hv_favorites', `user_id=eq.${encodeURIComponent(u.id)}&select=*`),
    ]);

    for (const p of plans || []) {
      run(
        `INSERT OR IGNORE INTO plans (id, name, description, price_cents, days, hours, badge, active, sort)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        p.id, p.name, p.description, p.price_cents, p.days, p.hours || 0, p.badge, p.active, p.sort,
      );
    }
    for (const sub of subs || []) {
      run(
        `INSERT OR IGNORE INTO subscriptions (id, user_id, plan_id, status, started_at, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        sub.id, localUserId, sub.plan_id, sub.status, sub.started_at, sub.expires_at, sub.created_at,
      );
    }
    for (const m of media || []) {
      run(
        `INSERT OR IGNORE INTO media (id, type, title, description, file_path, poster_path, preview_path, blur_path, mime, size, duration, visibility, status, sort, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        m.id, m.type, m.title, m.description, m.file_path, m.poster_path, m.preview_path || null, m.blur_path || null, m.mime, m.size, m.duration, m.visibility, m.status, m.sort, m.created_at,
      );
    }
    // Sem isto, /api/me diz hasPush=false numa instância fria e o banner de
    // notificações volta a aparecer pra quem já ativou o push.
    for (const ps of pushRows || []) {
      try {
        run(
          `INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, created_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth`,
          ps.id, localUserId, ps.endpoint, ps.p256dh, ps.auth, ps.created_at,
        );
      } catch {}
    }
    // Histórico do chat não se perde numa instância fria.
    for (const msg of msgRows || []) {
      try {
        run(
          'INSERT OR IGNORE INTO messages (id, user_id, sender, body, created_at, read_at) VALUES (?, ?, ?, ?, ?, ?)',
          msg.id, localUserId, msg.sender, msg.body, msg.created_at, msg.read_at || null,
        );
      } catch {}
    }
    for (const fav of favRows || []) {
      try {
        run(
          'INSERT OR IGNORE INTO favorites (user_id, media_id, created_at) VALUES (?, ?, ?)',
          localUserId, fav.media_id, fav.created_at,
        );
      } catch {}
    }
    run(
      'INSERT OR IGNORE INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
      token, localUserId, s.created_at, s.expires_at,
    );
    return true;
  } catch {
    return false;
  }
}

// ------------------------------------------------- pull público (instância fria)
// Sem isso, visitante anônimo numa instância fria da Vercel veria a home e o
// palco vazios (o SQLite local nasce só com seeds). Puxa planos + mídias do
// Supabase uma única vez por processo; attachUser aguarda na 1ª requisição.
let pullPromise = null;

async function pullPublic() {
  if (!isConfigured()) return false;
  try {
    const [plans, media] = await Promise.all([
      restGet('hv_plans', 'select=*'),
      restGet('hv_media', 'select=*&order=created_at.desc&limit=500'),
    ]);
    for (const p of plans || []) {
      run(
        `INSERT OR IGNORE INTO plans (id, name, description, price_cents, days, hours, badge, active, sort)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        p.id, p.name, p.description, p.price_cents, p.days, p.hours || 0, p.badge, p.active, p.sort,
      );
    }
    for (const m of media || []) {
      run(
        `INSERT OR IGNORE INTO media (id, type, title, description, file_path, poster_path, preview_path, blur_path, mime, size, duration, visibility, status, sort, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        m.id, m.type, m.title, m.description, m.file_path, m.poster_path, m.preview_path || null, m.blur_path || null, m.mime, m.size, m.duration, m.visibility, m.status, m.sort, m.created_at,
      );
    }
    return true;
  } catch {
    return false;
  }
}

function ensurePulled() {
  if (!pullPromise) pullPromise = pullPublic().catch(() => false);
  return pullPromise;
}

// ------------------------------------------------- restauração de cobrança
// Numa instância fria, o SQLite local não tem o pagamento recém-criado em
// outra instância: webhook/polling recebiam 404 e a identificação automática
// do Pix morria. Aqui a cobrança (e plano/usuário dela) volta do espelho
// hv_payments antes de qualquer decisão — a confirmação continua relendo
// a cobrança na Efí, nunca confia só no espelho.
async function restorePayment(txid) {
  if (!isConfigured() || !txid) return false;
  try {
    const rows = await restGet('hv_payments', `txid=eq.${encodeURIComponent(txid)}&select=*`);
    const p = Array.isArray(rows) ? rows[0] : null;
    if (!p) return false;

    if (p.plan_id && !get('SELECT id FROM plans WHERE id = ?', p.plan_id)) {
      const plans = await restGet('hv_plans', `id=eq.${encodeURIComponent(p.plan_id)}&select=*`);
      const pl = Array.isArray(plans) ? plans[0] : null;
      if (pl) {
        run(
          `INSERT OR IGNORE INTO plans (id, name, description, price_cents, days, hours, badge, active, sort)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          pl.id, pl.name, pl.description, pl.price_cents, pl.days, pl.hours || 0, pl.badge, pl.active, pl.sort,
        );
      }
    }

    let localUserId = null;
    if (p.user_id) {
      const localById = get('SELECT * FROM users WHERE id = ?', p.user_id);
      if (localById) {
        localUserId = localById.id;
      } else {
        const users = await restGet('hv_users', `id=eq.${encodeURIComponent(p.user_id)}&select=*`);
        const u = Array.isArray(users) ? users[0] : null;
        if (u) {
          const localByEmail = get('SELECT * FROM users WHERE email = ?', u.email);
          if (localByEmail) {
            localUserId = localByEmail.id;
          } else {
            run(
              'INSERT INTO users (id, name, email, phone, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
              u.id, u.name, u.email, u.phone || null, u.password_hash, u.role, u.created_at,
            );
            localUserId = u.id;
          }
        }
      }
    }

    run(
      `INSERT OR IGNORE INTO payments (id, user_id, plan_id, subscription_id, txid, amount_cents, status, pix_payload, provider, payer_name, created_at, expires_at, paid_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      p.id, localUserId, p.plan_id, p.subscription_id || null, p.txid, p.amount_cents, p.status,
      p.pix_payload, p.provider || 'static', p.payer_name || null, p.created_at, p.expires_at, p.paid_at || null,
    );
    return true;
  } catch {
    return false;
  }
}

// Código de acesso (txid do Pix pago) mais recente do usuário. Local primeiro;
// numa instância fria busca no espelho hv_payments.
async function latestPaidTxid(userId) {
  if (!userId) return null;
  const local = get(
    "SELECT txid FROM payments WHERE user_id = ? AND status = 'paid' ORDER BY paid_at DESC, created_at DESC LIMIT 1",
    userId,
  );
  if (local) return local.txid;
  if (!isConfigured()) return null;
  try {
    const rows = await restGet(
      'hv_payments',
      `user_id=eq.${encodeURIComponent(userId)}&status=eq.paid&select=txid&order=paid_at.desc.nullslast,created_at.desc&limit=1`,
    );
    return Array.isArray(rows) && rows[0] ? rows[0].txid : null;
  } catch {
    return null;
  }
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
  syncFavorite,
  syncSetting,
  syncBootstrap,
  restoreSession,
  // Painel admin: consultas com folga maior de tempo.
  fetchMirror: (table, query) => restGet(table, query, 8000),
  pullPublic,
  ensurePulled,
  latestPaidTxid,
  restorePayment,
  mappers: { userRow, sessionRow, planRow, subscriptionRow, paymentRow, mediaRow, messageRow, notificationRow, pushRow },
};
