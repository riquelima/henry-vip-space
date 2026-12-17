'use strict';

// API Cobranças da Efí (cartão de crédito + assinatura recorrente).
// Credenciais: EFI_CHARGES_CLIENT_ID / EFI_CHARGES_CLIENT_SECRET no .env
// (a API Cobranças usa o mesmo certificado mTLS da conta quando exigido).
//
// Fluxo de assinatura no cartão (recorrência):
//   POST /v1/plan                          cria o plano (interval em MESES)
//   POST /v1/plan/:id/subscription/one-step  cria a inscrição (itens, cliente)
//   POST /v1/subscription/:id/pay            define o cartão (payment_token)
//   POST /api/efi/notification              Efí avisa; GET /v1/notification/:token
//
// payment_token: gerado no NAVEGADOR pela biblioteca payment-token-efi
// (dados do cartão nunca passam por aqui).

const https = require('node:https');
const { efiConfigFromEnv, tlsOptions } = require('./efi');

const BASES = {
  production: 'https://cobrancas.api.efipay.com.br',
  homolog: 'https://cobrancas-h.api.efipay.com.br',
};

function chargesConfigFromEnv(env = process.env) {
  const pix = efiConfigFromEnv(env);
  return {
    clientId: env.EFI_CHARGES_CLIENT_ID || '',
    clientSecret: env.EFI_CHARGES_CLIENT_SECRET || '',
    sandbox: pix.sandbox,
    payeeCode: env.EFI_CHARGES_PAYEE_CODE || '',
  };
}

function isChargesConfigured(env = process.env) {
  const cfg = chargesConfigFromEnv(env);
  return Boolean(cfg.clientId && cfg.clientSecret);
}

function transportFor(baseUrl) {
  const hostname = new URL(baseUrl).hostname;
  const tls = tlsOptions(efiConfigFromEnv());
  return (method, path, headers, body) =>
    new Promise((resolve, reject) => {
      const req = https.request(
        {
          method,
          hostname,
          port: 443,
          path,
          headers: {
            ...headers,
            ...(body !== undefined ? { 'Content-Length': Buffer.byteLength(body) } : {}),
          },
          ...tls,
          timeout: 30_000,
        },
        (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
        },
      );
      req.on('timeout', () => req.destroy(new Error('Efí Cobranças timeout')));
      req.on('error', reject);
      if (body !== undefined) req.write(body);
      req.end();
    });
}

function createChargesClient(options = {}) {
  const cfg = options.config || chargesConfigFromEnv();
  const baseUrl = options.baseUrl || (cfg.sandbox ? BASES.homolog : BASES.production);
  const transport = options.transport || transportFor(baseUrl);
  let tokenCache = { token: null, expiresAt: 0 };

  async function token(force = false) {
    if (!force && tokenCache.token && Date.now() < tokenCache.expiresAt - 60_000) return tokenCache.token;
    const basic = Buffer.from(`${cfg.clientId}:${cfg.clientSecret}`).toString('base64');
    const res = await transport(
      'POST',
      '/v1/authorize',
      { Authorization: `Basic ${basic}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      JSON.stringify({ grant_type: 'client_credentials' }),
    );
    let parsed = null;
    try { parsed = JSON.parse(res.body || 'null'); } catch { parsed = null; }
    if (res.status < 200 || res.status >= 300 || !parsed?.access_token) {
      const detail = parsed?.error_description || parsed?.error || String(res.body || '').slice(0, 120);
      throw new Error(`Efí Cobranças oauth falhou (${res.status})${detail ? `: ${detail}` : ''}`);
    }
    tokenCache = { token: parsed.access_token, expiresAt: Date.now() + (Number(parsed.expires_in) || 600) * 1000 };
    return tokenCache.token;
  }

  async function request(method, path, body) {
    const send = async (force) => {
      const headers = { Accept: 'application/json', Authorization: `Bearer ${await token(force)}` };
      let payload;
      if (body !== undefined) {
        headers['Content-Type'] = 'application/json';
        payload = JSON.stringify(body);
      }
      return transport(method, path, headers, payload);
    };
    let res = await send(false);
    if (res.status === 401) { tokenCache = { token: null, expiresAt: 0 }; res = await send(true); }
    let parsed = null;
    try { parsed = res.body ? JSON.parse(res.body) : null; } catch { parsed = null; }
    if (res.status < 200 || res.status >= 300) {
      const msg = parsed?.error_description || parsed?.message || parsed?.error?.message || parsed?.error || String(res.body || '').slice(0, 200);
      const err = new Error(`Efí Cobranças ${method} ${path} falhou (${res.status}): ${msg}`);
      err.status = res.status;
      err.payload = parsed;
      throw err;
    }
    return parsed;
  }

  return {
    config: cfg,
    token,

    // Planos de assinatura (interval em MESES, repeats = nº de cobranças).
    createPlan({ name, interval = 1, repeats = 240 }) {
      return request('POST', '/v1/plan', { name, interval, repeats });
    },
    listPlans({ name, limit = 10, offset = 0 } = {}) {
      const qs = new URLSearchParams();
      if (name) qs.set('name', name);
      qs.set('limit', String(limit));
      qs.set('offset', String(offset));
      return request('GET', `/v1/plans?${qs.toString()}`);
    },

    // Inscrição no plano (cliente + itens). payment_token entra no /pay.
    createSubscriptionOneStep(planId, payload) {
      return request('POST', `/v1/plan/${encodeURIComponent(planId)}/subscription/one-step`, payload);
    },
    paySubscription(subscriptionId, payload) {
      return request('POST', `/v1/subscription/${encodeURIComponent(subscriptionId)}/pay`, payload);
    },
    getSubscription(subscriptionId) {
      return request('GET', `/v1/subscription/${encodeURIComponent(subscriptionId)}`);
    },
    cancelSubscription(subscriptionId) {
      return request('PUT', `/v1/subscription/${encodeURIComponent(subscriptionId)}/cancel`);
    },

    // Cobrança avulsa no cartão (planos curtos, ex.: 6h e 7 dias).
    chargeOneStep(payload) {
      return request('POST', '/v1/charge/one-step', payload);
    },
    getCharge(chargeId) {
      return request('GET', `/v1/charge/${encodeURIComponent(chargeId)}`);
    },

    // Notificação: a Efí manda um token; buscamos os eventos.
    getNotification(notificationToken) {
      return request('GET', `/v1/notification/${encodeURIComponent(notificationToken)}`);
    },
  };
}

let clientCache = null;
let clientCacheKey = '';
function getChargesClient() {
  const cfg = chargesConfigFromEnv();
  const key = `${cfg.clientId}|${cfg.sandbox ? 'h' : 'p'}`;
  if (!clientCache || clientCacheKey !== key) {
    clientCache = createChargesClient({ config: cfg });
    clientCacheKey = key;
  }
  return clientCache;
}

module.exports = {
  chargesConfigFromEnv,
  isChargesConfigured,
  createChargesClient,
  getChargesClient,
};
