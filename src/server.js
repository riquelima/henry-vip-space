'use strict';

const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const http = require('node:http');
const express = require('express');
const config = require('./config');
require('./db');
const { attachUser, createSession, setSessionCookie, isVip } = require('./auth');
const apiRouter = require('./api');
const { router: adminRouter } = require('./admin');
const { setupChat } = require('./chat');
const push = require('./push');
const sync = require('./supabase-sync');
const pix = require('./pix');

push.init();
// Espelha o estado atual no Supabase (tabelas hv_*) sem bloquear o boot.
if (sync.isConfigured()) {
  sync
    .syncBootstrap()
    .then((r) => console.log(`[supabase-sync] bootstrap: ${r.jobs || 0} registros sincronizados`))
    .catch((error) => console.warn('[supabase-sync] bootstrap falhou:', error.message));
}

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

// Origem do R2 liberada no CSP: a mídia é entregue por URL assinada direto do
// bucket, fora da Vercel (menos Fast Origin Transfer). A URL assinada usa o
// host estilo virtual (bucket.conta.r2...), então libera as duas formas.
const r2Origin = process.env.R2_ENDPOINT
  ? new URL(process.env.R2_ENDPOINT).origin
  : process.env.R2_ACCOUNT_ID
    ? `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`
    : '';
const r2BucketOrigin =
  r2Origin && process.env.R2_BUCKET ? `https://${process.env.R2_BUCKET}.${new URL(r2Origin).host}` : '';
const r2Src = [...new Set([r2Origin, r2BucketOrigin].filter(Boolean))].join(' ');
// Tokenização de cartão da Efí (biblioteca roda no navegador): tokenizador +
// fingerprint de antifraude.
const efiCardSrc = 'https://tokenizer.sejaefi.com.br https://device.clearsale.com.br https://web.fpcs-monitor.com.br';

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  if (config.isProd) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self' " + efiCardSrc,
      "style-src 'self' 'unsafe-inline'",
      `img-src 'self' data: blob:${r2Src ? ` ${r2Src}` : ''}`,
      `media-src 'self' blob:${r2Src ? ` ${r2Src}` : ''}`,
      "font-src 'self' data:",
      `connect-src 'self' ws: wss: ${efiCardSrc} https://cobrancas.api.efipay.com.br https://cobrancas-h.api.efipay.com.br`,
      "frame-ancestors 'self'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join('; '),
  );
  next();
});

app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: false, limit: '1mb' }));
app.use(attachUser);

app.use((req, res, next) => {
  if (req.path.startsWith('/api')) res.setHeader('Cache-Control', 'no-store');
  next();
});

app.use('/assets', express.static(path.join(config.publicDir, 'assets'), { maxAge: config.isProd ? '1h' : 0 }));
app.use('/icons', express.static(path.join(config.publicDir, 'icons'), { maxAge: config.isProd ? '7d' : 0 }));
// Font Awesome Free (self-hosted, vendor/)
app.use('/vendor/fontawesome', express.static(path.join(config.publicDir, 'vendor', 'fontawesome'), { maxAge: config.isProd ? '7d' : 0 }));
app.use('/vendor/gsap', express.static(path.join(config.publicDir, 'vendor', 'gsap'), { maxAge: config.isProd ? '7d' : 0 }));
app.use('/vendor/fonts', express.static(path.join(config.publicDir, 'vendor', 'fonts'), { maxAge: config.isProd ? '7d' : 0 }));

app.get('/favicon.svg', (req, res) => res.type('image/png').sendFile(path.join(config.publicDir, 'icons', 'favicon-32.png')));
app.get('/favicon.ico', (req, res) => res.type('image/png').sendFile(path.join(config.publicDir, 'icons', 'favicon-32.png')));
app.get('/og-image.jpg', (req, res) => res.sendFile(path.join(config.publicDir, 'og-image.jpg')));
app.get('/robots.txt', (req, res) => res.type('text/plain').sendFile(path.join(config.publicDir, 'robots.txt')));
app.get('/manifest.webmanifest', (req, res) =>
  res.type('application/manifest+json').sendFile(path.join(config.publicDir, 'manifest.webmanifest')),
);
// Manifest próprio do painel: instalado pelo /admin, abre no /admin.
app.get('/admin.webmanifest', (req, res) => {
  let base = {};
  try {
    base = JSON.parse(fs.readFileSync(path.join(config.publicDir, 'manifest.webmanifest'), 'utf8'));
  } catch {}
  res.type('application/manifest+json').json({
    ...base,
    id: '/admin',
    name: 'Henry VIP Admin',
    short_name: 'HV Admin',
    description: 'Painel do administrador do Henry VIP Space.',
    start_url: '/admin',
    scope: '/',
  });
});
function swVersion() {
  // Hash dos assets principais: qualquer mudança de CSS/JS muda a versão do
  // SW automaticamente (o navegador detecta o novo sw.js e oferece update).
  const files = [
    path.join(config.publicDir, 'assets', 'app.css'),
    path.join(config.publicDir, 'assets', 'common.js'),
    path.join(config.publicDir, 'assets', 'home.js'),
    path.join(config.publicDir, 'assets', 'vip.js'),
    path.join(config.publicDir, 'assets', 'pix.js'),
    path.join(config.publicDir, 'assets', 'assinar.js'),
    path.join(config.publicDir, 'assets', 'conta.js'),
    path.join(config.publicDir, 'assets', 'chat.js'),
    path.join(config.publicDir, 'assets', 'auth.js'),
    path.join(config.publicDir, 'vendor', 'gsap', 'gsap.min.js'),
    path.join(config.publicDir, 'vendor', 'fontawesome', 'css', 'all.min.css'),
  ];
  const hash = crypto.createHash('sha256');
  hash.update('barras-opacas-v2');
  for (const file of files) {
    try {
      hash.update(fs.readFileSync(file));
    } catch {}
  }
  return `hv-${hash.digest('hex').slice(0, 10)}`;
}

