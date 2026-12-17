/* assinar — checkout público: paga o Pix, conta criada ao identificar */
(() => {
  'use strict';
  const { $, $$, icon, api, money, escapeHtml, planDurationLabel, toast } = HV;

  for (const el of $$('[data-icon]')) el.innerHTML = icon(el.dataset.icon);
  const pixNote = $('[data-icon-pix]');
  if (pixNote) pixNote.innerHTML = icon('pix');
  for (const el of $$('.feature .fi[data-icon]')) el.innerHTML = icon(el.dataset.icon);

  const params = new URLSearchParams(location.search);
  let plans = [];
  let selected = params.get('plan') || '';

  function badgeClass(badge) {
    if (/escolhido/i.test(badge || '')) return 'badge-gold';
    if (/valor/i.test(badge || '')) return 'badge-pink';
    return '';
  }

  function setCheckoutLabel() {
    const btn = $('#checkoutBtn');
    const plan = plans.find((p) => p.id === selected);
    btn.disabled = false;
    btn.innerHTML = `${icon('pix')} Gerar Pix${plan ? ` · ${money(plan.priceCents)}` : ''}`;
  }

  function render() {
    const wrap = $('#planList');
    if (!plans.length) {
      wrap.innerHTML = '<div class="empty-state"><strong>Nenhum plano ativo</strong>Fale com o Henry para liberar o acesso.</div>';
      return;
    }
    if (!selected || !plans.some((p) => p.id === selected)) {
      selected = plans[Math.min(1, plans.length - 1)].id;
    }
    wrap.innerHTML = plans
      .map(
        (p) => `
        <div class="plan ${p.id === selected ? 'selected' : ''}" data-plan="${escapeHtml(p.id)}" role="button" tabindex="0" aria-pressed="${p.id === selected}">
          ${p.badge ? `<span class="badge ${badgeClass(p.badge)}">${escapeHtml(p.badge)}</span>` : ''}
          <span class="radio"></span>
          <span class="plan-body">
            <span class="plan-name">${escapeHtml(p.name)}</span>
            <span class="plan-desc">${escapeHtml(p.description || `${planDurationLabel(p)} de acesso`)}</span>
          </span>
          <span class="plan-price"><strong>${money(p.priceCents)}</strong><span>${planDurationLabel(p)}</span></span>
        </div>`,
      )
      .join('');
    for (const el of $$('#planList .plan')) {
      const choose = () => {
        selected = el.dataset.plan;
        render();
      };
      el.addEventListener('click', choose);
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(); }
      });
    }
    setCheckoutLabel();
  }

  async function start() {
    try {
      const data = await api('/api/plans');
      plans = data.plans || [];
    } catch (error) {
      $('#planError').textContent = error.message;
    }
    try {
      const site = await api('/api/site');
      payeeCode = site.payeeCode || '';
    } catch {}
    render();
  }

  // Forma de pagamento: Pix ou cartão de crédito.
  let payeeCode = '';
  // Máscaras ao digitar (CPF, telefone, cartão, validade).
  const onlyDigits = (v) => String(v || '').replace(/\D/g, '');
  const masks = {
    cardCpf: (v) => onlyDigits(v).slice(0, 11)
      .replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2'),
    cardPhone: (v) => {
      const d = onlyDigits(v).slice(0, 11);
      if (d.length <= 10) return d.replace(/(\d{2})(\d)/, '($1) $2').replace(/(\d{4})(\d)/, '$1-$2');
      return d.replace(/(\d{2})(\d)/, '($1) $2').replace(/(\d{5})(\d)/, '$1-$2');
    },
    cardNumber: (v) => onlyDigits(v).slice(0, 19).replace(/(\d{4})(?=\d)/g, '$1 '),
    cardExp: (v) => {
      const d = onlyDigits(v).slice(0, 6);
      return d.length > 2 ? `${d.slice(0, 2)}/${d.slice(2)}` : d;
    },
    cardCvv: (v) => onlyDigits(v).slice(0, 4),
  };
  for (const [id, mask] of Object.entries(masks)) {
    const input = document.getElementById(id);
    if (!input) continue;
    input.addEventListener('input', () => {
      const pos = input.selectionStart === input.value.length;
      input.value = mask(input.value);
      if (pos) input.setSelectionRange(input.value.length, input.value.length);
    });
  }
  for (const btn of $$('[data-paytab]')) {
    btn.addEventListener('click', () => {
      $$('[data-paytab]').forEach((b) => {
        b.classList.toggle('active', b === btn);
        b.setAttribute('aria-selected', String(b === btn));
      });
      $('#pixPayBox').classList.toggle('hidden', btn.dataset.paytab !== 'pix');
      $('#cardForm').classList.toggle('hidden', btn.dataset.paytab !== 'card');
    });
  }

  $('#cardForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!selected) return;
    if (!$('#age').checked) {
      toast('Confirma que você tem 18 anos ou mais para pagar.', 'error');
      return;
    }
    if (!window.EfiPay) {
      toast('A segurança do cartão não carregou. Recarrega a página.', 'error');
      return;
    }
    const numero = $('#cardNumber').value.replace(/\D/g, '');
    const cpf = $('#cardCpf').value.replace(/\D/g, '');
    const exp = ($('#cardExp').value.match(/(\d{2})\D*(\d{2,4})/) || []);
    const mes = exp[1] || '';
    let ano = exp[2] || '';
    if (ano.length === 2) ano = '20' + ano;
    if (!payeeCode) {
      toast('Pagamento com cartão indisponível agora.', 'error');
      return;
    }
    const btn = $('#cardPayBtn');
    btn.disabled = true;
    btn.innerHTML = '<span class="spin"></span> Processando...';
    try {
      const brand = await EfiPay.CreditCard.setCardNumber(numero).verifyCardBrand();
      const tok = await EfiPay.CreditCard
        .setAccount(payeeCode)
        .setEnvironment('production')
        .setCreditCardData({
          brand,
          number: numero,
          cvv: $('#cardCvv').value.trim(),
          expirationMonth: mes,
          expirationYear: ano,
          holderName: $('#cardHolder').value.trim(),
          holderDocument: cpf,
          reuse: true,
        })
        .getPaymentToken();
      await api('/api/checkout-card', {
        method: 'POST',
        body: {
          planId: selected,
          ageConfirmed: true,
          name: $('#cardName').value.trim(),
          email: $('#cardEmail').value.trim(),
          cpf,
          phone: $('#cardPhone').value.replace(/\D/g, ''),
          birth: $('#cardBirth').value,
          paymentToken: tok.payment_token,
        },
      });
      toast('Pagamento aprovado! Bem-vindo ao VIP.', 'ok');
      location.href = '/vip';
    } catch (error) {
      toast(error.error_description || error.message || 'Cartão recusado.', 'error');
      btn.disabled = false;
      btn.textContent = 'Pagar com cartão';
    }
  });

  $('#checkoutBtn').addEventListener('click', async () => {
    if (!selected) return;
    if (!$('#age').checked) {
      toast('Confirma que você tem 18 anos ou mais para gerar o Pix.', 'error');
      return;
    }
    const btn = $('#checkoutBtn');
    btn.disabled = true;
    btn.innerHTML = '<span class="spin"></span> Gerando Pix...';
    try {
      const data = await api('/api/checkout', {
        method: 'POST',
        body: { planId: selected, ageConfirmed: true, name: ($('#payerName')?.value || '').trim() },
      });
      try {
        localStorage.setItem('hv_last_txid', data.payment.txid);
      } catch {}
      location.href = `/pix?txid=${encodeURIComponent(data.payment.txid)}`;
    } catch (error) {
      toast(error.message, 'error');
      setCheckoutLabel();
    }
  });

  start();
})();
