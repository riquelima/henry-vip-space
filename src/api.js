'use strict';

const express = require('express');
const { get, all, run, uid, nowIso, getSetting } = require('./db');
const {
  hashPassword,
  checkPassword,
  createSession,
  destroySession,
  setSessionCookie,
  clearSessionCookie,
  requireAuth,
  activeSubscription,
  isVip,
  rateLimit,
  publicUser,
} = require('./auth');
const {
  makeToken,
  verify,
  canAccess,
  posterUrl,
  fileUrl,
  previewUrl,
  blurUrl,
  sendStoredMedia,
} = require('./media');
const pix = require('./pix');
const push = require('./push');
const sync = require('./supabase-sync');
const storage = require('./storage');
const card = require('./card');
const config = require('./config');

const router = express.Router();
const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Selo NOVO: vale 7 dias para mídia postada a partir daqui (some sozinho).
const NEW_LABEL_FROM = Date.parse('2026-12-15T00:00:00.000Z');

function bad(res, message, status = 400) {
  return res.status(status).json({ error: message });
}

function mediaCard(row, userId) {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    description: row.description,
    duration: row.duration,
    visibility: row.visibility,
    createdAt: row.created_at,
    // Selo "novo" por 7 dias: depois some sozinho (calculado na hora, sem job).
    isNew: isNewMedia(row.created_at),
    posterUrl: row.poster_path ? posterUrl(row, userId) : '/icons/icon-192.png',
    locked: row.visibility === 'vip',
    previewUrl: row.preview_path ? previewUrl(row, userId) : null,
    blurUrl: row.blur_path ? blurUrl(row, userId) : null,
  };
}

const NEW_MS = 7 * 86400_000;
function isNewMedia(createdAt) {
  const t = new Date(createdAt || 0).getTime();
  if (!Number.isFinite(t) || !t) return false;
  // Só o que foi postado a partir de NEW_LABEL_FROM (as importações antigas
  // do Privacy não ganham o selo) e por 7 dias.
  if (t < NEW_LABEL_FROM) return false;
  const age = Date.now() - t;
  return age >= 0 && age < NEW_MS;
}

function subscriptionSummary(userId) {
  const sub = activeSubscription(userId);
  if (!sub) return null;
  const plan = sub.plan_id ? get('SELECT * FROM plans WHERE id = ?', sub.plan_id) : null;
  return {
    id: sub.id,
    status: sub.status,
    startedAt: sub.started_at,
    expiresAt: sub.expires_at,
    plan: plan ? { id: plan.id, name: plan.name, days: plan.days, hours: plan.hours || 0 } : null,
  };
}

// Última assinatura quando não há nenhuma ativa (a tela de renovação usa
// pra dizer "teu acesso venceu" e pré-selecionar o mesmo plano).
function lastSubscriptionSummary(userId) {
  if (activeSubscription(userId)) return null;
  const sub = get('SELECT * FROM subscriptions WHERE user_id = ? ORDER BY expires_at DESC LIMIT 1', userId);
  if (!sub) return null;
  const plan = sub.plan_id ? get('SELECT * FROM plans WHERE id = ?', sub.plan_id) : null;
  return {
    id: sub.id,
    status: sub.status,
    startedAt: sub.started_at,
    expiresAt: sub.expires_at,
    plan: plan ? { id: plan.id, name: plan.name, days: plan.days, hours: plan.hours || 0 } : null,
    expired: new Date(sub.expires_at).getTime() <= Date.now(),
  };
}

// ------------------------------------------------------------------- site
router.get('/site', (req, res) => {
  res.json({
    siteName: getSetting('site_name', 'Henry VIP Space'),
    tagline: getSetting('site_tagline', ''),
    vipBanner: getSetting('vip_banner', ''),
    chatGreeting: getSetting('chat_greeting', ''),
    // Identificador de conta usado pela tokenização de cartão no navegador
    // (não é segredo: a biblioteca da Efí expõe isso ao cliente mesmo).
    payeeCode: process.env.EFI_CHARGES_PAYEE_CODE || '',
  });
});

router.get('/plans', (req, res) => {
  const plans = all('SELECT * FROM plans WHERE active = 1 ORDER BY sort ASC, price_cents ASC');
  res.json({
    plans: plans.map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description,
      priceCents: p.price_cents,
      days: p.days,
      hours: p.hours || 0,
      badge: p.badge,
    })),
  });
});

