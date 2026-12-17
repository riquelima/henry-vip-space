'use strict';

// Reconcilia os pagamentos espelhados com a Efí (fonte da verdade do dinheiro).
//
// Para cada pagamento marcado como pago:
// - relê a cobrança na Efí (GET /v2/cob/:txid);
// - CONCLUIDA  -> mantém pago, corrige paid_at e religa conta/assinatura
//                 quando ficou órfão (repairPaidPayment);
// - não paga   -> volta o status para o que a Efí diz (nada de acesso de graça);
// - sem cobrança na Efí (BR Code estático) -> NÃO mexe, apenas relata, porque
//   não há como provar o recebimento pela API.
//
// Uso: node scripts/efi-reconcile.js [--dry]
// Nada é apagado; só corrige status/vínculos e espelha no Supabase.

const config = require('../src/config'); // carrega o .env antes do cliente Efí
void config;
const efi = require('../src/efi');
const pix = require('../src/pix');
const sync = require('../src/supabase-sync');
const { get, all, run, uid, nowIso } = require('../src/db');

const dry = process.argv.includes('--dry');

async function main() {
  if (!efi.isEfiConfigured()) {
    console.error('Efí não configurada neste ambiente.');
    process.exit(1);
  }
  const client = efi.getEfiClient();
  const mirror = (await sync.fetchMirror('hv_payments', 'select=id,txid,status,amount_cents,provider&limit=2000')) || [];
  const pagos = mirror.filter((p) => p.status === 'paid');

  const confirmados = [];
  const semCobranca = [];
  const recusados = [];

  for (const row of pagos) {
    let detail = null;
    try {
      detail = await client.getCharge(row.txid);
    } catch {
      semCobranca.push(row);
      continue;
    }
    const info = efi.paidChargeInfo(detail);
    if (!info.paid) {
      recusados.push(row);
      continue;
    }
    confirmados.push({ row, detail, info });
  }

  console.log(`pagamentos pagos no espelho: ${pagos.length}`);
  console.log(`  confirmados na Efí: ${confirmados.length}`);
  console.log(`  sem cobrança na Efí (estático): ${semCobranca.length}`);
  console.log(`  cobrança existe mas não paga: ${recusados.length}`);

  for (const { row, detail, info } of confirmados) {
    const payment = await pix.getPaymentByTxidAsync(row.txid);
    if (!payment) continue;
    const pixInfo = Array.isArray(detail.pix) ? detail.pix[0] : null;
    const paidAt = pixInfo?.horario || payment.paid_at || nowIso();
    if (payment.status !== 'paid' || !payment.paid_at) {
      if (!dry) {
        run("UPDATE payments SET status = 'paid', paid_at = ? WHERE id = ?", paidAt, payment.id);
        await sync.syncPayment(payment.id).catch(() => {});
      }
    }
    if (!payment.user_id && !dry) {
      await pix.repairPaidPayment(get('SELECT * FROM payments WHERE id = ?', payment.id)).catch((e) => {
        console.warn(`  ${row.txid.slice(0, 8)}: falha ao reparar: ${e.message}`);
      });
    }
    void info;
  }

  for (const row of recusados) {
    const payment = await pix.getPaymentByTxidAsync(row.txid);
    if (!payment) continue;
    const backTo = payment.expires_at && payment.expires_at < nowIso() ? 'expired' : 'pending';
    if (!dry) {
      run('UPDATE payments SET status = ?, paid_at = NULL WHERE id = ?', backTo, payment.id);
      await sync.syncPayment(payment.id).catch(() => {});
    }
    console.log(`  desmarcado: ${row.txid.slice(0, 8)} (Efí não confirma) -> ${backTo}`);
  }

  // Pix que entraram na conta Efí mas nunca viraram registro: importa os que
  // têm cara de plano (>= R$ 5) criando pagamento pago + conta + assinatura.
  const recebidos = [];
  let pagina = 1;
  let total = Infinity;
  const inicio = new Date(Date.now() - 29 * 86400_000).toISOString();
  while (recebidos.length < total) {
    const r = await client.listReceivedPix({ inicio, fim: new Date().toISOString(), pagina, itensPorPagina: 10 });
    total = r.parametros?.paginacao?.quantidadeTotalDeItens ?? 0;
    if (!(r.pix || []).length) break;
    recebidos.push(...r.pix);
    pagina += 1;
  }
  const known = new Set(mirror.map((p) => String(p.txid).toLowerCase()));
  const plans = all('SELECT * FROM plans WHERE active = 1 ORDER BY price_cents ASC');
  const inferPlan = (cents) => {
    const byBand = plans.find((p) => p.price_cents >= cents) || plans[plans.length - 1];
    return byBand ? byBand.id : plans[0]?.id;
  };
  for (const r of recebidos) {
    if (known.has(String(r.txid).toLowerCase())) continue;
    const cents = efi.amountToCents(r.valor);
    if (cents < 500) {
      console.log(`  recebido pequeno ignorado: R$ ${(cents / 100).toFixed(2)} em ${String(r.horario).slice(0, 10)}`);
      continue;
    }
    if (dry) {
      console.log(`  [dry] importaria R$ ${(cents / 100).toFixed(2)} de ${String(r.horario).slice(0, 10)}`);
      continue;
    }
    const id = uid('pay_');
    run(
      `INSERT INTO payments (id, user_id, plan_id, txid, amount_cents, status, pix_payload, provider, created_at, expires_at, paid_at)
       VALUES (?, NULL, ?, ?, ?, 'paid', 'importado da Efí', 'efi', ?, ?, ?)`,
      id,
      inferPlan(cents),
      r.txid,
      cents,
      r.horario,
      r.horario,
      r.horario,
    );
    const res = await pix.repairPaidPayment(get('SELECT * FROM payments WHERE id = ?', id));
    console.log(`  importado: R$ ${(cents / 100).toFixed(2)} em ${String(r.horario).slice(0, 10)} -> conta ${res?.userId || '?'}`);
  }

  if (semCobranca.length) {
    console.log('sem cobrança na Efí (BR Code estático, não dá pra verificar pela API):');
    for (const row of semCobranca) console.log(`  ${row.txid.slice(0, 8)} · R$ ${(row.amount_cents / 100).toFixed(2)}`);
  }
  console.log(dry ? '[dry] nada foi gravado.' : 'concluído.');
}

main().catch((error) => {
  console.error('FALHOU:', error.message);
  process.exit(1);
});
void config;
