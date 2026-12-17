'use strict';

const express = require('express');
const fs = require('node:fs');
const path = require('node:path');
const multer = require('multer');
const mime = require('mime-types');
const config = require('./config');
const { get, all, run, uid, nowIso, getSetting, setSetting } = require('./db');
const {
  requireAdmin,
  hashPassword,
  checkPassword,
  activeSubscription,
  isVip,
} = require('./auth');
const {
  posterUrl,
  probe,
  extractPoster,
  transcodeToMp4,
} = require('./media');
const pix = require('./pix');
const sync = require('./supabase-sync');
const storage = require('./storage');
const efi = require('./efi');
const push = require('./push');
const chat = require('./chat');

const router = express.Router();

// ------------------------------------------------------------------ upload
const upload = multer({
  dest: config.tmpDir,
  // Vídeos longos passam fácil de 1 GB; o corpo vai direto pro disco e daqui
  // pro R2 em streaming (no serverless o limite de corpo da Vercel é menor).
  limits: { fileSize: 4 * 1024 * 1024 * 1024, files: 2 },
  fileFilter: (req, file, cb) => {
    if (file.fieldname === 'file') {
      const mediaExt = /\.(mp4|webm|mov|m4v|avi|mkv|jpg|jpeg|png|webp|gif|avif)$/i.test(file.originalname || '');
      const svg = /svg/i.test(file.mimetype) || /\.svg$/i.test(file.originalname || '');
      const ok = !svg && (/^(image|video)\//.test(file.mimetype) || mediaExt);
      return cb(ok ? null : new Error('Envie uma imagem ou um vídeo.'), ok);
    }
    if (file.fieldname === 'poster') {
      const ok = /^image\//.test(file.mimetype);
      return cb(ok ? null : new Error('A capa precisa ser uma imagem.'), ok);
    }
    cb(new Error('Campo de arquivo inválido.'));
  },
});

function cleanup(files = []) {
  for (const f of files) {
    if (!f) continue;
    try {
      fs.unlinkSync(f.path);
    } catch {
      // já removido
    }
  }
}

// ------------------------------------------------------- webhook Pix (público)
// Efí (FBank): ?hmac=<EFI_WEBHOOK_HMAC>&ignorar= — nunca confia só no corpo:
// a cobrança é relida na Efí (GET /v2/cob/:txid) antes de liberar.
// Modo estático (sem Efí): header x-webhook-secret / ?secret= + status pago.
// Validação da Efí no registro da URL (GET): precisa responder 200, sem efeito.
router.get('/pix/webhook', (req, res) => {
  res.json({ ok: true });
});

router.post('/pix/webhook', async (req, res) => {
  const efiCfg = efi.efiConfigFromEnv();
  const received =
    req.query.hmac || req.headers['x-webhook-secret'] || req.query.secret || '';
  const secretOk =
    efi.verifySecret(received, efiCfg.webhookHmac) ||
    efi.verifySecret(received, config.webhookSecret);
  if (!secretOk) {
    return res.status(401).json({ error: 'Webhook não autorizado.' });
  }

  const body = req.body || {};
  const notifyPaid = (userId) => {
    if (!userId) return;
    push
      .sendToUser(userId, {
        title: 'Assinatura ativada',
        body: 'Seu Pix caiu! O Espaço VIP está liberado.',
        url: '/vip',
        tag: 'assinatura',
      })
      .catch(() => {});
  };

  // Eventos Efí: { pix: [{ txid, valor, endToEndId, pagador }] }
  const events = efi.extractPixEvents(body).filter((e) => e.txid);
  if (events.length) {
    const processed = [];
    let retry = false;
    for (const event of events) {
      const payment = await pix.getPaymentByTxidAsync(event.txid);
      if (!payment) {
        processed.push({ txid: event.txid, ok: false, error: 'not_found' });
        continue;
      }
      if (payment.status === 'paid') {
        processed.push({ txid: event.txid, ok: true, already: true });
        continue;
      }

      if (efi.isEfiConfigured()) {
        try {
          const charge = await efi.getEfiClient().getCharge(event.txid);
          const info = efi.paidChargeInfo(charge, event.endToEndId);
          if (!info.paid) {
            processed.push({ txid: event.txid, ok: false, error: 'not_paid' });
            continue;
          }
          if (info.valorCents > 0 && info.valorCents !== payment.amount_cents) {
            processed.push({ txid: event.txid, ok: false, error: 'amount_mismatch' });
            retry = true;
            continue;
          }
          const result = await pix.confirmPayment(payment.id, 'efi-webhook', {
            name: info.payerName || event.pagadorNome,
          });
          notifyPaid(result.userId);
          processed.push({ txid: event.txid, ok: true, userId: result.userId });
        } catch (error) {
          processed.push({ txid: event.txid, ok: false, error: 'charge_lookup_failed' });
          retry = true;
        }
      } else {
        // Sem Efí configurada: aceita o evento como pago (modo estático).
        const result = await pix.confirmPayment(payment.id, 'webhook', { name: event.pagadorNome });
        notifyPaid(result.userId);
        processed.push({ txid: event.txid, ok: true, userId: result.userId });
      }
    }
    return res.status(retry ? 500 : 200).json({ ok: !retry, processed });
  }

  // Formato legado (provedor genérico / modo estático)
  const txid =
    body.txid ||
    body.payment?.txid ||
    body.data?.txid ||
    body.pix?.[0]?.endToEndId;
  const rawStatus = String(
    body.status || body.pix?.[0]?.status || body.payment?.status || body.data?.status || '',
  ).toLowerCase();
  const paid = ['paid', 'pago', 'concluida', 'concluída', 'completed', 'received', 'aprovado'].includes(rawStatus);

  // Ping de validação da Efí no registro da URL (sem txid): responde 200 pro
  // registro ser aceito. O segredo já foi validado acima; nada é processado.
  if (!txid) return res.json({ ok: true, ignored: true });
  const payment = await pix.getPaymentByTxidAsync(String(txid));
  if (!payment) return res.status(404).json({ error: 'Cobrança não encontrada.' });

  if (paid) {
    const result = await pix.confirmPayment(payment.id, 'webhook');
    notifyPaid(result.userId);
  }

  res.json({ ok: true, txid, paid });
});

// Recebe a timeline coletada do Privacy (pelo navegador logado do dono) e
// grava em data/import/. Só aceita loopback (execução local) ou admin.
router.post('/import/privacy', (req, res) => {
  const ip = String(req.ip || '');
  const loopback = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
  if (!loopback && req.user?.role !== 'admin') {
    return res.status(403).json({ error: 'Acesso restrito.' });
  }
  const items = Array.isArray(req.body?.items) ? req.body.items : null;
  if (!items) return res.status(400).json({ error: 'items ausente.' });
  const dir = path.join(config.dataDir, 'import');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `privacy-${Date.now()}.json`);
  fs.writeFileSync(file, JSON.stringify({ source: 'privacy', savedAt: new Date().toISOString(), items }));
  let medias = 0;
  for (const it of items) medias += Array.isArray(it.medias) ? it.medias.length : 0;
  console.log(`[import] privacy: ${items.length} posts, ${medias} mídias -> ${path.basename(file)}`);
  res.json({ ok: true, posts: items.length, medias, file: path.basename(file) });
});

