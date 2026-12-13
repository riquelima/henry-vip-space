/* área VIP */
(() => {
  'use strict';
  const { $, $$, icon, api, dateBR, escapeHtml, toast, me, requireUser, initNav, openViewer, protectMedia, enablePush } = HV;

  protectMedia();
  initNav('vip');
  for (const el of $$('[data-icon]')) el.innerHTML = icon(el.dataset.icon);

  let account = null;

  function fmtDuration(seconds) {
    const s = Math.max(0, Math.round(Number(seconds) || 0));
    return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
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
      cta.innerHTML = '<a class="btn sm ghost" href="/admin">Abrir painel</a>';
      return;
    }

    if (data.isVip) {
      eyebrow.textContent = 'Assinante VIP';
      title.innerHTML = `Bem-vindo, <em class="em-primary">${escapeHtml(firstName)}.</em>`;
      sub.textContent = data.subscription
        ? `${data.subscription.plan?.name || 'VIP'} ativo até ${dateBR(data.subscription.expiresAt)}.`
        : 'Teu acesso VIP está ativo.';
      cta.innerHTML = '<a class="btn sm ghost" href="/conta">Ver minha assinatura</a>';
    } else {
      eyebrow.textContent = 'Espaço VIP';
      title.textContent = 'Bem-vindo ao meu espaço.';
      sub.textContent = 'Assine para liberar todos os vídeos, fotos e falar comigo no chat.';
      cta.innerHTML = '<a class="btn sm" href="/assinar">Liberar acesso VIP</a>';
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
      $('#lockedText').textContent = feed.lockedCount
        ? `Tem ${feed.lockedCount} conteúdo${feed.lockedCount > 1 ? 's' : ''} bloqueado${feed.lockedCount > 1 ? 's' : ''} esperando por você.`
        : 'Assine para liberar todos os vídeos e fotos.';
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
