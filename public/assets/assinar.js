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
    render();
  }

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
        body: { planId: selected, ageConfirmed: true },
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