router.use('/admin', requireAdmin);

// ------------------------------------------------------------------- stats
// Em produção (Vercel) o SQLite é efêmero por instância e nasce vazio — os
// números reais estão no espelho do Supabase. Com o espelho configurado, o
// painel lê dele; sem espelho, cai para as consultas locais.
// Entradas do próprio titular são testes: ficam fora dos números do painel.
// Nomes configuráveis por SELF_PAYER_NAMES (vírgula), sem acento e sem caixa.
const normPayerName = (value) =>
  String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
const selfPayerNames = () =>
  (process.env.SELF_PAYER_NAMES || 'Henrique Souza Lima').split(',').map(normPayerName).filter(Boolean);
function isSelfPayment(payment) {
  const name = normPayerName(payment && payment.payer_name);
  return Boolean(name) && selfPayerNames().includes(name);
}

async function mirrorStats() {
  const now = nowIso();
  const in7 = new Date(Date.now() + 7 * 86400_000).toISOString();
  const since30 = new Date(Date.now() - 30 * 86400_000).toISOString();
  const pull = (table, query) => sync.fetchMirror(table, query).catch(() => []);
  const [usersRows, subsRows, expiringRows, paidRows, pendingRows, unreadRows, pushRows, msgRows, planRows] =
    await Promise.all([
      pull('hv_users', 'role=eq.user&select=id,created_at&limit=1000'),
      pull('hv_subscriptions', `status=eq.active&expires_at=gt.${encodeURIComponent(now)}&select=user_id&limit=1000`),
      pull(
        'hv_subscriptions',
        `status=eq.active&expires_at=gt.${encodeURIComponent(now)}&expires_at=lt.${encodeURIComponent(in7)}&select=user_id&limit=1000`,
      ),
      pull('hv_payments', 'status=eq.paid&select=user_id,amount_cents,provider,payer_name,paid_at,created_at&order=created_at.desc&limit=2000'),
      pull('hv_payments', `status=eq.pending&expires_at=gt.${encodeURIComponent(now)}&select=id&limit=1000`),
      pull('hv_messages', 'sender=eq.user&read_at=is.null&select=id&limit=1000'),
      pull('hv_push_subscriptions', 'select=user_id&limit=1000'),
      pull('hv_messages', 'select=created_at&limit=2000'),
      pull('hv_plans', 'select=id,name&limit=100'),
    ]);
  const users = Array.isArray(usersRows) ? usersRows : [];
  // Só contam assinaturas/pagamentos de contas que ainda existem: linhas
  // órfãs (usuário excluído ou resíduo de teste) não inflam os números.
  const userIds = new Set(users.map((u) => u.id));
  const subs = (Array.isArray(subsRows) ? subsRows : []).filter((s) => userIds.has(s.user_id));
  const expiring = (Array.isArray(expiringRows) ? expiringRows : []).filter((s) => userIds.has(s.user_id));
  const paid = (Array.isArray(paidRows) ? paidRows : [])
    .filter((p) => p.user_id && userIds.has(p.user_id))
    .filter((p) => !isSelfPayment(p));
  const dayKeys = Array.from({ length: 14 }, (_, i) => new Date(Date.now() - (13 - i) * 86400_000).toISOString().slice(0, 10));
  const revenueByDay = new Map();
  const usersByDay = new Map();
  const messagesByDay = new Map();
  // Gráfico de receita só com o que a Efí comprova (mesmo critério do número).
  for (const p of paid.filter((p) => String(p.provider || '').startsWith('efi'))) {
    const d = String(p.paid_at || p.created_at || '').slice(0, 10);
    revenueByDay.set(d, (revenueByDay.get(d) || 0) + (p.amount_cents || 0));
  }
  for (const u of users) {
    const d = String(u.created_at || '').slice(0, 10);
    usersByDay.set(d, (usersByDay.get(d) || 0) + 1);
  }
  for (const m of Array.isArray(msgRows) ? msgRows : []) {
    const d = String(m.created_at || '').slice(0, 10);
    messagesByDay.set(d, (messagesByDay.get(d) || 0) + 1);
  }
  return {
    activeSubs: new Set(subs.map((s) => s.user_id)).size,
    paidSubs: new Set(paid.map((p) => p.user_id)).size,
    // Só a cobrança Efí comprova o dinheiro; BR Code estático não é verificável.
    efiSubs: new Set(paid.filter((p) => String(p.provider || '').startsWith('efi')).map((p) => p.user_id)).size,
    efiRevenue: paid.filter((p) => String(p.provider || '').startsWith('efi')).reduce((a, p) => a + (p.amount_cents || 0), 0),
    revenue: paid.reduce((a, p) => a + (p.amount_cents || 0), 0),
    revenue30: paid.filter((p) => String(p.paid_at || p.created_at || '') > since30).reduce((a, p) => a + (p.amount_cents || 0), 0),
    users: users.length,
    mediaCount: get('SELECT COUNT(*) AS n FROM media').n,
    unread: Array.isArray(unreadRows) ? unreadRows.length : 0,
    pendingPix: Array.isArray(pendingRows) ? pendingRows.length : 0,
    series: dayKeys.map((day) => ({
      day,
      users: usersByDay.get(day) || 0,
      revenue: revenueByDay.get(day) || 0,
      messages: messagesByDay.get(day) || 0,
    })),
    online: chat.onlineUserIds().length,
    expiring: new Set(expiring.map((s) => s.user_id)).size,
    pushCount: Array.isArray(pushRows) ? pushRows.length : 0,
    planRows: Array.isArray(planRows) ? planRows : [],
  };
}