app.get('/sw.js', (req, res) => {
  res.setHeader('Service-Worker-Allowed', '/');
  res.setHeader('Cache-Control', 'no-cache');
  res.type('application/javascript');
  // Template com nome próprio: um public/sw.js estático venceria esta rota na Vercel.
  const candidates = [
    path.join(config.publicDir, 'sw-template.js'),
    path.join(__dirname, 'sw.template.js'),
    path.join(config.publicDir, 'sw.js'),
  ];
  for (const file of candidates) {
    try {
      const source = fs.readFileSync(file, 'utf8');
      res.send(source.replace(/const VERSION = '[^']*';/, `const VERSION = '${swVersion()}';`));
      return;
    } catch {}
  }
  res.status(404).end();
});

// Sem tela de cadastro: quem procura criar conta vai direto pro Pix
// (a conta é criada automaticamente quando o pagamento é identificado).
app.get('/criar-conta', (req, res) => res.redirect(302, '/assinar'));

const pages = {
  '/': 'index.html',
  '/entrar': 'entrar.html',
  '/assinar': 'assinar.html',
  '/pix': 'pix.html',
  '/vip': 'vip.html',
  '/chat': 'chat.html',
  '/conta': 'conta.html',
  '/admin': 'admin.html',
};

app.get(Object.keys(pages), async (req, res, next) => {
  // Pós-Pix: /vip?txid=... cria a sessão no servidor (não depende de cookie
  // prévio nem de localStorage), em qualquer instância ou domínio.
  if (!req.user && req.path === '/vip' && req.query.txid) {
    try {
      const payment = await pix.getPaymentByTxidAsync(String(req.query.txid));
      if (payment && payment.status === 'paid' && payment.user_id) {
        const token = createSession(payment.user_id);
        await sync.syncSession(token).catch(() => {});
        setSessionCookie(res, token);
        return res.redirect('/vip');
      }
    } catch {}
  }
  const protectedPage = ['/vip', '/chat', '/conta'].includes(req.path);
  if (protectedPage && !req.user) {
    return res.redirect(`/entrar?next=${encodeURIComponent(req.path)}`);
  }
  // Admin nunca cai na área do assinante (use ?as_user=1 para pré-visualizar).
  if (protectedPage && req.user && req.user.role === 'admin' && req.query.as_user !== '1') {
    return res.redirect('/admin');
  }
  // /vip é exclusivo de assinante com acesso válido: logado sem assinatura
  // volta pro checkout (antes via só a casca da página).
  if (req.path === '/vip' && req.user && req.user.role !== 'admin' && !isVip(req.user)) {
    return res.redirect('/assinar');
  }
  const file = pages[req.path];
  if (!file) return next();
  res.setHeader('Cache-Control', 'no-cache');
  // Versão nos assets (?v=hash): o HTML é sempre da rede; com URL nova o
  // Service Worker antigo não serve CSS/JS velhos do cache.
  let html = fs.readFileSync(path.join(config.publicDir, file), 'utf8');
  const version = swVersion();
  html = html.replace(/(href|src)="(\/assets\/[^"?]+\.(?:css|js))"/g, (m, attr, url) => `${attr}="${url}?v=${version}"`);
  if (req.query.embed === '1') {
    // Tela embutida no deck de abas: a barra inferior é a do documento de cima.
    html = html.replace('</head>', '  <style>.bottom-nav{display:none!important}</style>\n</head>');
  }
  res.type('html').send(html);
});

app.get('/api/health', (req, res) => res.json({ ok: true, app: 'Henry VIP Space' }));
app.use('/api', apiRouter);
app.use('/api', adminRouter);

app.use('/api', (req, res) => res.status(404).json({ error: 'Rota não encontrada.' }));

app.use((req, res) => {
  if (req.method === 'GET' && req.accepts('html')) {
    return res.status(404).sendFile(path.join(config.publicDir, '404.html'));
  }
  res.status(404).json({ error: 'Não encontrado.' });
});

// eslint-disable-next-line no-unused-vars
app.use((error, req, res, next) => {
  console.error('[error]', error.message);
  const isMulter = error && error.name === 'MulterError';
  const status = isMulter ? 400 : error.status || 500;
  const message = isMulter
    ? error.code === 'LIMIT_FILE_SIZE'
      ? 'Arquivo grande demais (máximo 320 MB).'
      : 'Falha no envio do arquivo.'
    : error.message || 'Erro interno.';
  if (req.path.startsWith('/api')) {
    return res.status(status).json({ error: config.isProd && status === 500 ? 'Erro interno.' : message });
  }
  res.status(status).send(config.isProd ? 'Erro interno.' : `Erro: ${message}`);
});

// Local/VPS: servidor HTTP próprio + WebSocket do chat.
// Vercel (serverless): exporta o app Express; o chat cai para o fallback REST.
if (require.main === module) {
  const server = http.createServer(app);
  setupChat(server);
  server.listen(config.port, () => {
    console.log(`\n  Henry VIP Space`);
    console.log(`  → http://localhost:${config.port}`);
    console.log(`  → admin: ${config.adminEmail}`);
    console.log(`  → painel: http://localhost:${config.port}/admin\n`);
  });
}

module.exports = app;