// ------------------------------------------------------------------- auth
router.post('/auth/register', async (req, res) => {
  const ip = req.ip || 'unknown';
  if (!rateLimit(`register:${ip}`, 8, 10 * 60_000)) return bad(res, 'Muitas tentativas. Tente novamente em alguns minutos.', 429);

  const name = String(req.body?.name || '').trim();
  const email = String(req.body?.email || '').trim().toLowerCase();
  const phone = String(req.body?.phone || '').trim().slice(0, 30);
  const password = String(req.body?.password || '');
  const age = req.body?.ageConfirmed === true;

  if (name.length < 2) return bad(res, 'Digite seu nome.');
  if (!emailRe.test(email)) return bad(res, 'E-mail inválido.');
  if (password.length < 8) return bad(res, 'A senha precisa ter pelo menos 8 caracteres.');
  if (!age) return bad(res, 'É preciso confirmar que você tem 18 anos ou mais.');
  if (get('SELECT id FROM users WHERE email = ?', email)) return bad(res, 'Este e-mail já está cadastrado.', 409);

  const id = uid('usr_');
  run(
    'INSERT INTO users (id, name, email, phone, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    id,
    name,
    email,
    phone || null,
    hashPassword(password),
    'user',
    nowIso(),
  );
  run(
    'INSERT INTO notifications (id, user_id, title, body, created_at) VALUES (?, ?, ?, ?, ?)',
    uid('ntf_'),
    id,
    'Bem-vindo ao Espaço VIP',
    'Sua conta foi criada. Assine para liberar todo o conteúdo exclusivo.',
    nowIso(),
  );
  sync.syncUser(id).catch(() => {});
  const token = createSession(id);
  await sync.syncSession(token).catch(() => {});
  await sync.restoreSession(token).catch(() => {});
  setSessionCookie(res, token);
  const user = get('SELECT * FROM users WHERE id = ?', id);
  res.status(201).json({ user: publicUser(user), isVip: false, subscription: null });
});

router.post('/auth/login', async (req, res) => {
  const ip = req.ip || 'unknown';
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  if (!emailRe.test(email) || !password) return bad(res, 'Informe e-mail e senha.');
  if (!rateLimit(`login:${ip}:${email}`, 10, 10 * 60_000)) {
    return bad(res, 'Muitas tentativas. Aguarde alguns minutos.', 429);
  }
  const user = get('SELECT * FROM users WHERE email = ?', email);
  if (!user || !checkPassword(password, user.password_hash)) {
    return bad(res, 'E-mail ou senha incorretos.', 401);
  }
  const token = createSession(user.id);
  await sync.syncSession(token).catch(() => {});
  await sync.restoreSession(token).catch(() => {});
  setSessionCookie(res, token);
  res.json({
    user: publicUser(user),
    isVip: isVip(user),
    subscription: subscriptionSummary(user.id),
  });
});

router.post('/auth/logout', async (req, res) => {
  // Apaga local + espelho antes de responder: sem isso a próxima requisição
  // restauraria a sessão do Supabase e o usuário continuaria logado.
  await destroySession(req.sessionToken);
  clearSessionCookie(res);
  res.json({ ok: true });
});

router.get('/me', (req, res) => {
  if (!req.user) return res.json({ user: null, isVip: false, subscription: null });
  const unread = get(
    "SELECT COUNT(*) AS n FROM messages WHERE user_id = ? AND sender = 'admin' AND read_at IS NULL",
    req.user.id,
  ).n;
  res.json({
    user: publicUser(req.user),
    isVip: isVip(req.user),
    subscription: subscriptionSummary(req.user.id),
    lastSubscription: lastSubscriptionSummary(req.user.id),
    unreadMessages: unread,
    hasPush: get('SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ?', req.user.id).n > 0,
  });
});

// ---------------------------------------------------------------- favorites
router.get('/favorites', requireAuth, (req, res) => {
  const rows = all(
    `SELECT m.* FROM favorites f JOIN media m ON m.id = f.media_id
      WHERE f.user_id = ? ORDER BY f.created_at DESC LIMIT 200`,
    req.user.id,
  );
  res.json({ items: rows.map((row) => mediaCard(row, req.user.id)) });
});