async function mirrorRecentPayments(limit) {
  const [payments, users, plans] = await Promise.all([
    // Últimos Pix do painel: só pagos (pendente é ruído de checkout).
    sync.fetchMirror('hv_payments', `status=eq.paid&select=*&order=created_at.desc&limit=${limit}`),
    sync.fetchMirror('hv_users', 'select=id,name,email&limit=1000'),
    sync.fetchMirror('hv_plans', 'select=id,name&limit=100'),
  ]);
  const userById = new Map((Array.isArray(users) ? users : []).map((u) => [u.id, u]));
  const planById = new Map((Array.isArray(plans) ? plans : []).map((p) => [p.id, p]));
  const list = Array.isArray(payments) ? payments : [];
  return list.map((p) => ({
    id: p.id,
    txid: p.txid,
    status: p.status,
    amountCents: p.amount_cents,
    createdAt: p.created_at,
    paidAt: p.paid_at,
    userName: (p.user_id && userById.get(p.user_id)?.name) || p.payer_name || 'Novo assinante',
    payerName: p.payer_name || null,
    userEmail: (p.user_id && userById.get(p.user_id)?.email) || null,
    planName: (p.plan_id && planById.get(p.plan_id)?.name) || null,
  }));
}

router.get('/admin/stats', async (req, res) => {
  if (sync.isConfigured()) {
    try {
      const m = await mirrorStats();
      const recentPayments = await mirrorRecentPayments(8);
      return res.json({
        activeSubs: m.activeSubs,
        paidSubs: m.paidSubs,
        efiSubs: m.efiSubs,
        efiRevenue: m.efiRevenue,
        revenue: m.revenue,
        revenue30: m.revenue30,
        users: m.users,
        mediaCount: m.mediaCount,
        unread: m.unread,
        pendingPix: m.pendingPix,
        series: m.series,
        online: m.online,
        expiring: m.expiring,
        pushCount: m.pushCount,
        recentPayments,
      });
    } catch {}
  }
  const selfList = selfPayerNames().map((n) => `'${n.replace(/'/g, "''")}'`).join(',');
  const notSelf = selfList ? ` AND (payer_name IS NULL OR lower(trim(payer_name)) NOT IN (${selfList}))` : '';
  const activeSubs = get(
    "SELECT COUNT(DISTINCT user_id) AS n FROM subscriptions WHERE status = 'active' AND expires_at > ?",
    nowIso(),
  ).n;
  const paidSubs = get(`SELECT COUNT(DISTINCT user_id) AS n FROM payments WHERE status = 'paid' AND user_id IS NOT NULL${notSelf}`).n;
  const efiSubs = get(`SELECT COUNT(DISTINCT user_id) AS n FROM payments WHERE status = 'paid' AND user_id IS NOT NULL AND provider LIKE 'efi%'${notSelf}`).n;
  const efiRevenue = get(`SELECT COALESCE(SUM(amount_cents),0) AS n FROM payments WHERE status = 'paid' AND provider LIKE 'efi%'${notSelf}`).n;
  const revenue = get(`SELECT COALESCE(SUM(amount_cents),0) AS n FROM payments WHERE status = 'paid'${notSelf}`).n;
  const revenue30 = get(
    `SELECT COALESCE(SUM(amount_cents),0) AS n FROM payments WHERE status = 'paid' AND paid_at > ?${notSelf}`,
    new Date(Date.now() - 30 * 86400_000).toISOString(),
  ).n;
  const users = get("SELECT COUNT(*) AS n FROM users WHERE role = 'user'").n;
  const mediaCount = get('SELECT COUNT(*) AS n FROM media').n;
  const unread = get("SELECT COUNT(*) AS n FROM messages WHERE sender = 'user' AND read_at IS NULL").n;
  const pendingPix = get("SELECT COUNT(*) AS n FROM payments WHERE status = 'pending'").n;
  const dayKeys = Array.from({ length: 14 }, (_, i) =>
    new Date(Date.now() - (13 - i) * 86400_000).toISOString().slice(0, 10),
  );
  const series = dayKeys.map((day) => ({
    day,
    users: get("SELECT COUNT(*) AS n FROM users WHERE role = 'user' AND substr(created_at,1,10) = ?", day).n,
    revenue: get(
      `SELECT COALESCE(SUM(amount_cents),0) AS n FROM payments WHERE status = 'paid' AND substr(COALESCE(paid_at,created_at),1,10) = ?${notSelf}`,
      day,
    ).n,
    messages: get('SELECT COUNT(*) AS n FROM messages WHERE substr(created_at,1,10) = ?', day).n,
  }));
  const online = chat.onlineUserIds().length;
  const expiring = get(
    "SELECT COUNT(DISTINCT user_id) AS n FROM subscriptions WHERE status = 'active' AND expires_at > ? AND expires_at < ?",
    nowIso(),
    new Date(Date.now() + 7 * 86400_000).toISOString(),
  ).n;

  const recent = all(
    `SELECT p.*, u.name AS user_name, u.email AS user_email, pl.name AS plan_name
       FROM payments p LEFT JOIN users u ON u.id = p.user_id LEFT JOIN plans pl ON pl.id = p.plan_id
      WHERE p.status = 'paid'
      ORDER BY p.created_at DESC LIMIT 8`,
  );

  res.json({
    activeSubs,
    paidSubs,
    efiSubs,
    efiRevenue,
    revenue,
    revenue30,
    users,
    mediaCount,
    unread,
    pendingPix,
    series,
    online,
    expiring,
    pushCount: push.subscriberCount(),
    recentPayments: recent.map((p) => ({
      id: p.id,
      txid: p.txid,
      status: p.status,
      amountCents: p.amount_cents,
      createdAt: p.created_at,
      paidAt: p.paid_at,
      userName: p.user_name || p.payer_name || 'Novo assinante',
      payerName: p.payer_name || null,
      userEmail: p.user_email,
      planName: p.plan_name,
    })),
  });
});

