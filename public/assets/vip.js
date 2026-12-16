/* área VIP */
(() => {
  'use strict';
  const { $, $$, icon, api, money, dateBR, escapeHtml, planDurationLabel, toast, me, requireUser, initNav, openViewer, protectMedia, enablePush, prefetchMediaToken } = HV;

  protectMedia();
  initNav('vip');

  // Banner de boas-vindas: fecha no X (sobe) e não volta nesta sessão.
  (() => {
    const hero = document.querySelector('.vip-hero');
    const closeBtn = document.querySelector('#vipHeroClose');
    if (!hero || !closeBtn) return;
    const KEY = 'hv_vip_welcome_closed';
    try {
      if (localStorage.getItem(KEY) === '1') hero.style.display = 'none';
    } catch {}
    closeBtn.addEventListener('click', () => {
      try { localStorage.setItem(KEY, '1'); } catch {}
      hero.classList.add('closing');
      setTimeout(() => { hero.style.display = 'none'; }, 260);
    });
  })();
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
      cta.innerHTML = '<a class="btn sm" href="#lockedSection">Quero entrar no VIP</a>';
    } else {
      eyebrow.textContent = 'Espaço VIP';
      title.textContent = 'Bem-vindo ao meu espaço.';
      sub.textContent = 'Assine para liberar todos os vídeos, fotos e falar comigo no chat.';
      cta.innerHTML = '<a class="btn sm" href="#lockedSection">Quero entrar no VIP</a>';
    }
  }

  // ---------------------------------------------------------- renovação Pix
  // Acesso vencido (ou nunca assinado): seleciona o plano aqui mesmo e o
  // botão leva direto pra tela de gerar o Pix (sem escolher de novo).
  let renewPlans = [];
  let renewSelected = '';

  function renewLabel() {
    const btn = $('#renewBtn');
    if (!btn) return;
    const plan = renewPlans.find((p) => p.id === renewSelected);
    btn.disabled = false;
    btn.innerHTML = `${icon('pix')} Quero entrar no VIP${plan ? ` · ${money(plan.priceCents)}` : ''}`;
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
      location.href = `/pix?txid=${encodeURIComponent(data.payment.txid)}`;
    } catch (error) {
      toast(error.message, 'error');
      renewLabel();
    }
  }

  async function load() {
    const data = await requireUser('/vip');
    if (!data) return;
    applyAccount(data);

    {
      const banner = $('#pushBanner');
      if (banner) banner.classList.toggle('hidden', Boolean(data.hasPush));
    }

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
            <img src="${escapeHtml(item.posterUrl)}" alt="" loading="lazy" draggable="false" onerror="this.onerror=null;this.src='/icons/icon-192.png'">
            <span class="mc-shade"></span>
            <span class="fav-btn${favoriteIds.has(item.id) ? ' on' : ''}" data-fav="${escapeHtml(item.id)}" role="button" aria-label="Favoritar"><i class="fa-${favoriteIds.has(item.id) ? 'solid' : 'regular'} fa-heart" aria-hidden="true"></i></span>
            ${item.isNew ? '<span class="mc-new">NOVO</span>' : ''}
            <span class="mc-badge badge ${item.type === 'video' ? 'mc-video' : 'mc-photo'}${item.isNew ? ' below' : ''}">${icon(item.type === 'video' ? 'play' : 'photo')} ${item.type === 'video' ? `Vídeo · ${fmtDuration(item.duration)}` : 'Foto'}</span>
            ${item.isNew ? '<span class="mc-new">novo</span>' : ''}
            ${item.type === 'video' ? `<span class="mc-play">${icon('play')}</span>` : ''}
            <span class="mc-title">${escapeHtml(item.title)}</span>
          </button>`,
        )
        .join('');
      for (const el of $$('#mediaGrid [data-media]')) {
        const item = items.find((i) => i.id === el.dataset.media);
        el.addEventListener('click', (event) => {
          const fav = event.target.closest('.fav-btn');
          if (fav) {
            event.preventDefault();
            toggleFavorite(fav.dataset.fav, fav);
            return;
          }
          if (item.type === 'video') prefetchMediaToken(item.id);
          openViewer(item);
        });
      }
      // Pré-busca token/buffer dos primeiros vídeos: o play abre na hora.
      const warm = () => items.slice(0, 4).forEach((i) => { if (i.type === 'video') prefetchMediaToken(i.id); });
      if ('requestIdleCallback' in window) requestIdleCallback(warm, { timeout: 2500 });
      else setTimeout(warm, 800);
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
          `<a class="media-card locked" href="#lockedSection">
             <div class="ph ph-a" style="position:absolute;inset:0"></div>
             <span class="mc-shade"></span>
             <span class="mc-play">${icon('lock')}</span>
             <span class="mc-title">+${feed.lockedCount} no VIP</span>
           </a>`,
        );
      }
    }
    loadFavorites();
  }

  // ------------------------------------------------------------- favoritos
  const favoriteIds = new Set();
  let favoriteItems = [];
  const heartIcon = (on) => `<i class="fa-${on ? 'solid' : 'regular'} fa-heart" aria-hidden="true"></i>`;

  function paintFavButtons() {
    for (const el of $$('[data-fav]')) {
      const on = favoriteIds.has(el.dataset.fav);
      el.classList.toggle('on', on);
      el.innerHTML = heartIcon(on);
    }
  }

  function renderFavorites() {
    const section = $('#favoritesSection');
    const grid = $('#favoritesGrid');
    if (!section || !grid) return;
    section.hidden = favoriteItems.length === 0;
    const count = $('#favoritesCount');
    if (count) count.textContent = String(favoriteItems.length);
    grid.innerHTML = favoriteItems
      .map(
        (item) => `
        <button class="media-card" data-favmedia="${escapeHtml(item.id)}" type="button" aria-label="${escapeHtml(item.title)}">
          <img src="${escapeHtml(item.posterUrl)}" alt="" loading="lazy" draggable="false" onerror="this.onerror=null;this.src='/icons/icon-192.png'">
          <span class="mc-shade"></span>
          <span class="fav-btn on" data-fav="${escapeHtml(item.id)}" role="button" aria-label="Desfavoritar">${heartIcon(true)}</span>
          ${item.isNew ? '<span class="mc-new">NOVO</span>' : ''}
          ${item.isNew ? '<span class="mc-new">novo</span>' : ''}
          <span class="mc-title">${escapeHtml(item.title)}</span>
        </button>`,
      )
      .join('');
    for (const el of $$('#favoritesGrid [data-favmedia]')) {
      const item = favoriteItems.find((i) => i.id === el.dataset.favmedia);
      el.addEventListener('click', (event) => {
        const fav = event.target.closest('.fav-btn');
        if (fav) {
          event.preventDefault();
          toggleFavorite(fav.dataset.fav, fav);
          return;
        }
        openViewer(item);
      });
    }
  }

  async function loadFavorites() {
    try {
      const data = await api('/api/favorites');
      favoriteItems = data.items || [];
    } catch {
      favoriteItems = [];
    }
    favoriteIds.clear();
    favoriteItems.forEach((i) => favoriteIds.add(i.id));
    renderFavorites();
    paintFavButtons();
  }

  async function toggleFavorite(id, btn) {
    if (btn) btn.disabled = true;
    try {
      const data = await api(`/api/favorites/${encodeURIComponent(id)}`, { method: 'POST' });
      toast(data.favorited ? 'Adicionado aos favoritos.' : 'Removido dos favoritos.', 'ok');
      await loadFavorites();
    } catch (error) {
      toast(error.message, 'error');
      if (btn) btn.disabled = false;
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