router.post('/favorites/:mediaId', requireAuth, (req, res) => {
  const media = get('SELECT id FROM media WHERE id = ?', req.params.mediaId);
  if (!media) return bad(res, 'Conteúdo não encontrado.', 404);
  const existing = get('SELECT media_id FROM favorites WHERE user_id = ? AND media_id = ?', req.user.id, media.id);
  if (existing) {
    run('DELETE FROM favorites WHERE user_id = ? AND media_id = ?', req.user.id, media.id);
    sync.syncFavorite(req.user.id, media.id, false).catch(() => {});
    return res.json({ favorited: false });
  }
  run('INSERT INTO favorites (user_id, media_id, created_at) VALUES (?, ?, ?)', req.user.id, media.id, nowIso());
  sync.syncFavorite(req.user.id, media.id, true).catch(() => {});
  res.json({ favorited: true });
});

// Código de acesso do usuário, mostrado antes de sair da conta.
router.get('/account/access-code', requireAuth, async (req, res) => {
  let code = null;
  try {
    code = await sync.latestPaidTxid(req.user.id);
  } catch {}
  res.json({ code: code || null });
});

router.put('/account', requireAuth, (req, res) => {
  const name = String(req.body?.name || '').trim();
  const phone = String(req.body?.phone || '').trim().slice(0, 30);
  if (name.length < 2) return bad(res, 'Digite seu nome.');
  run('UPDATE users SET name = ?, phone = ? WHERE id = ?', name, phone || null, req.user.id);
  res.json({ user: publicUser(get('SELECT * FROM users WHERE id = ?', req.user.id)) });
});

router.post('/account/password', requireAuth, (req, res) => {
  const current = String(req.body?.current || '');
  const next = String(req.body?.next || '');
  if (next.length < 8) return bad(res, 'A nova senha precisa ter pelo menos 8 caracteres.');
  if (!checkPassword(current, req.user.password_hash)) return bad(res, 'Senha atual incorreta.', 401);
  run('UPDATE users SET password_hash = ? WHERE id = ?', hashPassword(next), req.user.id);
  res.json({ ok: true });
});

// Conta criada pelo Pix (e-mail interno @acesso.…): a senha é definida sem a atual.
router.post('/account/password/set', requireAuth, (req, res) => {
  if (!req.user.email.endsWith('@acesso.henryvip.space')) {
    return bad(res, 'Use a troca de senha comum.', 403);
  }
  const next = String(req.body?.next || '');
  if (next.length < 8) return bad(res, 'A nova senha precisa ter pelo menos 8 caracteres.');
  run('UPDATE users SET password_hash = ? WHERE id = ?', hashPassword(next), req.user.id);
  res.json({ ok: true });
});

// Acesso pelo código do Pix (txid): entra na conta criada pelo pagamento.
router.post('/auth/access', async (req, res) => {
  const ip = req.ip || 'unknown';
  if (!rateLimit(`access:${ip}`, 10, 10 * 60_000)) return bad(res, 'Muitas tentativas. Aguarde alguns minutos.', 429);
  const code = String(req.body?.code || req.body?.txid || '').trim();
  if (!code) return bad(res, 'Digite o código do Pix.');
  const payment = await pix.getPaymentByTxidAsync(code);
  if (!payment) return bad(res, 'Código não encontrado.', 404);
  if (payment.status === 'pending') return bad(res, 'Esse Pix ainda não foi pago.', 400);
  if (payment.status !== 'paid') return bad(res, 'Esse código não libera acesso.', 403);
  // Pix pago antigo sem conta espelhada: recria conta + assinatura na hora,
  // a partir do próprio pagamento, para quem pagou não ficar sem acesso.
  let userId = payment.user_id;
  if (!userId) {
    const repaired = await pix.repairPaidPayment(payment).catch(() => null);
    userId = repaired && repaired.userId;
  }
  if (!userId) return bad(res, 'Esse código não libera acesso.', 403);
  const token = createSession(userId);
  await sync.syncSession(token).catch(() => {});
  await sync.restoreSession(token).catch(() => {});
  setSessionCookie(res, token);
  const user = get('SELECT * FROM users WHERE id = ?', userId);
  if (!user) return bad(res, 'Conta ainda sincronizando. Tenta de novo em instantes.', 503);
  res.json({
    user: publicUser(user),
    isVip: isVip(user),
    subscription: subscriptionSummary(user.id),
  });
});