// ------------------------------------------------------------------- plans
router.get('/admin/plans', (req, res) => {
  const plans = all('SELECT * FROM plans ORDER BY sort ASC, price_cents ASC');
  res.json({
    plans: plans.map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description,
      priceCents: p.price_cents,
      days: p.days,
      hours: p.hours || 0,
      badge: p.badge,
      active: Boolean(p.active),
      sort: p.sort,
    })),
  });
});

router.patch('/admin/plans/:id', (req, res) => {
  const plan = get('SELECT * FROM plans WHERE id = ?', req.params.id);
  if (!plan) return res.status(404).json({ error: 'Plano não encontrado.' });
  const b = req.body || {};
  const name = b.name !== undefined ? String(b.name).trim().slice(0, 60) : plan.name;
  const description = b.description !== undefined ? String(b.description).slice(0, 240) : plan.description;
  const priceCents = b.priceCents !== undefined ? Math.max(100, Math.round(Number(b.priceCents))) : plan.price_cents;
  const days = b.days !== undefined ? Math.max(0, Math.round(Number(b.days))) : plan.days;
  const hours = b.hours !== undefined ? Math.max(0, Math.round(Number(b.hours))) : (plan.hours || 0);
  const badge = b.badge !== undefined ? String(b.badge).slice(0, 30) || null : plan.badge;
  const active = b.active !== undefined ? (b.active ? 1 : 0) : plan.active;
  const sort = b.sort !== undefined ? Math.round(Number(b.sort)) : plan.sort;
  if (!name) return res.status(400).json({ error: 'Nome inválido.' });
  if (!days && !hours) return res.status(400).json({ error: 'Informa a duração: dias ou horas.' });
  run(
    'UPDATE plans SET name = ?, description = ?, price_cents = ?, days = ?, hours = ?, badge = ?, active = ?, sort = ? WHERE id = ?',
    name, description, priceCents, days, hours, badge, active, sort, plan.id,
  );
  sync.syncPlan(plan.id).catch(() => {});
  res.json({ ok: true });
});

// ------------------------------------------------------------------- users
router.get('/admin/users', async (req, res) => {
  const q = String(req.query.q || '').trim().replace(/[^\p{L}\p{N}@._\-\s]/gu, '').slice(0, 80);
  if (sync.isConfigured()) {
    try {
      const filter = q
        ? `&or=(email.ilike.*${encodeURIComponent(q)}*,name.ilike.*${encodeURIComponent(q)}*)`
        : '';
      const rows = await sync.fetchMirror('hv_users', `role=eq.user&select=*&order=created_at.desc&limit=200${filter}`);
      const list = Array.isArray(rows) ? rows : [];
      const ids = list.map((u) => u.id);
      let subs = [];
      let pays = [];
      if (ids.length) {
        [subs, pays] = await Promise.all([
          sync.fetchMirror('hv_subscriptions', `user_id=in.(${ids.join(',')})&select=*&limit=1000`),
          sync.fetchMirror('hv_payments', `user_id=in.(${ids.join(',')})&select=user_id,amount_cents,status,payer_name,paid_at,txid&limit=2000`),
        ]);
        subs = subs || [];
        pays = pays || [];
      }
      const plans = (await sync.fetchMirror('hv_plans', 'select=id,name&limit=100')) || [];
      const planName = new Map(plans.map((p) => [p.id, p.name]));
      const now = nowIso();
      const items = list.map((u) => {
        const mineSubs = subs
          .filter((s) => s.user_id === u.id)
          .sort((a, b) => String(b.expires_at).localeCompare(String(a.expires_at)));
        const active = mineSubs.find((s) => s.status === 'active' && s.expires_at > now);
        // Mostra o plano da assinatura mais recente mesmo vencida (o que ele escolheu).
        const latest = active || mineSubs[0];
        const mine = pays.filter((p) => p.user_id === u.id && p.status === 'paid');
        const lastPay = mine.sort((a, b) => String(b.paid_at || '').localeCompare(String(a.paid_at || '')))[0];
        return {
          id: u.id,
          name: u.name,
          email: u.email,
          phone: u.phone,
          createdAt: u.created_at,
          isVip: Boolean(active),
          expiresAt: latest ? latest.expires_at : null,
          planName: latest ? planName.get(latest.plan_id) || null : null,
          paidCents: mine.reduce((a, p) => a + (p.amount_cents || 0), 0),
          // Nome do pagador do Pix (quando a Efí mandou): o único "nome Efí" que existe.
          payerName: lastPay?.payer_name || null,
          // Código de acesso ao app = txid do último Pix pago (é o que o login aceita).
          accessCode: lastPay?.txid || null,
        };
      });
      return res.json({ items, online: chat.onlineUserIds() });
    } catch {}
  }
  const like = `%${q}%`;
  const rows = q
    ? all(
        "SELECT * FROM users WHERE role = 'user' AND (name LIKE ? OR email LIKE ?) ORDER BY created_at DESC LIMIT 200",
        like, like,
      )
    : all("SELECT * FROM users WHERE role = 'user' ORDER BY created_at DESC LIMIT 200");

  const items = rows.map((u) => {
    const active = activeSubscription(u.id);
    const latest = active || get('SELECT * FROM subscriptions WHERE user_id = ? ORDER BY expires_at DESC LIMIT 1', u.id);
    const plan = latest?.plan_id ? get('SELECT name FROM plans WHERE id = ?', latest.plan_id) : null;
    const paidSum = get("SELECT COALESCE(SUM(amount_cents),0) AS n FROM payments WHERE user_id = ? AND status = 'paid'", u.id).n;
    const lastPay = get(
      "SELECT txid, payer_name FROM payments WHERE user_id = ? AND status = 'paid' ORDER BY COALESCE(paid_at, created_at) DESC LIMIT 1",
      u.id,
    );
    return {
      id: u.id,
      name: u.name,
      email: u.email,
      phone: u.phone,
      createdAt: u.created_at,
      isVip: Boolean(active),
      expiresAt: latest?.expires_at || null,
      planName: plan?.name || null,
      paidCents: paidSum,
      payerName: lastPay?.payer_name || null,
      accessCode: lastPay?.txid || null,
    };
  });
  res.json({ items, online: chat.onlineUserIds() });
});

