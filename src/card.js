'use strict';

// Checkout por cartão de crédito usando a API Cobranças da Efí.
// - Planos mensal/trimestral/anual: assinatura recorrente (interval em meses).
// - Planos curtos (7 dias, 6h): cobrança única no cartão.
// O cartão nunca passa pelo servidor: o navegador gera o payment_token com a
// biblioteca da Efí (public/vendor/payment-token-efi-umd.min.js).
// A ativação acontece pelas notificações da Efí (POST /api/efi/notification).

const crypto = require('node:crypto');
const { get, run, uid, nowIso, getSetting, setSetting } = require('./db');
const { hashPassword } = require('./auth');
const { isChargesConfigured, getChargesClient } = require('./efi-cobrancas');
const sync = require('./supabase-sync');
const config = require('./config');

const clean = (v, max) => String(v || '').trim().slice(0, max);
const digits = (v) => String(v || '').replace(/\D/g, '');

function notificationUrl() {
  return `${config.appUrl.replace(/\/$/, '')}/api/efi/notification`;
}

// Intervalo da recorrência em meses (0 = plano curto, cobrança única).
function planIntervalMonths(plan) {
  const days = Number(plan?.days || 0);
  if (days >= 365) return 12;
  if (days >= 90) return 3;
  if (days >= 28) return 1;
  return 0;
}

// Garante o plano de assinatura na Efí (cria uma vez e guarda o id).
async function ensureEfiPlan(plan) {
  const cacheKey = `efi_plan_${plan.id}`;
  const cached = getSetting(cacheKey, '');
  if (cached) return cached;
  const interval = planIntervalMonths(plan);
  if (!interval) return null;
  const client = getChargesClient();
  const name = `Henry VIP · ${plan.name}`;
  const existing = await client.listPlans({ name, limit: 10 }).catch(() => null);
  const items = existing?.items || existing?.data || existing?.plans || [];
  const found = Array.isArray(items) ? items.find((p) => p.name === name) : null;
  const efiPlan = found || (await client.createPlan({ name, interval, repeats: null }));
  const id = String(efiPlan?.plan_id || efiPlan?.id || (efiPlan?.data && (efiPlan.data.plan_id || efiPlan.data.id)) || '');
  if (!id) throw new Error('A Efí não retornou o id do plano de assinatura.');
  setSetting(cacheKey, id);
  return id;
}

function customerFrom(body) {
  return {
    name: clean(body?.name, 60),
    email: clean(body?.email, 90).toLowerCase(),
    cpf: digits(body?.cpf).slice(0, 11),
    phone_number: digits(body?.phone).slice(0, 11),
    birth: clean(body?.birth, 10),
  };
}

function validCustomer(c) {
  return Boolean(c.name && c.email && c.cpf.length === 11 && c.phone_number && /^\d{4}-\d{2}-\d{2}$/.test(c.birth));
}

// Conta do assinante: usa a logada, senão a existente pelo e-mail, senão cria.
function ensureCustomerAccount(customer, req, res) {
  let user = req.user || null;
  if (!user && customer.email) user = get('SELECT * FROM users WHERE email = ?', customer.email);
  if (!user) {
    const id = uid('usr_');
    run(
      'INSERT INTO users (id, name, email, phone, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      id,
      customer.name || 'Assinante VIP',
      customer.email,
      customer.phone_number || null,
      hashPassword(crypto.randomBytes(32).toString('hex')),
      'user',
      nowIso(),
    );
    user = get('SELECT * FROM users WHERE id = ?', id);
    sync.syncUser(id).catch(() => {});
  }
  void res;
  return user;
}

function planItems(plan) {
  return [{ name: `Acesso VIP · ${plan.name}`, amount: 1, value: Number(plan.price_cents) }];
}

// custom_id na Efí só aceita letras, números, "_" e "-" (sem "|").
const customIdFor = (userId, planId) => `${userId}_${planId}`.replace(/[^a-zA-Z0-9_-]/g, '');
function parseCustomId(customId) {
  const raw = String(customId || '');
  const idx = raw.lastIndexOf('_plan_');
  if (idx === -1) return { userId: '', planId: '' };
  return { userId: raw.slice(0, idx), planId: raw.slice(idx + 1) };
}

