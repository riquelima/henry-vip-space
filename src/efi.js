'use strict';

// Efí (FBank) API Pix client — portado do sistema Diamante
// (Clone Martins Premios/lib/efi.mjs), simplificado para cobranças.
//
// Toda requisição usa mTLS com o certificado da conta Efí.
// Credenciais ficam no .env (nunca no código):
//   EFI_CLIENT_ID, EFI_CLIENT_SECRET
//   EFI_ENV                  "production" ou "homolog" (default homolog)
//   EFI_CERT_P12_BASE64      certificado .p12 em base64
//   EFI_CERT_PASSPHRASE      senha do p12 (geralmente vazia)
//   EFI_CERT_PEM, EFI_KEY_PEM  alternativa PEM
//   EFI_PIX_KEY              chave Pix da conta
//   EFI_WEBHOOK_URL          URL registrada na Efí (com ?hmac=...&ignorar=)
//   EFI_WEBHOOK_HMAC         segredo compartilhado do webhook
//   EFI_WEBHOOK_SKIP_MTLS    "1" quando o host não valida o cert do cliente

const https = require('node:https');
const crypto = require('node:crypto');

const EFI_HOMOLOG_BASE = 'https://pix-h.api.efipay.com.br';
const EFI_PRODUCTION_BASE = 'https://pix.api.efipay.com.br';

function centsToAmount(cents) {
  const n = Math.max(0, Math.round(Number(cents) || 0));
  return `${Math.floor(n / 100)}.${String(n % 100).padStart(2, '0')}`;
}

function amountToCents(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.round(value * 100);
  if (typeof value !== 'string') return 0;
  const raw = value.trim();
  if (!raw) return 0;
  let normalized = raw;
  if (raw.includes(',') && raw.includes('.')) {
    normalized = raw.replace(/\./g, '').replace(',', '.');
  } else if (raw.includes(',')) {
    normalized = raw.replace(',', '.');
  }
  const num = Number(normalized.replace(/[^\d.-]/g, ''));
  return Number.isFinite(num) ? Math.round(num * 100) : 0;
}

function efiConfigFromEnv(env = process.env) {
  return {
    clientId: env.EFI_CLIENT_ID || '',
    clientSecret: env.EFI_CLIENT_SECRET || '',
    sandbox: String(env.EFI_ENV || 'homolog').toLowerCase() !== 'production',
    pfxBase64: env.EFI_CERT_P12_BASE64 || '',
    passphrase: env.EFI_CERT_PASSPHRASE || '',
    certPem: env.EFI_CERT_PEM || '',
    keyPem: env.EFI_KEY_PEM || '',
    pixKey: env.EFI_PIX_KEY || '',
    webhookUrl: env.EFI_WEBHOOK_URL || '',
    webhookHmac: env.EFI_WEBHOOK_HMAC || '',
    webhookSkipMtls: env.EFI_WEBHOOK_SKIP_MTLS === '1',
  };
}

function isEfiConfigured(env = process.env) {
  const cfg = efiConfigFromEnv(env);
  const hasCert = Boolean(cfg.pfxBase64 || (cfg.certPem && cfg.keyPem));
  return Boolean(cfg.clientId && cfg.clientSecret && hasCert && cfg.pixKey);
}

function tlsOptions(config) {
  if (config.pfxBase64) {
    return {
      pfx: Buffer.from(config.pfxBase64, 'base64'),
      passphrase: config.passphrase || '',
    };
  }
  return { cert: config.certPem, key: config.keyPem };
}

function defaultTransport(config) {
  return (method, path, headers, body) =>
    new Promise((resolve, reject) => {
      const req = https.request(
        {
          method,
          hostname: new URL(config.sandbox ? EFI_HOMOLOG_BASE : EFI_PRODUCTION_BASE).hostname,
          port: 443,
          path,
          headers: {
            ...headers,
            ...(body !== undefined ? { 'Content-Length': Buffer.byteLength(body) } : {}),
          },
          ...tlsOptions(config),
          timeout: 30_000,
        },
        (res) => {
          const chunks = [];
          res.on('data', (chunk) => chunks.push(chunk));
          res.on('end', () =>
            resolve({
              status: res.statusCode,
              body: Buffer.concat(chunks).toString('utf8'),
            }),
          );
        },
      );
      req.on('timeout', () => req.destroy(new Error('Efí request timeout')));
      req.on('error', reject);
      if (body !== undefined) req.write(body);
      req.end();
    });
}

let clientCache = null;
let clientCacheKey = '';