// Exclui o assinante do banco (sessões, assinaturas, mensagens e favoritos
// caem junto por cascade) e remove o espelho no Supabase.
router.delete('/admin/users/:id', async (req, res) => {
  const id = req.params.id;
  const local = get('SELECT * FROM users WHERE id = ?', id);
  let mirror = null;
  try {
    const rows = await sync.fetchMirror('hv_users', `id=eq.${encodeURIComponent(id)}&select=id,role&limit=1`);
    mirror = Array.isArray(rows) ? rows[0] : null;
  } catch {}
  if (!local && !mirror) return res.status(404).json({ error: 'Assinante não encontrado.' });
  if ((local && local.role !== 'user') || (mirror && mirror.role !== 'user')) {
    return res.status(403).json({ error: 'Não é possível excluir um administrador.' });
  }
  if (local) run('DELETE FROM users WHERE id = ?', local.id);
  // Em produção (instância fria) o usuário só existe no espelho: apaga lá.
  try {
    await sync.remove('hv_sessions', 'user_id', id);
    await sync.remove('hv_subscriptions', 'user_id', id);
    await sync.remove('hv_messages', 'user_id', id);
    await sync.remove('hv_push_subscriptions', 'user_id', id);
    await sync.remove('hv_favorites', 'user_id', id);
    await sync.remove('hv_users', 'id', id);
  } catch {}
  res.json({ ok: true });
});

// ---------------------------------------------------------------- payments
router.get('/admin/payments', async (req, res) => {
  if (sync.isConfigured()) {
    try {
      const [payments, users, plans] = await Promise.all([
        // Só Pix pagos no painel: pendente/expirado é ruído de checkout.
        sync.fetchMirror('hv_payments', 'status=eq.paid&select=*&order=created_at.desc&limit=200'),
        sync.fetchMirror('hv_users', 'select=id,name,email&limit=1000'),
        sync.fetchMirror('hv_plans', 'select=id,name&limit=100'),
      ]);
      const userById = new Map((Array.isArray(users) ? users : []).map((u) => [u.id, u]));
      const planById = new Map((Array.isArray(plans) ? plans : []).map((p) => [p.id, p]));
      const items = (Array.isArray(payments) ? payments : []).map((p) => ({
        id: p.id,
        txid: p.txid,
        status: p.status,
        amountCents: p.amount_cents,
        createdAt: p.created_at,
        paidAt: p.paid_at,
        expiresAt: p.expires_at,
        userName: (p.user_id && userById.get(p.user_id)?.name) || p.payer_name || 'Novo assinante',
        payerName: p.payer_name || null,
        userEmail: (p.user_id && userById.get(p.user_id)?.email) || null,
        planName: (p.plan_id && planById.get(p.plan_id)?.name) || null,
        provider: p.provider || 'static',
      }));
      return res.json({ items });
    } catch {}
  }
  const rows = all(
    `SELECT p.*, u.name AS user_name, u.email AS user_email, pl.name AS plan_name
       FROM payments p LEFT JOIN users u ON u.id = p.user_id LEFT JOIN plans pl ON pl.id = p.plan_id
      WHERE p.status = 'paid'
      ORDER BY p.created_at DESC LIMIT 200`,
  );
  res.json({
    items: rows.map((p) => ({
      id: p.id,
      txid: p.txid,
      status: p.status,
      amountCents: p.amount_cents,
      createdAt: p.created_at,
      paidAt: p.paid_at,
      expiresAt: p.expires_at,
      userName: p.user_name || p.payer_name || 'Novo assinante',
      payerName: p.payer_name || null,
      userEmail: p.user_email,
      planName: p.plan_name,
      provider: p.provider || 'static',
    })),
  });
});

router.delete('/admin/payments/:id', async (req, res) => {
  const payment = get('SELECT * FROM payments WHERE id = ?', req.params.id);
  if (payment) run('DELETE FROM payments WHERE id = ?', payment.id);
  // Some também do espelho: senão o painel continua mostrando e somando.
  await sync.remove('hv_payments', 'id', req.params.id).catch(() => {});
  res.json({ ok: true });
});

