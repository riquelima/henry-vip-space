'use strict';

const crypto = require('node:crypto');
const QRCode = require('qrcode');
const { get, run, db, uid, nowIso, getSetting } = require('./db');
const { hashPassword } = require('./auth');
const efi = require('./efi');
const sync = require('./supabase-sync');
const config = require('./config');

// ------------------------------------------------------------------ BR Code
function emv(id, value) {
  const len = String(value.length).padStart(2, '0');
  return `${id}${len}${value}`;
}

function sanitize(text, max) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9 .,\-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase()
    .slice(0, max);
}

function crc16(payload) {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function buildPixPayload({ key, name, city, amountCents, txid }) {
  const merchantAccount = emv('00', 'br.gov.bcb.pix') + emv('01', String(key).trim());
  const amount = (Number(amountCents) / 100).toFixed(2);
  let payload = '';
  payload += emv('00', '01');
  payload += emv('26', merchantAccount);
  payload += emv('52', '0000');
  payload += emv('53', '986');
  payload += emv('54', amount);
  payload += emv('58', 'BR');
  payload += emv('59', sanitize(name || 'HENRY LIMA', 25));
  payload += emv('60', sanitize(city || 'SAO PAULO', 15));
  payload += emv('62', emv('05', sanitize(txid || '***', 25)));
  payload += '6304';
  return payload + crc16(payload);
}

function newTxid() {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let out = 'HV';
  for (let i = 0; i < 18; i++) out += alphabet[crypto.randomInt(alphabet.length)];
  return out;
}

async function qrDataUrl(payload) {
  return QRCode.toDataURL(payload, {
    errorCorrectionLevel: 'M',
    margin: 1,
    width: 640,
    color: { dark: '#0b0a0d', light: '#ffffff' },
  });
}

// ---------------------------------------------------------------- payments
// Fluxo principal (sem cadastro): userId pode ser null (visitante).
// A conta é criada em confirmPayment(), quando o Pix é identificado.
async function createPayment(userId, planId) {
  const plan = get('SELECT * FROM plans WHERE id = ? AND active = 1', planId);
  if (!plan) throw Object.assign(new Error('Plano indisponível.'), { status: 400 });

  const id = uid('pay_');
  const created = new Date();
  const expiresMinutes = 15;
  const expires = new Date(created.getTime() + expiresMinutes * 60_000);
  let txid;
  let payload;
  let provider = 'static';

  if (efi.isEfiConfigured()) {
    provider = 'efi';
    try {
      const client = efi.getEfiClient();
      const charge = await client.createImmediateCharge({
        amountCents: plan.price_cents,
        description: `Henry VIP ${plan.name}`,
        expirationSeconds: expiresMinutes * 60,
      });
      txid = String(charge?.txid || '');
      payload = charge?.pixCopiaECola ? String(charge.pixCopiaECola) : '';
      if (!txid) throw new Error('Cobrança Efí sem txid');
      if (!payload) {
        const detail = await client.getCharge(txid);
        payload = String(detail?.pixCopiaECola || '');
      }
      if (!payload) throw new Error('Cobrança Efí sem código Pix');
    } catch (error) {
      console.error('[pix:efi] falha ao criar cobrança:', error?.message || error);
      throw Object.assign(
        new Error('Não foi possível gerar o Pix agora. Tente de novo em instantes.'),
        { status: 502, cause: error },
      );
    }
  } else {
    const key = getSetting('pix_key', '');
    if (!key) {
      throw Object.assign(
        new Error('A chave Pix ainda não foi configurada. Fale com o Henry.'),
        { status: 503 },
      );
    }
    txid = newTxid();
    payload = buildPixPayload({
      key,
      name: getSetting('pix_name', 'HENRY LIMA'),
      city: getSetting('pix_city', 'SAO PAULO'),
      amountCents: plan.price_cents,
      txid,
    });
  }

  run(
    `INSERT INTO payments (id, user_id, plan_id, txid, amount_cents, status, pix_payload, provider, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)`,
    id,
    userId || null,
    plan.id,
    txid,
    plan.price_cents,
    payload,
    provider,
    created.toISOString(),
    expires.toISOString(),
  );
  sync.syncPayment(id).catch(() => {});

  return {
    id,
    txid,
    plan,
    amountCents: plan.price_cents,
    payload,
    provider,
    qr: await qrDataUrl(payload),
    expiresAt: expires.toISOString(),
  };
}

function getPaymentByTxid(txid) {
  return get('SELECT * FROM payments WHERE txid = ?', String(txid || '').trim());
}

// Local primeiro; se a instância fria não conhece a cobrança, restaura do
// espelho (hv_payments) e tenta de novo. Essencial p/ webhook/polling.
async function getPaymentByTxidAsync(txid) {
  const raw = String(txid || '').trim();
  const variants = [...new Set([raw, raw.toLowerCase(), raw.toUpperCase()])].filter(Boolean);
  for (const v of variants) {
    const hit = getPaymentByTxid(v);
    if (hit) return hit;
  }
  for (const v of variants) {
    try {
      await sync.restorePayment(v);
    } catch {}
    const hit = getPaymentByTxid(v);
    if (hit) return hit;
  }
  return null;
}

function accessEmailForTxid(txid) {
  const suffix = String(txid || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(-12) || 'pix';
  return `acesso+${suffix}@acesso.henryvip.space`;
}

function createUserFromPayment(payment, payerName) {
  const name = String(payerName || '').trim().slice(0, 60) || 'Assinante VIP';
  let email = accessEmailForTxid(payment.txid);
  let n = 0;
  while (get('SELECT id FROM users WHERE email = ?', email)) {
    n += 1;
    email = accessEmailForTxid(payment.txid) + n;
  }
  const userId = uid('usr_');
  run(
    'INSERT INTO users (id, name, email, phone, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    userId,
    name,
    email,
    null,
    hashPassword(crypto.randomBytes(32).toString('hex')),
    'user',
    nowIso(),
  );
  return userId;
}

// Pix pago que ficou sem conta/assinatura (instâncias antigas e efêmeras não
// espelhavam a tempo): recria conta e assinatura a partir do próprio pagamento.
// Idempotente: se o pagamento já tem dono, devolve o que existe.
async function repairPaidPayment(payment) {
  if (!payment || payment.status !== 'paid') return null;
  const fresh = get('SELECT * FROM payments WHERE id = ?', payment.id);
  if (!fresh) return null;
  if (fresh.user_id) return { userId: fresh.user_id, subscriptionId: fresh.subscription_id || null };

  const plan = get('SELECT * FROM plans WHERE id = ?', fresh.plan_id);
  const days = plan ? plan.days : 30;
  const hours = plan ? Number(plan.hours || 0) : 0;
  const start = new Date(fresh.paid_at || fresh.created_at || nowIso());
  const expires = new Date(start.getTime() + days * 86400_000 + hours * 3600_000);
  const userId = createUserFromPayment(fresh, fresh.payer_name || '');
  const subId = uid('sub_');
  run(
    `INSERT INTO subscriptions (id, user_id, plan_id, status, started_at, expires_at, created_at)
     VALUES (?, ?, ?, 'active', ?, ?, ?)`,
    subId,
    userId,
    fresh.plan_id,
    start.toISOString(),
    expires.toISOString(),
    nowIso(),
  );
  run('UPDATE payments SET user_id = ?, subscription_id = ? WHERE id = ?', userId, subId, fresh.id);
  await Promise.allSettled([
    sync.syncUser(userId),
    sync.syncSubscription(subId),
    sync.syncPayment(fresh.id),
  ]);
  return { userId, subscriptionId: subId };
}

async function confirmPayment(paymentId, source = 'admin', payer = {}) {
  const payment = get('SELECT * FROM payments WHERE id = ?', paymentId);
  if (!payment) throw Object.assign(new Error('Pagamento não encontrado.'), { status: 404 });
  if (payment.status === 'paid') {
    return { alreadyPaid: true, payment, userId: payment.user_id };
  }

  const plan = get('SELECT * FROM plans WHERE id = ?', payment.plan_id);
  const days = plan ? plan.days : 30;
  const hours = plan ? Number(plan.hours || 0) : 0;

  db.exec('BEGIN IMMEDIATE');
  try {
    const fresh = get('SELECT * FROM payments WHERE id = ?', paymentId);
    if (fresh.status === 'paid') {
      db.exec('ROLLBACK');
      return { alreadyPaid: true, payment: fresh, userId: fresh.user_id };
    }

    // Checkout sem cadastro: a conta nasce aqui, após o Pix identificado.
    let userId = fresh.user_id;
    if (!userId) {
      userId = createUserFromPayment(fresh, payer?.name || fresh.payer_name || '');
    }

    const payerName = String(payer?.name || '').trim().slice(0, 60);
    if (payerName && !fresh.payer_name) {
      run('UPDATE payments SET payer_name = ? WHERE id = ?', payerName, fresh.id);
    }
    // Nome do pagador do Pix também preenche a conta quando o nome dela ainda
    // é o genérico do checkout sem cadastro (nunca sobrescreve nome escolhido).
    if (payerName) {
      const owner = get('SELECT name FROM users WHERE id = ?', userId);
      if (owner && (!owner.name || owner.name === 'Assinante VIP')) {
        run('UPDATE users SET name = ? WHERE id = ?', payerName, userId);
        sync.syncUser(userId).catch(() => {});
      }
    }

    const current = get(
      `SELECT * FROM subscriptions WHERE user_id = ? AND status = 'active' AND expires_at > ?
        ORDER BY expires_at DESC LIMIT 1`,
      userId,
      nowIso(),
    );
    const base = current ? new Date(current.expires_at) : new Date();
    const expires = new Date(base.getTime() + days * 86400_000 + hours * 3600_000);
    const subId = uid('sub_');

    run(
      `INSERT INTO subscriptions (id, user_id, plan_id, status, started_at, expires_at, created_at)
       VALUES (?, ?, ?, 'active', ?, ?, ?)`,
      subId,
      userId,
      fresh.plan_id,
      nowIso(),
      expires.toISOString(),
      nowIso(),
    );
    run(
      "UPDATE payments SET status = 'paid', paid_at = ?, subscription_id = ?, user_id = ? WHERE id = ?",
      nowIso(),
      subId,
      userId,
      paymentId,
    );
    const ntfId = uid('ntf_');
    run(
      "INSERT INTO notifications (id, user_id, title, body, created_at) VALUES (?, ?, ?, ?, ?)",
      ntfId,
      userId,
      'Assinatura ativada',
      `Seu acesso VIP está liberado até ${expires.toLocaleDateString('pt-BR')}.`,
      nowIso(),
    );
    db.exec('COMMIT');
    // Aguarda o espelho antes de responder: em serverless a instância pode
    // congelar logo após a resposta e sync solto se perderia (sessão seguinte
    // numa instância fria não restauraria e o usuário cairia no login).
    await Promise.allSettled([
      sync.syncUser(userId),
      sync.syncPayment(paymentId),
      sync.syncSubscription(subId),
      sync.syncNotification(ntfId),
    ]);
    // Novo assinante: push para o admin (se ele tiver notificações ativas).
    try {
      const push = require('./push');
      push
        .sendToUser(config.adminUserId, {
          title: 'Novo assinante no Espaço VIP',
          body: `${payerName || 'Novo assinante'} assinou ${plan ? plan.name : 'o VIP'}.`,
          url: '/admin',
          tag: 'novo-assinante',
        })
        .catch(() => {});
    } catch {}
    return {
      payment: get('SELECT * FROM payments WHERE id = ?', paymentId),
      subscriptionId: subId,
      userId,
      source,
    };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

// Consulta a Efí (usado no polling da tela do Pix como reforço ao webhook).
const lastEfiCheck = new Map();
async function refreshPaymentFromEfi(payment) {
  if (!payment || payment.provider !== 'efi' || payment.status !== 'pending') return false;
  if (!efi.isEfiConfigured()) return false;

  const now = Date.now();
  const last = lastEfiCheck.get(payment.txid) || 0;
  if (now - last < 4000) return false;
  lastEfiCheck.set(payment.txid, now);

  try {
    const charge = await efi.getEfiClient().getCharge(payment.txid);
    const info = efi.paidChargeInfo(charge, '');
    if (!info.paid) return false;
    if (info.valorCents > 0 && info.valorCents !== payment.amount_cents) return false;
    await confirmPayment(payment.id, 'efi-poll', { name: info.payerName });
    return true;
  } catch {
    return false;
  }
}

function expireStalePayments() {
  run("UPDATE payments SET status = 'expired' WHERE status = 'pending' AND expires_at < ?", nowIso());
}

function paymentSummary(payment) {
  if (!payment) return null;
  const plan = get('SELECT * FROM plans WHERE id = ?', payment.plan_id);
  return {
    id: payment.id,
    txid: payment.txid,
    amountCents: payment.amount_cents,
    status: payment.status,
    provider: payment.provider || 'static',
    pixPayload: payment.pix_payload,
    createdAt: payment.created_at,
    expiresAt: payment.expires_at,
    paidAt: payment.paid_at,
    plan: plan ? { id: plan.id, name: plan.name, days: plan.days, hours: plan.hours || 0 } : null,
  };
}

module.exports = {
  buildPixPayload,
  crc16,
  newTxid,
  qrDataUrl,
  createPayment,
  getPaymentByTxid,
  getPaymentByTxidAsync,
  confirmPayment,
  repairPaidPayment,
  refreshPaymentFromEfi,
  expireStalePayments,
  paymentSummary,
  accessEmailForTxid,
};