// Cria a cobrança/assinatura no cartão. Retorna { paymentId, txid }.
async function createCardPayment({ plan, customer, paymentToken, user }) {
  const client = getChargesClient();
  const customId = customIdFor(user.id, plan.id);
  const metadata = { notification_url: notificationUrl(), custom_id: customId };
  const interval = planIntervalMonths(plan);
  const paymentId = uid('pay_');
  let txid = '';
  let providerStatus = 'pending';

  if (interval) {
    const efiPlanId = await ensureEfiPlan(plan);
    const resp = await client.createSubscriptionOneStep(efiPlanId, {
      items: planItems(plan),
      metadata,
      payment: { credit_card: { payment_token: paymentToken, customer } },
    });
    const data = resp?.data || resp || {};
    txid = String(data.subscription_id || data.id || data.charge_id || '');
    if (!txid) throw new Error('A Efí não retornou o identificador da assinatura.');
    providerStatus = String(data.status || 'pending');
  } else {
    const resp = await client.chargeOneStep({
      items: planItems(plan),
      metadata,
      payment: { credit_card: { payment_token: paymentToken, customer, installments: 1 } },
    });
    const data = resp?.data || resp || {};
    txid = String(data.charge_id || data.code || data.id || '');
    if (!txid) throw new Error('A Efí não retornou o identificador da cobrança.');
    providerStatus = String(data.status || 'pending');
  }

  run(
    `INSERT INTO payments (id, user_id, plan_id, txid, amount_cents, status, pix_payload, provider, payer_name, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, 'pending', ?, 'efi-card', ?, ?, ?)`,
    paymentId,
    user.id,
    plan.id,
    txid,
    plan.price_cents,
    `cartao:${customId}`,
    customer.name || null,
    nowIso(),
    new Date(Date.now() + 2 * 3600_000).toISOString(),
  );
  sync.syncPayment(paymentId).catch(() => {});
  return { paymentId, txid, providerStatus };
}

// Notificação da Efí: consulta o token e ativa/renova o que foi pago.
async function handleNotification(notificationToken) {
  if (!isChargesConfigured()) return { ok: false, ignored: true };
  const client = getChargesClient();
  const payload = await client.getNotification(notificationToken);
  const events = payload?.data || payload?.notification || payload || [];
  const list = Array.isArray(events) ? events : [events];
  const processed = [];
  for (const event of list) {
    const chargeId = String(
      event?.identifiers?.charge_id || event?.charge_id || event?.id || '',
    );
    if (!chargeId) continue;
    const charge = await client.getCharge(chargeId).catch(() => null);
    const data = charge?.data || charge || {};
    const status = String(data.status || event?.status?.current || '').toLowerCase();
    if (!['paid', 'approved', 'settled'].includes(status)) {
      processed.push({ chargeId, ok: false, status });
      continue;
    }
    const customId = String(data.custom_id || '');
    const { userId, planId } = parseCustomId(customId);
    const plan = planId ? get('SELECT * FROM plans WHERE id = ?', planId) : null;
    const user = userId ? get('SELECT * FROM users WHERE id = ?', userId) : null;
    if (!plan || !user) {
      processed.push({ chargeId, ok: false, reason: 'custom_id desconhecido' });
      continue;
    }
    // Idempotência: a mesma cobrança só ativa uma vez.
    const jaTem = get('SELECT id FROM payments WHERE txid = ? AND status = ?', chargeId, 'paid');
    if (jaTem) {
      processed.push({ chargeId, ok: true, already: true });
      continue;
    }
    const cents = Number(data.value || data.total || plan.price_cents);
    const current = get(
      `SELECT * FROM subscriptions WHERE user_id = ? AND status = 'active' AND expires_at > ?
        ORDER BY expires_at DESC LIMIT 1`,
      user.id,
      nowIso(),
    );
    const base = current ? new Date(current.expires_at) : new Date();
    const expires = new Date(base.getTime() + Number(plan.days || 0) * 86400_000 + Number(plan.hours || 0) * 3600_000);
    const subId = uid('sub_');
    run(
      `INSERT INTO subscriptions (id, user_id, plan_id, status, started_at, expires_at, created_at)
       VALUES (?, ?, ?, 'active', ?, ?, ?)`,
      subId, user.id, plan.id, nowIso(), expires.toISOString(), nowIso(),
    );
    const existingPay = get('SELECT * FROM payments WHERE txid = ?', chargeId);
    if (existingPay) {
      run("UPDATE payments SET status = 'paid', paid_at = ?, subscription_id = ?, user_id = ? WHERE id = ?", nowIso(), subId, user.id, existingPay.id);
      sync.syncPayment(existingPay.id).catch(() => {});
    } else {
      const id = uid('pay_');
      run(
        `INSERT INTO payments (id, user_id, plan_id, subscription_id, txid, amount_cents, status, pix_payload, provider, payer_name, created_at, expires_at, paid_at)
         VALUES (?, ?, ?, ?, ?, ?, 'paid', ?, 'efi-card', ?, ?, ?, ?)`,
        id, user.id, plan.id, subId, chargeId, cents, `cartao:${customId}`, data.customer?.name || null,
        nowIso(), nowIso(), nowIso(),
      );
      sync.syncPayment(id).catch(() => {});
    }
    sync.syncSubscription(subId).catch(() => {});
    processed.push({ chargeId, ok: true, userId: user.id });
  }
  return { ok: true, processed };
}

module.exports = {
  planIntervalMonths,
  ensureEfiPlan,
  customIdFor,
  parseCustomId,
  customerFrom,
  validCustomer,
  ensureCustomerAccount,
  createCardPayment,
  handleNotification,
  notificationUrl,
  isChargesConfigured,
};