router.post('/admin/payments/:id/confirm', async (req, res) => {
  const payment = get('SELECT * FROM payments WHERE id = ?', req.params.id);
  if (!payment) return res.status(404).json({ error: 'Pagamento não encontrado.' });
  try {
    const result = await pix.confirmPayment(payment.id, 'admin');
    push
      .sendToUser(result.userId || payment.user_id, {
        title: 'Assinatura ativada',
        body: 'Pagamento confirmado. O Espaço VIP está liberado!',
        url: '/vip',
        tag: 'assinatura',
      })
      .catch(() => {});
    res.json({ ok: true, alreadyPaid: Boolean(result.alreadyPaid) });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

// ------------------------------------------------------------------- media
router.get('/admin/media', (req, res) => {
  const rows = all('SELECT * FROM media ORDER BY created_at DESC LIMIT 300');
  res.json({
    items: rows.map((row) => ({
      id: row.id,
      type: row.type,
      title: row.title,
      description: row.description,
      mime: row.mime,
      size: row.size,
      duration: row.duration,
      visibility: row.visibility,
      status: row.status,
      createdAt: row.created_at,
      posterUrl: posterUrl(row, req.user.id),
      views: get('SELECT COUNT(*) AS n FROM media_views WHERE media_id = ?', row.id).n,
    })),
  });
});

router.post(
  '/admin/media',
  upload.fields([{ name: 'file', maxCount: 1 }, { name: 'poster', maxCount: 1 }]),
  async (req, res) => {
    const file = req.files?.file?.[0];
    const poster = req.files?.poster?.[0];
    const tmpFiles = [file, poster].filter(Boolean);
    let finalName = null;
    let posterName = null;
    let finalLocal = null;
    let posterLocal = null;
    try {
      if (!file) return res.status(400).json({ error: 'Envie um arquivo.' });
      const title = String(req.body?.title || '').trim().slice(0, 120);
      if (!title) return res.status(400).json({ error: 'Dê um título ao conteúdo.' });
      const description = String(req.body?.description || '').trim().slice(0, 500);
      const visibility = req.body?.visibility === 'public' ? 'public' : 'vip';
      const ext = path.extname(file.originalname || '').toLowerCase();
      const isVideo = file.mimetype.startsWith('video/') || ['.mp4', '.webm', '.mov', '.m4v', '.avi', '.mkv'].includes(ext);
      const isImage = file.mimetype.startsWith('image/') || ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif'].includes(ext);
      if (!isVideo && !isImage) return res.status(400).json({ error: 'Formato não suportado.' });

      const id = uid('med_');
      const info = await probe(file.path);
      let finalMime;

      // Processa em arquivo temporário local; no fim, storage.saveFile envia
      // pro R2 (se configurado) ou move pro storage/ local.
      if (isVideo) {
        const keepAsIs =
          file.mimetype === 'video/mp4' || file.mimetype === 'video/webm' ||
          ['.mp4', '.webm'].includes(ext);
        if (keepAsIs) {
          const isWebm = file.mimetype === 'video/webm' || ext === '.webm';
          const videoExt = isWebm ? '.webm' : '.mp4';
          finalName = id + videoExt;
          finalLocal = path.join(config.tmpDir, finalName);
          fs.renameSync(file.path, finalLocal);
          finalMime = isWebm ? 'video/webm' : 'video/mp4';
        } else {
          finalName = id + '.mp4';
          finalLocal = path.join(config.tmpDir, finalName);
          await transcodeToMp4(file.path, finalLocal);
          finalMime = 'video/mp4';
        }
      } else {
        const imageExt = ext || '.' + (mime.extension(file.mimetype) || 'jpg');
        const safeExt = ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif'].includes(imageExt) ? imageExt : '.jpg';
        finalName = id + safeExt;
        finalLocal = path.join(config.tmpDir, finalName);
        fs.renameSync(file.path, finalLocal);
        finalMime = file.mimetype;
      }

      const stat = fs.statSync(finalLocal);
      const finalInfo = isVideo ? await probe(finalLocal) : info;

      if (isVideo) {
        if (poster) {
          const pExt = path.extname(poster.originalname || '').toLowerCase();
          const safe = ['.jpg', '.jpeg', '.png', '.webp'].includes(pExt) ? pExt : '.jpg';
          posterName = id + safe;
          posterLocal = path.join(config.tmpDir, posterName);
          fs.renameSync(poster.path, posterLocal);
        } else {
          posterName = id + '.jpg';
          posterLocal = path.join(config.tmpDir, posterName);
          const ok = await extractPoster(finalLocal, posterLocal);
          if (!ok) {
            posterName = null;
            posterLocal = null;
          }
        }
      }

      tmpFiles.forEach((f) => {
        try { if (fs.existsSync(f.path)) fs.unlinkSync(f.path); } catch {}
      });

      await storage.saveFile(`media/${finalName}`, finalLocal, finalMime);
      if (isVideo && posterName && posterLocal) {
        await storage.saveFile(`posters/${posterName}`, posterLocal, 'image/jpeg');
      }

      run(
        `INSERT INTO media (id, type, title, description, file_path, poster_path, mime, size, duration, visibility, status, sort, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ready', 0, ?)`,
        id,
        isVideo ? 'video' : 'photo',
        title,
        description || null,
        `media/${finalName}`,
        posterName ? `posters/${posterName}` : null,
        finalMime,
        stat.size,
        Number(finalInfo.duration || 0),
        visibility,
        nowIso(),
      );
      sync.syncMedia(id).catch(() => {});

      // Push em tempo real para quem tem o app/notificações ativos.
      push
        .sendToAll(
          {
            title: visibility === 'vip' ? 'Conteúdo novo no VIP' : 'Conteúdo novo no Espaço',
            body: title,
            url: '/vip',
            tag: 'conteudo-novo',
          },
          visibility === 'vip' ? 'subscribers' : 'all',
        )
        .catch(() => {});

      res.status(201).json({ ok: true, id });
    } catch (error) {
      cleanup(tmpFiles);
      if (finalLocal) {
        try { if (fs.existsSync(finalLocal)) fs.unlinkSync(finalLocal); } catch {}
      }
      if (posterLocal) {
        try { if (fs.existsSync(posterLocal)) fs.unlinkSync(posterLocal); } catch {}
      }
      res.status(400).json({ error: error.message || 'Falha no upload.' });
    }
  },
);

router.patch('/admin/media/:id', (req, res) => {
  const media = get('SELECT * FROM media WHERE id = ?', req.params.id);
  if (!media) return res.status(404).json({ error: 'Conteúdo não encontrado.' });
  const b = req.body || {};
  const title = b.title !== undefined ? String(b.title).trim().slice(0, 120) : media.title;
  const description = b.description !== undefined ? String(b.description).slice(0, 500) : media.description;
  const visibility = b.visibility === 'public' ? 'public' : b.visibility === 'vip' ? 'vip' : media.visibility;
  const sort = b.sort !== undefined ? Math.round(Number(b.sort)) : media.sort;
  run(
    'UPDATE media SET title = ?, description = ?, visibility = ?, sort = ? WHERE id = ?',
    title, description, visibility, sort, media.id,
  );
  sync.syncMedia(media.id).catch(() => {});
  res.json({ ok: true });
});

router.delete('/admin/media/:id', async (req, res) => {
  const media = get('SELECT * FROM media WHERE id = ?', req.params.id);
  if (!media) return res.status(404).json({ error: 'Conteúdo não encontrado.' });
  await storage.deleteForMedia(media).catch(() => {});
  run('DELETE FROM media_views WHERE media_id = ?', media.id);
  run('DELETE FROM media WHERE id = ?', media.id);
  sync.deleteMedia(media.id).catch(() => {});
  res.json({ ok: true });
});

// -------------------------------------------------------------------- chat
router.get('/admin/chats', async (req, res) => {
  // Instância fria: garante as contas do espelho localmente para a lista (e o
  // contador de não lidas) não vir vazia. INSERT OR IGNORE: e-mail repetido
  // (conta demo) é pulado sem erro.
  if (sync.isConfigured()) {
    try {
      const mUsers = await sync.fetchMirror('hv_users', 'role=eq.user&select=id,name,email,phone,password_hash,role,created_at&limit=500');
      for (const u of Array.isArray(mUsers) ? mUsers : []) {
        run(
          'INSERT OR IGNORE INTO users (id, name, email, phone, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          u.id, u.name, u.email, u.phone || null, u.password_hash, u.role, u.created_at,
        );
      }
    } catch {}
  }
  const rows = all(`
    SELECT u.id, u.name, u.email, u.created_at,
      (SELECT body FROM messages m WHERE m.user_id = u.id ORDER BY m.created_at DESC LIMIT 1) AS last_body,
      (SELECT created_at FROM messages m WHERE m.user_id = u.id ORDER BY m.created_at DESC LIMIT 1) AS last_at
    FROM users u WHERE u.role = 'user'
    ORDER BY COALESCE(last_at, u.created_at) DESC
    LIMIT 200
  `);
  // Não lidas = união por id do local com o espelho: instância fria não tem as
  // mensagens locais, e o Supabase tem (sem contar duas vezes).
  const unread = new Map(
    all("SELECT id, user_id FROM messages WHERE sender = 'user' AND read_at IS NULL").map((m) => [m.id, m.user_id]),
  );
  const mirrorLast = new Map();
  if (sync.isConfigured()) {
    try {
      const mirror = await sync.fetchMirror('hv_messages', 'select=id,user_id,sender,body,created_at,read_at&order=created_at.desc&limit=1000');
      for (const m of Array.isArray(mirror) ? mirror : []) {
        const prev = mirrorLast.get(m.user_id);
        if (!prev || String(prev.created_at) < String(m.created_at)) mirrorLast.set(m.user_id, m);
        if (m.sender === 'user' && !m.read_at) unread.set(m.id, m.user_id);
      }
    } catch {}
  }
  const unreadCount = new Map();
  for (const userId of unread.values()) unreadCount.set(userId, (unreadCount.get(userId) || 0) + 1);
  const online = new Set(chat.onlineUserIds());
  const items = rows.map((r) => {
    const mLast = mirrorLast.get(r.id);
    const last =
      r.last_at && (!mLast || String(r.last_at) >= String(mLast.created_at))
        ? { body: r.last_body, at: r.last_at }
        : mLast
          ? { body: mLast.body, at: mLast.created_at }
          : { body: r.last_body, at: r.last_at };
    return {
      id: r.id,
      name: r.name,
      email: r.email,
      createdAt: r.created_at,
      lastMessage: last.body,
      lastAt: last.at,
      unread: unreadCount.get(r.id) || 0,
      online: online.has(r.id),
    };
  });
  items.sort((a, b) => String(b.lastAt || b.createdAt).localeCompare(String(a.lastAt || a.createdAt)));
  res.json({ items });
});

router.get('/admin/chats/:userId/messages', async (req, res) => {
  const user = get("SELECT * FROM users WHERE id = ? AND role = 'user'", req.params.userId);
  if (!user) return res.status(404).json({ error: 'Usuário não encontrado.' });
  // Instância fria: o histórico do assinante vive no espelho; traz antes de abrir.
  if (sync.isConfigured()) {
    try {
      const mirror = await sync.fetchMirror(
        'hv_messages',
        `user_id=eq.${encodeURIComponent(user.id)}&select=*&order=created_at.asc&limit=500`,
      );
      for (const m of Array.isArray(mirror) ? mirror : []) {
        run(
          'INSERT OR IGNORE INTO messages (id, user_id, sender, body, created_at, read_at) VALUES (?, ?, ?, ?, ?, ?)',
          m.id, user.id, m.sender, m.body, m.created_at, m.read_at || null,
        );
      }
    } catch {}
  }
  const rows = all('SELECT * FROM messages WHERE user_id = ? ORDER BY created_at ASC LIMIT 500', user.id);
  const unreadIds = all(
    "SELECT id FROM messages WHERE user_id = ? AND sender = 'user' AND read_at IS NULL",
    user.id,
  ).map((r) => r.id);
  run(
    "UPDATE messages SET read_at = ? WHERE user_id = ? AND sender = 'user' AND read_at IS NULL",
    nowIso(),
    user.id,
  );
  for (const id of unreadIds) sync.syncMessage(id).catch(() => {});
  chat.deliverToUser(user.id, { type: 'read', by: 'admin' });
  res.json({
    user: { id: user.id, name: user.name, email: user.email },
    messages: rows.map((row) => ({
      id: row.id,
      sender: row.sender,
      body: row.body,
      createdAt: row.created_at,
      readAt: row.read_at,
    })),
  });
});

router.post('/admin/chats/:userId/message', (req, res) => {
  const user = get("SELECT * FROM users WHERE id = ? AND role = 'user'", req.params.userId);
  if (!user) return res.status(404).json({ error: 'Usuário não encontrado.' });
  const body = String(req.body?.body || '').trim().slice(0, 2000);
  if (!body) return res.status(400).json({ error: 'Escreva uma mensagem.' });
  const id = uid('msg_');
  run(
    "INSERT INTO messages (id, user_id, sender, body, created_at) VALUES (?, ?, 'admin', ?, ?)",
    id, user.id, body, nowIso(),
  );
  sync.syncMessage(id).catch(() => {});
  const row = get('SELECT * FROM messages WHERE id = ?', id);
  const message = { id: row.id, userId: row.user_id, sender: row.sender, body: row.body, createdAt: row.created_at };
  chat.deliverToUser(user.id, { type: 'message', message });
  chat.deliverToAdmins({ type: 'admin:sent', userId: user.id, message });
  push
    .sendToUser(user.id, {
      title: 'Henry VIP',
      body: body.length > 90 ? body.slice(0, 90) + '…' : body,
      url: '/chat',
      tag: 'chat',
    })
    .catch(() => {});
  res.status(201).json({ message });
});

// ----------------------------------------------------------- notifications
router.post('/admin/notifications', async (req, res) => {
  const title = String(req.body?.title || '').trim().slice(0, 80);
  const body = String(req.body?.body || '').trim().slice(0, 240);
  const audience = String(req.body?.audience || 'subscribers');
  const url = String(req.body?.url || '/vip').slice(0, 200);
  if (!title || !body) return res.status(400).json({ error: 'Preencha título e mensagem.' });

  let userId = null;
  if (audience.startsWith('user:')) {
    userId = audience.slice(5);
    if (!get('SELECT id FROM users WHERE id = ?', userId)) {
      return res.status(400).json({ error: 'Usuário inválido.' });
    }
  }
  const ntfId = uid('ntf_');
  run(
    'INSERT INTO notifications (id, user_id, title, body, created_at) VALUES (?, ?, ?, ?, ?)',
    ntfId, userId, title, body, nowIso(),
  );
  sync.syncNotification(ntfId).catch(() => {});

  let sent = 0;
  if (userId) sent = await push.sendToUser(userId, { title, body, url, tag: 'aviso' });
  else sent = await push.sendToAll({ title, body, url, tag: 'aviso' }, audience === 'subscribers' ? 'subscribers' : 'all');

  res.json({ ok: true, sent });
});

router.get('/admin/notifications', (req, res) => {
  const rows = all('SELECT * FROM notifications ORDER BY created_at DESC LIMIT 50');
  res.json({
    items: rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      title: r.title,
      body: r.body,
      createdAt: r.created_at,
    })),
  });
});

