'use strict';

const webpush = require('web-push');
const { get, all, run, uid, nowIso, getSetting, setSetting } = require('./db');
const { activeSubscription } = require('./auth');
const sync = require('./supabase-sync');

let publicKey = '';

function init() {
  // VAPID por env (VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY) tem precedência: assim
  // o par sobrevive a instâncias frias sem invalidar as inscrições push.
  let pub = process.env.VAPID_PUBLIC_KEY || getSetting('vapid_public');
  let priv = process.env.VAPID_PRIVATE_KEY || getSetting('vapid_private');
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    setSetting('vapid_public', pub);
    setSetting('vapid_private', priv);
  }
  // Troca única de canal (flag PUSH_CHANNEL_SWITCH=1 no .env): invalida as
  // inscrições antigas e gera um par VAPID novo. O marcador evita regenerar
  // a cada boot mesmo com a flag ainda presente.
  if (process.env.PUSH_CHANNEL_SWITCH === '1' && getSetting('vapid_channel_switched') !== '1') {
    for (const row of all('SELECT endpoint FROM push_subscriptions')) {
      sync.deletePushByEndpoint(row.endpoint).catch(() => {});
    }
    run('DELETE FROM push_subscriptions');
    const keys = webpush.generateVAPIDKeys();
    pub = keys.publicKey;
    priv = keys.privateKey;
    setSetting('vapid_public', pub);
    setSetting('vapid_private', priv);
    setSetting('vapid_channel_switched', '1');
    process.env.VAPID_PUBLIC_KEY = pub;
    process.env.VAPID_PRIVATE_KEY = priv;
  }
  if (!pub || !priv) {
    const keys = webpush.generateVAPIDKeys();
    pub = keys.publicKey;
    priv = keys.privateKey;
    setSetting('vapid_public', pub);
    setSetting('vapid_private', priv);
  }
  publicKey = pub;
  webpush.setVapidDetails('mailto:contato@henryvip.space', pub, priv);
  return pub;
}

function saveSubscription(userId, sub) {
  if (!sub || !sub.endpoint || !sub.keys || !sub.keys.p256dh || !sub.keys.auth) {
    throw Object.assign(new Error('Inscrição de notificação inválida.'), { status: 400 });
  }
  run(
    `INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, created_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth`,
    uid('psh_'),
    userId,
    sub.endpoint,
    sub.keys.p256dh,
    sub.keys.auth,
    nowIso(),
  );
  const row = get('SELECT * FROM push_subscriptions WHERE endpoint = ?', sub.endpoint);
  if (row) sync.syncPush(row).catch(() => {});
}

function removeSubscription(endpoint) {
  run('DELETE FROM push_subscriptions WHERE endpoint = ?', endpoint);
  sync.deletePushByEndpoint(endpoint).catch(() => {});
}

function unreadCount(userId) {
  try {
    return get(
      "SELECT COUNT(*) AS n FROM messages WHERE user_id = ? AND sender = 'admin' AND read_at IS NULL",
      userId,
    ).n;
  } catch {
    return 0;
  }
}

async function sendToSubscription(row, payload) {
  try {
    const body = payload.badgeCount === undefined ? { ...payload, badgeCount: unreadCount(row.user_id) } : payload;
    await webpush.sendNotification(
      { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
      JSON.stringify(body),
      { TTL: 60 * 60 * 24 },
    );
    return true;
  } catch (error) {
    if (error.statusCode === 404 || error.statusCode === 410) {
      removeSubscription(row.endpoint);
    }
    return false;
  }
}

async function sendToUser(userId, payload) {
  const rows = all('SELECT * FROM push_subscriptions WHERE user_id = ?', userId);
  let sent = 0;
  for (const row of rows) if (await sendToSubscription(row, payload)) sent++;
  return sent;
}

async function sendToAll(payload, audience = 'all') {
  let rows;
  if (audience === 'subscribers') {
    rows = all(
      `SELECT DISTINCT p.* FROM push_subscriptions p
        JOIN subscriptions s ON s.user_id = p.user_id
       WHERE s.status = 'active' AND s.expires_at > ?`,
      nowIso(),
    );
  } else {
    rows = all('SELECT * FROM push_subscriptions');
  }
  let sent = 0;
  for (const row of rows) if (await sendToSubscription(row, payload)) sent++;
  return sent;
}

function subscriberCount() {
  return get('SELECT COUNT(*) AS n FROM push_subscriptions').n;
}

function activeSubscriberPushCount() {
  return get(
    `SELECT COUNT(DISTINCT p.user_id) AS n FROM push_subscriptions p
      JOIN subscriptions s ON s.user_id = p.user_id
     WHERE s.status = 'active' AND s.expires_at > ?`,
    nowIso(),
  ).n;
}

module.exports = {
  init,
  getPublicKey: () => publicKey,
  saveSubscription,
  removeSubscription,
  sendToUser,
  sendToAll,
  subscriberCount,
  activeSubscriberPushCount,
};