// ------------------------------------------------------------------ cartão
// Checkout por cartão: o navegador gera o payment_token (a Efí Criptografa os
// dados do cartão), aqui só cobramos e liberamos a conta.
router.post('/checkout-card', async (req, res) => {
  const planId = String(req.body?.planId || '');
  const plan = get('SELECT * FROM plans WHERE id = ? AND active = 1', planId);
  if (!plan) return bad(res, 'Plano indisponível.');
  if (req.body?.ageConfirmed !== true) return bad(res, 'Confirme que você tem 18 anos ou mais.');
  if (!card.isChargesConfigured()) {
    return bad(res, 'Pagamento com cartão indisponível no momento.', 503);
  }
  const customer = card.customerFrom(req.body);
  if (!card.validCustomer(customer)) {
    return bad(res, 'Preencha nome, e-mail, CPF, telefone e data de nascimento.');
  }
  const paymentToken = String(req.body?.paymentToken || '').trim();
  if (!paymentToken) return bad(res, 'Dados do cartão ausentes.');
  const ip = req.ip || 'unknown';
  if (!rateLimit(`card:${ip}`, 8, 10 * 60_000)) {
    return bad(res, 'Muitas tentativas. Aguarde alguns minutos.', 429);
  }
  const user = card.ensureCustomerAccount(customer, req, res);
  const token = createSession(user.id);
  await sync.syncSession(token).catch(() => {});
  setSessionCookie(res, token);
  try {
    const out = await card.createCardPayment({ plan, customer, paymentToken, user });
    res.status(201).json({
      payment: { id: out.paymentId, txid: out.txid, status: out.providerStatus },
      plan: { id: plan.id, name: plan.name },
    });
  } catch (error) {
    return bad(res, error.message || 'Não foi possível cobrar o cartão.', error.status >= 400 ? error.status : 502);
  }
});

// Notificação da Efí (API Cobranças): sem segredo próprio - o token opaco é
// conferido na consulta à Efí. Responde 200 sempre para parar de reenviar.
router.post('/efi/notification', async (req, res) => {
  const notificationToken = String(req.body?.notification || req.query?.token || '').trim();
  if (!notificationToken) return res.json({ ok: true, ignored: true });
  try {
    const out = await card.handleNotification(notificationToken);
    res.json(out);
  } catch (error) {
    console.error('[efi:notification]', error.message);
    res.status(200).json({ ok: false, error: 'processing' });
  }
});

// ------------------------------------------------------------------ media
router.get('/gallery', (req, res) => {
  // Vitrine pública: mídias públicas + prévias curtas de conteúdo VIP.
  const rows = all(
    `SELECT * FROM media
      WHERE status = 'ready' AND (visibility = 'public' OR preview_path IS NOT NULL)
      ORDER BY (visibility = 'public') DESC, sort DESC, created_at DESC LIMIT 12`,
  );
  res.json({ items: rows.map((row) => mediaCard(row, 'anon')) });
});

router.get('/feed', requireAuth, (req, res) => {
  const vip = isVip(req.user);
  const rows = vip
    ? all("SELECT * FROM media WHERE status = 'ready' ORDER BY sort DESC, created_at DESC LIMIT 500")
    : all(
        "SELECT * FROM media WHERE visibility = 'public' AND status = 'ready' ORDER BY sort DESC, created_at DESC LIMIT 500",
      );
  const lockedCount = vip
    ? 0
    : get("SELECT COUNT(*) AS n FROM media WHERE visibility = 'vip' AND status = 'ready'").n;
  res.json({
    vip,
    subscription: subscriptionSummary(req.user.id),
    items: rows.map((row) => mediaCard(row, req.user.id)),
    lockedCount,
  });
});

router.get('/media/:id/token', async (req, res) => {
  const media = get('SELECT * FROM media WHERE id = ? AND status = ?', req.params.id, 'ready');
  if (!media) return bad(res, 'Conteúdo não encontrado.', 404);
  if (!canAccess(req.user, media)) {
    return bad(res, 'Assine o VIP para assistir.', 403);
  }
  const userId = req.user ? req.user.id : 'anon';
  // Com R2 configurado, entrega a URL assinada direto (o navegador busca no
  // R2, sem passar pela function). Sem R2, mantém o link local assinado.
  const signed = await storage.presignGet(storage.mediaKey(media), 6 * 3600).catch(() => null);
  // Foto aberta no visualizador conta uma view (vídeo usa Range e não contava).
  if (req.user && media.type === 'photo') {
    run(
      'INSERT INTO media_views (media_id, user_id, created_at) VALUES (?, ?, ?)',
      media.id,
      req.user.id,
      nowIso(),
    );
  }
  res.json({ url: signed || fileUrl(media, userId), expiresIn: signed ? 6 * 3600 : 3600, type: media.type });
});

