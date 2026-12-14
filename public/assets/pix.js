/* checkout Pix — público: pagou → conta criada → abre o /vip */
(() => {
  'use strict';
  const { $, api, money, planDurationLabel, toast, me } = HV;

  const txid = new URLSearchParams(location.search).get('txid') || '';
  let timer = null;
  let pollTimer = null;
  let payment = null;
  let redirectTimer = null;

  function show(id) {
    for (const el of ['pixLoading', 'pixError', 'pixApp']) $('#' + el).classList.add('hidden');
    $('#' + id).classList.remove('hidden');
  }

  async function copyText(text, message) {
    try {
      await navigator.clipboard.writeText(text);
      toast(message || 'Copiado.', 'ok');
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      toast(message || 'Copiado.', 'ok');
    }
  }

  function startCountdown(expiresAt) {
    clearInterval(timer);
    const el = $('#countdown');
    const tick = () => {
      const left = new Date(expiresAt).getTime() - Date.now();
      if (left <= 0) {
        el.textContent = 'QR expirado.';
        clearInterval(timer);
        return;
      }
      const m = Math.floor(left / 60000);
      const s = Math.floor((left % 60000) / 1000);
      el.textContent = `Expira em ${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    };
    tick();
    timer = setInterval(tick, 1000);
  }

  function setStatusPill(text, cls) {
    const pill = $('#statusPill');
    const label = $('#statusText');
    if (label) label.textContent = text;
    if (pill) pill.className = `badge ${cls || ''}`.trim();
  }

  function render(data) {
    payment = data.payment;
    $('#planName').textContent = payment.plan
      ? `· ${payment.plan.name} (${planDurationLabel(payment.plan)})`
      : 'Acesso VIP';
    $('#planPrice').textContent = money(payment.amountCents);
    $('#pixCode').textContent = payment.pixPayload || '';
    $('#accessCode').textContent = payment.txid;
    if (data.qr) $('#qrImg').src = data.qr;

    if (payment.status === 'paid') {
      clearInterval(timer);
      clearInterval(pollTimer);
      pollTimer = null;
      setStatusPill('Pagamento confirmado', 'green');
      $('#countdown').textContent = 'Pago';
      $('#paidBox').classList.remove('hidden');
      $('#expiredBox').classList.add('hidden');
      $('#qrWrap').style.opacity = '0.35';
      $('#pixTitle').textContent = 'Tá dentro!';
      $('#pixSub').textContent = 'Teu acesso VIP foi liberado.';
      try {
        localStorage.setItem('hv_last_txid', payment.txid);
      } catch {}
      if (!redirectTimer) {
        // Splash de boas-vindas: logo + carregamento por ~3s e entra no VIP.
        const splash = $('#welcomeSplash');
        if (splash) {
          splash.classList.remove('hidden');
          splash.classList.add('run');
        }
        const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        redirectTimer = setTimeout(async () => {
          // Garante a sessão ativa antes de entrar no VIP: se o cookie da
          // liberação não colou (instância fria), reentra pelo código do Pix.
          try {
            const current = await me(true);
            if (!current.user) {
              await api('/api/auth/access', { method: 'POST', body: { txid: payment.txid } });
            }
          } catch {}
          location.href = '/vip?txid=' + encodeURIComponent(payment.txid);
        }, reduced ? 900 : 3000);
      }
    } else if (payment.status === 'expired') {
      clearInterval(timer);
      clearInterval(pollTimer);
      pollTimer = null;
      setStatusPill('Pix expirado', 'red');
      $('#expiredBox').classList.remove('hidden');
      $('#paidBox').classList.add('hidden');
    } else {
      setStatusPill('Aguardando Pix', '');
      startCountdown(payment.expiresAt);
    }
  }

  async function poll() {
    if (!txid) return;
    try {
      const data = await api(`/api/payments/${encodeURIComponent(txid)}`);
      render(data);
      if (data.payment.status !== 'pending') {
        clearInterval(pollTimer);
        pollTimer = null;
      }
    } catch {
      // falha transitória: mantém o polling
    }
  }

  async function start() {
    if (!txid) {
      $('#pixErrorText').textContent = 'Nenhuma cobrança informada.';
      return show('pixError');
    }
    try {
      localStorage.setItem('hv_last_txid', txid);
    } catch {}
    const accessEl = $('#accessCode');
    if (accessEl) accessEl.textContent = txid;
    try {
      const data = await api(`/api/payments/${encodeURIComponent(txid)}`);
      render(data);
      show('pixApp');
      if (data.payment.status === 'pending') {
        pollTimer = setInterval(poll, 4000);
      }
    } catch (error) {
      $('#pixErrorText').textContent = error.message;
      show('pixError');
    }
  }

  $('#copyBtn').addEventListener('click', async () => {
    await copyText($('#pixCode').textContent || '', 'Código Pix copiado.');
    $('#copyOk')?.classList.remove('hidden');
  });
  $('#copyAccessBtn').addEventListener('click', () => copyText($('#accessCode').textContent || '', 'Código de acesso copiado.'));
  $('#welcomeSplash')?.addEventListener('click', () => {
    if (redirectTimer) {
      clearTimeout(redirectTimer);
      redirectTimer = null;
    }
    location.href = '/vip' + (txid ? '?txid=' + encodeURIComponent(txid) : '');
  });
  start();
})();
