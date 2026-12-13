/* checkout Pix — público: pagou → conta criada → abre o /vip */
(() => {
  'use strict';
  const { $, api, money, toast } = HV;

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

  function render(data) {
    payment = data.payment;
    $('#planName').textContent = payment.plan?.name || 'Acesso VIP';
    $('#planPrice').textContent = money(payment.amountCents);
    $('#pixCode').textContent = payment.pixPayload || '';
    if (data.qr) $('#qrImg').src = data.qr;

    if (payment.status === 'paid') {
      clearInterval(timer);
      clearInterval(pollTimer);
      pollTimer = null;
      $('#statusText').textContent = 'Pagamento confirmado!';
      $('#statusRow').classList.add('hidden');
      $('#countdown').textContent = '';
      $('#paidBox').classList.remove('hidden');
      $('#expiredBox').classList.add('hidden');
      $('#qrWrap').style.opacity = '0.35';
      $('#pixTitle').textContent = 'Tá dentro!';
      $('#pixSub').textContent = 'Teu acesso VIP foi liberado.';
      $('#accessCode').textContent = payment.txid;
      try {
        localStorage.setItem('hv_last_txid', payment.txid);
      } catch {}
      if (!redirectTimer) {
        redirectTimer = setTimeout(() => {
          location.href = '/vip';
        }, 2600);
      }
    } else if (payment.status === 'expired') {
      clearInterval(timer);
      clearInterval(pollTimer);
      pollTimer = null;
      $('#statusRow').classList.add('hidden');
      $('#expiredBox').classList.remove('hidden');
      $('#paidBox').classList.add('hidden');
    } else {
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

  $('#copyBtn').addEventListener('click', () => copyText($('#pixCode').textContent || '', 'Código Pix copiado.'));
  $('#copyAccessBtn').addEventListener('click', () => copyText($('#accessCode').textContent || '', 'Código de acesso copiado.'));
  start();
})();