function createEfiClient(config, options = {}) {
  const transport = options.transport || defaultTransport(config);
  const now = options.now || Date.now;
  let tokenCache = { token: null, expiresAt: 0 };

  async function token(force = false) {
    if (!force && tokenCache.token && now() < tokenCache.expiresAt - 60_000) {
      return tokenCache.token;
    }
    const basic = Buffer.from(`${config.clientId}:${config.clientSecret}`).toString('base64');
    const res = await transport(
      'POST',
      '/oauth/token',
      {
        Authorization: `Basic ${basic}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      JSON.stringify({ grant_type: 'client_credentials' }),
    );
    let parsed = null;
    try {
      parsed = JSON.parse(res.body || 'null');
    } catch {
      parsed = null;
    }
    if (res.status < 200 || res.status >= 300 || !parsed?.access_token) {
      const detail = parsed?.error_description || parsed?.error || String(res.body || '').slice(0, 200);
      throw new Error(`Efí oauth falhou (${res.status})${detail ? `: ${detail}` : ''}`);
    }
    tokenCache = {
      token: parsed.access_token,
      expiresAt: now() + (Number(parsed.expires_in) || 3600) * 1000,
    };
    return tokenCache.token;
  }

  async function request(method, path, body, extraHeaders = {}) {
    const send = async (forceToken) => {
      const headers = {
        Accept: 'application/json',
        ...extraHeaders,
        Authorization: `Bearer ${await token(forceToken)}`,
      };
      let payload;
      if (body !== undefined) {
        headers['Content-Type'] = 'application/json';
        payload = JSON.stringify(body);
      }
      return transport(method, path, headers, payload);
    };

    let res = await send(false);
    if (res.status === 401) {
      tokenCache = { token: null, expiresAt: 0 };
      res = await send(true);
    }
    let parsed = null;
    try {
      parsed = res.body ? JSON.parse(res.body) : null;
    } catch {
      parsed = null;
    }
    if (res.status < 200 || res.status >= 300) {
      const msg =
        parsed?.mensagem ||
        parsed?.message ||
        parsed?.error_description ||
        parsed?.error ||
        res.body ||
        `HTTP ${res.status}`;
      const err = new Error(`Efí ${method} ${path} falhou (${res.status}): ${msg}`);
      err.status = res.status;
      err.payload = parsed;
      throw err;
    }
    return parsed;
  }

  return {
    config,

    // POST /v2/cob — cobrança imediata, txid gerado pela Efí.
    async createImmediateCharge({ amountCents, description, expirationSeconds = 1800 }) {
      const body = {
        calendario: { expiracao: Math.max(60, Number(expirationSeconds) || 1800) },
        valor: { original: centsToAmount(amountCents) },
        chave: config.pixKey,
      };
      if (description) body.solicitacaoPagador = String(description).slice(0, 140);
      return request('POST', '/v2/cob', body);
    },

    // GET /v2/cob/:txid — fonte da verdade do status do pagamento.
    async getCharge(txid) {
      return request('GET', `/v2/cob/${encodeURIComponent(txid)}`);
    },

    // GET /v2/cob?inicio=&fim= — lista as cobranças da conta (janela máx. 30 dias).
    async listCharges({ inicio, fim, pagina = 1, itensPorPagina = 100 } = {}) {
      const qs = new URLSearchParams();
      if (inicio) qs.set('inicio', inicio);
      if (fim) qs.set('fim', fim);
      qs.set('paginacao.paginaAtual', String(pagina));
      qs.set('paginacao.itensPorPagina', String(itensPorPagina));
      return request('GET', `/v2/cob?${qs.toString()}`);
    },

    // GET /v2/pix?inicio=&fim= — lista os Pix efetivamente recebidos.
    async listReceivedPix({ inicio, fim, pagina = 1, itensPorPagina = 100 } = {}) {
      const qs = new URLSearchParams();
      if (inicio) qs.set('inicio', inicio);
      if (fim) qs.set('fim', fim);
      qs.set('paginacao.paginaAtual', String(pagina));
      qs.set('paginacao.itensPorPagina', String(itensPorPagina));
      return request('GET', `/v2/pix?${qs.toString()}`);
    },

    // GET /v2/pix/:e2eId — detalhe de um Pix recebido.
    async getReceivedPix(e2eId) {
      return request('GET', `/v2/pix/${encodeURIComponent(e2eId)}`);
    },

    // PUT /v2/webhook/:chave — registra a URL de webhook na Efí.
    async configWebhook({ url = config.webhookUrl, chave = config.pixKey, skipMtls = config.webhookSkipMtls } = {}) {
      return request(
        'PUT',
        `/v2/webhook/${encodeURIComponent(chave)}`,
        { webhookUrl: url },
        { 'x-skip-mtls-checking': skipMtls ? 'true' : 'false' },
      );
    },
  };
}

function getEfiClient() {
  const config = efiConfigFromEnv();
  const key = [config.clientId, config.sandbox ? 'homolog' : 'production', config.pixKey].join('|');
  if (!clientCache || clientCacheKey !== key) {
    clientCache = createEfiClient(config);
    clientCacheKey = key;
  }
  return clientCache;
}

// --------------------------------------------------------------- webhook
function verifySecret(received, expected) {
  if (!expected) return false;
  const a = Buffer.from(String(received || ''));
  const b = Buffer.from(String(expected));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function extractPixEvents(body) {
  const items = Array.isArray(body?.pix) ? body.pix : [];
  return items.map((item) => ({
    txid: item?.txid ? String(item.txid) : '',
    endToEndId: item?.endToEndId ? String(item.endToEndId) : '',
    valorCents: amountToCents(item?.valor),
    pagadorNome: item?.pagador?.nome ? String(item.pagador.nome) : '',
  }));
}

// Interpreta GET /v2/cob/:txid: pago somente com status CONCLUIDA ou pix presente.
function paidChargeInfo(charge, endToEndId) {
  const list = Array.isArray(charge?.pix) ? charge.pix : [];
  let paidPix = null;
  if (list.length) {
    paidPix = endToEndId
      ? list.find((p) => String(p?.endToEndId || '') === endToEndId) || null
      : list[0];
    if (!paidPix) paidPix = list[0];
  }
  const status = String(charge?.status || '').toUpperCase();
  const paid = status === 'CONCLUIDA' || Boolean(paidPix);
  return {
    paid,
    status,
    valorCents: paidPix ? amountToCents(paidPix.valor) : 0,
    payerName: paidPix?.pagador?.nome ? String(paidPix.pagador.nome) : '',
  };
}

module.exports = {
  centsToAmount,
  amountToCents,
  efiConfigFromEnv,
  isEfiConfigured,
  createEfiClient,
  getEfiClient,
  tlsOptions,
  verifySecret,
  extractPixEvents,
  paidChargeInfo,
};