router.get('/media/:id/poster', async (req, res) => {
  const payload = verify(req.query.t);
  if (!payload || payload.s !== 'poster') return bad(res, 'Link inválido.', 403);
  const media = get('SELECT * FROM media WHERE id = ?', payload.m);
  if (!media || media.id !== req.params.id) return bad(res, 'Conteúdo não encontrado.', 404);
  // Conteúdo com prévia pública pode mostrar a capa (é a vitrine dela).
  if (media.visibility === 'vip' && !media.preview_path) {
    if (!req.user || payload.u !== req.user.id || !isVip(req.user)) {
      return bad(res, 'Acesso restrito.', 403);
    }
  }
  return sendStoredMedia(req, res, media, 'poster');
});

router.get('/media/:id/file', async (req, res) => {
  const payload = verify(req.query.t);
  const kind = req.query.kind === 'preview' || req.query.kind === 'blur' ? req.query.kind : 'file';
  if (!payload || payload.s !== kind) return bad(res, 'Link inválido.', 403);
  const media = get('SELECT * FROM media WHERE id = ? AND status = ?', payload.m, 'ready');
  if (!media || media.id !== req.params.id) return bad(res, 'Conteúdo não encontrado.', 404);

  if (kind === 'file' && media.visibility === 'vip') {
    if (!req.user || payload.u !== req.user.id || !isVip(req.user)) {
      return bad(res, 'Acesso restrito.', 403);
    }
  }
  if (kind === 'preview' && !media.preview_path) return bad(res, 'Prévia indisponível.', 404);
  if (kind === 'blur' && !media.blur_path) return bad(res, 'Prévia indisponível.', 404);

  if (req.user && !req.headers.range) {
    run(
      'INSERT INTO media_views (media_id, user_id, created_at) VALUES (?, ?, ?)',
      media.id,
      req.user.id,
      nowIso(),
    );
  }
  return sendStoredMedia(req, res, media, kind);
});

// --------------------------------------------------------------- payments
// Checkout público: paga o Pix → conta criada ao identificar o pagamento.
// Quem já está logado renova na mesma conta.
router.post('/checkout', async (req, res) => {
  const planId = String(req.body?.planId || '');
  const plan = get('SELECT * FROM plans WHERE id = ? AND active = 1', planId);
  if (!plan) return bad(res, 'Plano indisponível.');
  if (req.body?.ageConfirmed !== true) return bad(res, 'Confirme que você tem 18 anos ou mais.');
  // Nome informado no checkout: a Efí não devolve o nome do pagador no
  // histórico, então é daqui (ou do webhook, na hora) que a conta ganha nome.
  const payerName = String(req.body?.name || '').trim().slice(0, 60);

  const ip = req.ip || 'unknown';
  if (!rateLimit(`checkout:${ip}`, 10, 10 * 60_000)) {
    return bad(res, 'Muitas tentativas. Aguarde alguns minutos.', 429);
  }

  pix.expireStalePayments();
  const userId = req.user ? req.user.id : null;
  const pending = userId
    ? get(
        `SELECT * FROM payments WHERE user_id = ? AND plan_id = ? AND status = 'pending' AND expires_at > ?
          ORDER BY created_at DESC LIMIT 1`,
        userId,
        planId,
        nowIso(),
      )
    : null;
  if (pending) {
    if (payerName && !pending.payer_name) {
      run('UPDATE payments SET payer_name = ? WHERE id = ?', payerName, pending.id);
      sync.syncPayment(pending.id).catch(() => {});
    }
    return res.json({
      payment: pix.paymentSummary(pending),
      qr: await pix.qrDataUrl(pending.pix_payload),
    });
  }

  try {
    const payment = await pix.createPayment(userId, planId);
    if (payerName) {
      run('UPDATE payments SET payer_name = ? WHERE id = ?', payerName, payment.id);
      sync.syncPayment(payment.id).catch(() => {});
    }
    res.status(201).json({
      payment: {
        id: payment.id,
        txid: payment.txid,
        amountCents: payment.amountCents,
        status: 'pending',
        provider: payment.provider,
        pixPayload: payment.payload,
        expiresAt: payment.expiresAt,
        plan: { id: plan.id, name: plan.name, days: plan.days, hours: plan.hours || 0 },
      },
      qr: payment.qr,
    });
  } catch (error) {
    return bad(res, error.message || 'Não foi possível gerar o Pix.', error.status || 500);
  }
});

