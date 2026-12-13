/* área VIP */
(() => {
  'use strict';
  const { $, $$, icon, api, money, dateBR, escapeHtml, planDurationLabel, toast, me, requireUser, initNav, openViewer, protectMedia, enablePush } = HV;

  protectMedia();
  initNav('vip');
  for (const el of $$('[data-icon]')) el.innerHTML = icon(el.dataset.icon);

  let account = null;

  function fmtDuration(seconds) {
    const s = Math.max(0, Math.round(Number(seconds) || 0));
    return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  }

  function fmtRemaining(ms) {
    const total = Math.max(0, ms);
    const d = Math.floor(total / 86400_000);
    const pad = (n) => String(n).padStart(2, '0');
    const h = Math.floor((total % 86400_000) / 3600_000);
    const m = Math.floor((total % 3600_000) / 60_000);
    const s = Math.floor((total % 60_000) / 1000);
    return d > 0 ? `${d}d ${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(h)}:${pad(m)}:${pad(s)}`;
  }

  let subTimer = null;
  function startSubCountdown(expiresAt, planName) {
    const wrap = $('#subCountdown');
    const text = $('#subCountdownText');
    if (!wrap || !text || !expiresAt) return;
    const end = new Date(expiresAt).getTime();
    if (!Number.isFinite(end)) return;
    wrap.classList.remove('hidden');
    const tick = () => {
      const left = end - Date.now();
      if (left <= 0) {
        location.reload();
        return;
      }
      text.textContent = `Termina em ${fmtRemaining(left)}`;
    };
    tick();
    if (subTimer) clearInterval(subTimer);
    subTimer = setInterval(tick, 1000);
  }

  function applyAccount(data) {
    account = data;
    const title = $('#vipTitle');
    const sub = $('#vipSub');
    const cta = $('#vipCta');
    const eyebrow = $('#vipEyebrow');
    const firstName = (data.user?.name || '').split(' ')[0];
    const isAdmin = data.user?.role === 'admin';

    if (isAdmin) {
      eyebrow.textContent = 'Modo administrador';
      title.textContent = `Olá, ${firstName}.`;
      sub.textContent = 'Você está logado como administrador e tem acesso total.';
      cta.innerHTML = '<a class="btn sm ghost" href="/conta">Ver minha conta</a>';
      return;
    }

    if (data.isVip) {
      eyebrow.textContent = 'Assinante VIP';
      title.innerHTML = `Bem-vindo, <em class="em-primary">${escapeHtml(firstName)}.</em>`;
      sub.textContent = data.subscription
        ? `${data.subscription.plan?.name || 'VIP'} ativo até ${dateBR(data.subscription.expiresAt)}.`
        : 'Teu acesso VIP está ativo.';
      cta.innerHTML = '<a class="btn sm ghost" href="/conta">Ver minha assinatura</a>';
      if (data.subscription?.expiresAt) {
        startSubCountdown(data.subscription.expiresAt, data.subscription.plan?.name);
      }
    } else if (data.lastSubscription?.expired) {
      eyebrow.textContent = 'Acesso expirado';
      title.textContent = 'Teu acesso venceu.';
      sub.textContent = 'Renova com o Pix aqui embaixo e volta agora — tua conta continua a mesma.';
      cta.innerHTML = '<a class="btn sm" href="#lockedSection">Renovar com Pix</a>';
    } else {
      eyebrow.textContent = 'Espaço VIP';
      title.textContent = 'Bem-vindo ao meu espaço.';
      sub.textContent = 'Assine para liberar todos os vídeos, fotos e falar comigo no chat.';
      cta.innerHTML = '<a class="btn sm" href="/assinar">Liberar acesso VIP</a>';
    }
  }

  // ---------------------------------------------------------- renovação Pix
  // Acesso vencido (ou nunca assinado): o novo QR nasce aqui mesmo, na conta
  // já logada — pagar confirma e estende/libera o período sem sair da tela.
  let renewPlans = [];
  let renewSelected = '';
  let renewPoll = null;
  let renewTick = null;

  function renewLabel() {
    const btn = $('#renewBtn');
    if (!btn) return;
    const plan = renewPlans.find((p) => p.id === renewSelected);
    btn.disabled = false;
    btn.innerHTML = `${icon('pix')} Gerar Pix${plan ? ` · ${money(plan.priceCents)}` : ''}`;
  }

  function renderRenewPlans() {
    const wrap = $('#renewPlans');
    if (!wrap) return;
    if (!renewPlans.length) {
      wrap.innerHTML = '<p class="small muted">Nenhum plano ativo no momento.</p>';
      return;
    }
    if (!renewSelected || !renewPlans.some((p) => p.id === renewSelected)) {
      renewSelected = renewPlans[Math.min(1, renewPlans.length - 1)].id;
    }
    wrap.innerHTML = renewPlans
      .map(
        (p) => `
        <div class="plan ${p.id === renewSelected ? 'selected' : ''}" data-rplan="${escapeHtml(p.id)}" role="button" tabindex="0" aria-pressed="${p.id === renewSelected}">
          <span class="radio"></span>
          <span class="plan-body">
            <span class="plan-name">${escapeHtml(p.name)}</span>
            <span class="plan-desc">${escapeHtml(p.description || `${planDurationLabel(p)} de acesso`)}</span>
          </span>
          <span class="plan-price"><strong>${money(p.priceCents)}</strong><span>${planDurationLabel(p)}</span></span>
        </div>`,
      )
      .join('');
    for (const el of $$('#renewPlans .plan')) {
      const choose = () => {
        renewSelected = el.dataset.rplan;
        renderRenewPlans();
      };
      el.addEventListener('click', choose);
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(); }
      });
    }
    renewLabel();
  }

  async function initRenewal(preferredPlanId) {
    try {
      const data = await api('/api/plans');
      renewPlans = data.plans || [];
    } catch {
      renewPlans = [];
    }
    if (preferredPlanId && renewPlans.some((p) => p.id === preferredPlanId)) {
      renewSelected = preferredPlanId;
    }
    renderRenewPlans();
  }

  function stopRenewTimers() {
    if (renewPoll) clearInterval(renewPoll);
    if (renewTick) clearInterval(renewTick);
    renewPoll = renewTick = null;
  }

  async function startRenewPix() {
    const btn = $('#renewBtn');
    if (!btn || !renewSelected || btn.disabled) return;
    btn.disabled = true;
    btn.innerHTML = '<span class="spin"></span> Gerando Pix...';
    try {
      const data = await api('/api/checkout', {
        method: 'POST',
        body: { planId: renewSelected, ageConfirmed: true },
      });
      const payment = data.payment;
      $('#renewQrImg').src = data.qr || '';
      $('#renewPixCode').textContent = payment.pixPayload || '—';
      $('#renewPix').classList.remove('hidden');
      $('#renewStatus').textContent = 'Aguardando pagamento…';
      const expiresAt = new Date(payment.expiresAt).getTime();
      const countdown = $('#renewCountdown');
      stopRenewTimers();
      const revive = (msg) => {
        stopRenewTimers();
        $('#renewStatus').textContent = msg;
        btn.classList.remove('hidden');
        renewLabel();
      };
      const tick = () => {
        const left = expiresAt - Date.now();
        if (left <= 0) {
          revive('Esse Pix venceu. Gera outro pra continuar.');
          return;
        }
        const m = Math.floor(left / 60_000);
        const s = Math.floor((left % 60_000) / 1000);
        countdown.textContent = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
      };
      tick();
      renewTick = setInterval(tick, 1000);
      btn.classList.add('hidden');
      renewPoll = setInterval(async () => {
        try {
          const res = await api(`/api/payments/${encodeURIComponent(payment.txid)}`);
          if (res.payment?.status === 'paid') {
            stopRenewTimers();
            $('#renewStatus').textContent = 'Pagamento confirmado! Liberando teu acesso…';
            setTimeout(() => location.reload(), 900);
          } else if (res.payment?.status === 'expired') {
            revive('Esse Pix venceu. Gera outro pra continuar.');
          }
        } catch {}
      }, 4000);
    } catch (error) {
      toast(error.message, 'error');
      renewLabel();
    }
  }

  async function load() {
    const data = await requireUser('/vip');
    if (!data) return;
    applyAccount(data);

    if (data.hasPush) $('#pushBanner').classList.add('hidden');

    const feed = await api('/api/feed');
    const grid = $('#mediaGrid');
    const items = feed.items || [];
    $('#feedCount').textContent = String(items.length);
    $('#feedTitle').textContent = feed.vip ? 'No meu espaço' : 'Prévias liberadas';

    if (!items.length) {
      grid.innerHTML = '';
      $('#feedEmpty').classList.remove('hidden');
    } else {
      grid.innerHTML = items
        .map(
          (item) => `
          <button class="media-card" data-media="${escapeHtml(item.id)}" type="button" aria-label="${escapeHtml(item.title)}">
            <img src="${escapeHtml(item.posterUrl)}" alt="" loading="lazy" draggable="false">
            <span class="mc-shade"></span>
            <span class="mc-badge badge ${item.type === 'video' ? 'mc-video' : 'mc-photo'}">${icon(item.type === 'video' ? 'play' : 'photo')} ${item.type === 'video' ? `Vídeo · ${fmtDuration(item.duration)}` : 'Foto'}</span>
            ${item.type === 'video' ? `<span class="mc-play">${icon('play')}</span>` : ''}
            <span class="mc-title">${escapeHtml(item.title)}</span>
          </button>`,
        )
        .join('');
      for (const el of $$('#mediaGrid [data-media]')) {
        const item = items.find((i) => i.id === el.dataset.media);
        el.addEventListener('click', () => openViewer(item));
      }
    }

    if (!feed.vip) {
      const locked = $('#lockedSection');
      locked.hidden = false;
      if (account?.lastSubscription?.expired) {
        $('#lockedBadge').textContent = 'Acesso expirado';
        $('#lockedTitle').textContent = 'Renova pra voltar.';
        $('#lockedText').textContent = 'Teu período acabou. Paga no Pix e o acesso volta na hora, na mesma conta.';
      } else {
        $('#lockedText').textContent = feed.lockedCount
          ? `Tem ${feed.lockedCount} conteúdo${feed.lockedCount > 1 ? 's' : ''} bloqueado${feed.lockedCount > 1 ? 's' : ''} esperando por você.`
          : 'Assine para liberar todos os vídeos e fotos.';
      }
      initRenewal(account?.lastSubscription?.plan?.id);
      if (items.length && feed.lockedCount) {
        grid.insertAdjacentHTML(
          'beforeend',
          `<a class="media-card locked" href="/assinar">
             <div class="ph ph-a" style="position:absolute;inset:0"></div>
             <span class="mc-shade"></span>
             <span class="mc-play">${icon('lock')}</span>
             <span class="mc-title">+${feed.lockedCount} no VIP</span>
           </a>`,
        );
      }
    }
  }

  // ------------------------------------------------------------ notifications
  async function openNotifications() {
    $('#bellDot').classList.add('hidden');
    let items = [];
    try {
      const data = await api('/api/notifications');
      items = data.items || [];
    } catch (error) {
      toast(error.message, 'error');
      return;
    }
    const modal = document.createElement('div');
    modal.className = 'modal';
    modal.innerHTML = `
      <div class="modal-card">
        <div class="between" style="margin-bottom:14px">
          <h2 style="font-size:24px">Avisos</h2>
          <button class="icon-btn" data-close aria-label="Fechar">${icon('close')}</button>
        </div>
        <div style="max-height:60dvh;overflow:auto">
          ${
            items.length
              ? items
                  .map(
                    (n) => `<div style="padding:12px 0;border-bottom:1px solid var(--line)">
                      <div class="between" style="gap:8px"><strong style="font-size:13px">${escapeHtml(n.title)}</strong><span class="tiny muted">${dateBR(n.createdAt)}</span></div>
                      <p class="small muted" style="margin-top:3px">${escapeHtml(n.body)}</p>
                    </div>`,
                  )
                  .join('')
              : '<p class="small muted">Nenhum aviso por enquanto.</p>'
          }
        </div>
      </div>`;
    document.body.appendChild(modal);
    const close = () => modal.remove();
    $('[data-close]', modal).addEventListener('click', close);
    modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
  }

  $('#bellBtn').addEventListener('click', openNotifications);

  $('#renewBtn').addEventListener('click', startRenewPix);

  $('#renewCopyBtn').addEventListener('click', async () => {
    const code = $('#renewPixCode').textContent || '';
    try {
      await navigator.clipboard.writeText(code);
      toast('Código Pix copiado!', 'ok');
    } catch {
      toast('Não consegui copiar automaticamente.', 'error');
    }
  });

  $('#pushBtn').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = 'Ativando…';
    try {
      await enablePush();
      $('#pushBanner').classList.add('hidden');
      toast('Notificações ativadas.', 'ok');
    } catch (error) {
      toast(error.message, 'error');
      btn.disabled = false;
      btn.textContent = 'Ativar';
    }
  });

  load().catch((error) => {
    if (error.status === 401) location.href = '/entrar?next=/vip';
    else toast(error.message, 'error');
  });
})();