// ---------------------------------------------------------------- settings
router.get('/admin/settings', (req, res) => {
  const efiCfg = efi.efiConfigFromEnv();
  res.json({
    siteName: getSetting('site_name', ''),
    tagline: getSetting('site_tagline', ''),
    vipBanner: getSetting('vip_banner', ''),
    chatGreeting: getSetting('chat_greeting', ''),
    pixKey: getSetting('pix_key', ''),
    pixKeyType: getSetting('pix_key_type', 'aleatoria'),
    pixName: getSetting('pix_name', ''),
    pixCity: getSetting('pix_city', ''),
    pixBank: getSetting('pix_bank', ''),
    adminEmail: req.user.email,
    efi: {
      configured: efi.isEfiConfigured(),
      env: efiCfg.sandbox ? 'homolog' : 'production',
      pixKey: efiCfg.pixKey || '',
      webhookSkipMtls: efiCfg.webhookSkipMtls,
    },
  });
});

router.put('/admin/settings', (req, res) => {
  const b = req.body || {};
  const map = {
    site_name: 'siteName',
    site_tagline: 'tagline',
    vip_banner: 'vipBanner',
    chat_greeting: 'chatGreeting',
    pix_key: 'pixKey',
    pix_key_type: 'pixKeyType',
    pix_name: 'pixName',
    pix_city: 'pixCity',
    pix_bank: 'pixBank',
  };
  for (const [key, field] of Object.entries(map)) {
    if (b[field] !== undefined) {
      const value = String(b[field]).trim();
      setSetting(key, value);
      sync.syncSetting(key, value).catch(() => {});
    }
  }
  res.json({ ok: true });
});

router.post('/admin/password', (req, res) => {
  const current = String(req.body?.current || '');
  const next = String(req.body?.next || '');
  if (next.length < 8) return res.status(400).json({ error: 'A nova senha precisa ter pelo menos 8 caracteres.' });
  const admin = get('SELECT * FROM users WHERE id = ?', req.user.id);
  if (!checkPassword(current, admin.password_hash)) {
    return res.status(401).json({ error: 'Senha atual incorreta.' });
  }
  run('UPDATE users SET password_hash = ? WHERE id = ?', hashPassword(next), admin.id);
  res.json({ ok: true });
});

// ------------------------------------------------------------------ health
router.get('/admin/whoami', (req, res) => {
  res.json({ user: { id: req.user.id, name: req.user.name, email: req.user.email, role: req.user.role } });
});

module.exports = { router, upload };