// Polling público da tela do Pix (o txid longo é a prova de posse).
// Ao identificar o pagamento: cria/loga a conta e libera o /vip.
router.get('/payments/:txid', async (req, res) => {
  pix.expireStalePayments();
  let payment = await pix.getPaymentByTxidAsync(req.params.txid);
  if (!payment) return bad(res, 'Pagamento não encontrado.', 404);

  if (payment.status === 'pending' && payment.provider === 'efi') {
    await pix.refreshPaymentFromEfi(payment);
    payment = await pix.getPaymentByTxidAsync(req.params.txid);
  }

  let claimed = false;
  if (payment.status === 'paid' && payment.user_id) {
    const token = createSession(payment.user_id);
    await sync.syncSession(token).catch(() => {});
  await sync.restoreSession(token).catch(() => {});
    setSessionCookie(res, token);
    claimed = true;
  }

  res.json({
    payment: pix.paymentSummary(payment),
    qr: payment.status === 'pending' ? await pix.qrDataUrl(payment.pix_payload) : null,
    claimed,
    isVip: payment.status === 'paid',
  });
});

// ------------------------------------------------------------------- chat
router.get('/chat/history', requireAuth, (req, res) => {
  const rows = all('SELECT * FROM messages WHERE user_id = ? ORDER BY created_at ASC LIMIT 500', req.user.id);
  run(
    "UPDATE messages SET read_at = ? WHERE user_id = ? AND sender = 'admin' AND read_at IS NULL",
    nowIso(),
    req.user.id,
  );
  res.json({
    greeting: getSetting('chat_greeting', ''),
    messages: rows.map((row) => ({
      id: row.id,
      sender: row.sender,
      body: row.body,
      createdAt: row.created_at,
      readAt: row.read_at,
    })),
  });
});

router.post('/chat/message', requireAuth, (req, res) => {
  const body = String(req.body?.body || '').trim().slice(0, 2000);
  if (!body) return bad(res, 'Escreva uma mensagem.');
  if (!rateLimit(`chat:${req.user.id}`, 30, 60_000)) return bad(res, 'Calma aí! Aguarde um instante.', 429);
  const id = uid('msg_');
  run(
    "INSERT INTO messages (id, user_id, sender, body, created_at) VALUES (?, ?, 'user', ?, ?)",
    id,
    req.user.id,
    body,
    nowIso(),
  );
  sync.syncMessage(id).catch(() => {});
  const row = get('SELECT * FROM messages WHERE id = ?', id);
  const message = { id: row.id, userId: row.user_id, sender: row.sender, body: row.body, createdAt: row.created_at };
  try {
    require('./chat').deliverToAdmins({
      type: 'admin:new',
      userId: req.user.id,
      userName: req.user.name,
      message,
    });
  } catch {
    // ws opcional
  }
  // Push para o admin quando o assinante escreve (mesmo sem WS conectado).
  push
    .sendToUser(config.adminUserId, {
      title: `Nova mensagem de ${req.user.name || 'assinante'}`,
      body: body.length > 90 ? body.slice(0, 90) + '…' : body,
      url: '/admin',
      tag: 'admin-chat',
    })
    .catch(() => {});
  res.status(201).json({ message });
});

// ------------------------------------------------------------------- push
router.get('/push/key', (req, res) => {
  res.json({ publicKey: push.getPublicKey() });
});

router.post('/push/subscribe', requireAuth, (req, res) => {
  try {
    push.saveSubscription(req.user.id, req.body?.subscription);
    res.status(201).json({ ok: true });
  } catch (error) {
    bad(res, error.message || 'Não foi possível ativar as notificações.');
  }
});

router.post('/push/unsubscribe', requireAuth, (req, res) => {
  const endpoint = String(req.body?.endpoint || '');
  if (endpoint) push.removeSubscription(endpoint);
  res.json({ ok: true });
});

// ---------------------------------------------------------- notifications
router.get('/notifications', requireAuth, (req, res) => {
  const rows = all(
    `SELECT * FROM notifications WHERE user_id IS NULL OR user_id = ? ORDER BY created_at DESC LIMIT 40`,
    req.user.id,
  );
  res.json({
    items: rows.map((row) => ({
      id: row.id,
      title: row.title,
      body: row.body,
      createdAt: row.created_at,
    })),
  });
});

module.exports = router;
