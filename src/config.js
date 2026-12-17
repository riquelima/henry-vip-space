'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

function loadEnv(file = path.join(ROOT, '.env')) {
  if (!fs.existsSync(file)) return;
  const text = fs.readFileSync(file, 'utf8');
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

loadEnv();

// Na Vercel o filesystem do projeto é somente-leitura: dados vão para /tmp.
const onVercel = Boolean(process.env.VERCEL);
const stateRoot = process.env.STATE_DIR || (onVercel ? '/tmp/henry-vip' : ROOT);

const config = {
  root: ROOT,
  onVercel,
  port: Number(process.env.PORT || 3000),
  appUrl: process.env.APP_URL || `http://localhost:${process.env.PORT || 3000}`,
  env: process.env.NODE_ENV || 'development',
  isProd: process.env.NODE_ENV === 'production',
  sessionSecret: process.env.SESSION_SECRET || 'dev-session-secret-change-me',
  mediaSecret: process.env.MEDIA_SECRET || process.env.SESSION_SECRET || 'dev-media-secret',
  webhookSecret: process.env.WEBHOOK_SECRET || 'dev-webhook-secret',
  adminEmail: (process.env.ADMIN_EMAIL || 'admin@henryvip.space').toLowerCase(),
  adminPassword: process.env.ADMIN_PASSWORD || 'HenryVip@2026',
  adminName: process.env.ADMIN_NAME || 'Henry Lima',
  // ID fixo do admin espelhado: sem ele cada instância fria criaria um admin
  // novo, a sessão não sincronizaria e o painel deslogaria ao trocar de
  // instância. Com o id canônico, a sessão restaura como a dos assinantes.
  adminUserId: process.env.ADMIN_USER_ID || '',
  dataDir: path.join(stateRoot, 'data'),
  storageDir: path.join(stateRoot, 'storage'),
  mediaDir: path.join(stateRoot, 'storage', 'media'),
  posterDir: path.join(stateRoot, 'storage', 'posters'),
  tmpDir: path.join(stateRoot, 'storage', 'tmp'),
  publicDir: path.join(ROOT, 'public'),
};

// Em produção (Vercel) não aceita segredo padrão do código: sem as variáveis
// reais no ambiente, falha na hora de subir em vez de usar valor conhecido.
if (onVercel) {
  const missing = ['SESSION_SECRET', 'MEDIA_SECRET', 'ADMIN_PASSWORD'].filter((k) => !process.env[k]);
  if (missing.length) {
    throw new Error(`Segredos ausentes no ambiente de produção: ${missing.join(', ')}`);
  }
}

for (const dir of [config.dataDir, config.storageDir, config.mediaDir, config.posterDir, config.tmpDir]) {
  fs.mkdirSync(dir, { recursive: true });
}

module.exports = config;
