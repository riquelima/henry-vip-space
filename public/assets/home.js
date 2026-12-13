/* home */
(() => {
  'use strict';
  const { $, $$, icon, api, money, escapeHtml, initAgeGate, me } = HV;

  initAgeGate();

  for (const el of $$('[data-icon]')) el.innerHTML = icon(el.dataset.icon);
  for (const el of $$('[data-lock]')) el.innerHTML = icon('lock');
  const year = $('#year');
  if (year) year.textContent = new Date().getFullYear();

  // ------------------------------------------------------------- 3D gallery
  const ring = $('#ring');
  const stage = $('#stage3d');
  const fallback = [
    { title: 'Bastidores', icon: 'video' },
    { title: 'Ensaios', icon: 'photo' },
    { title: 'Exclusivo', icon: 'spark' },
    { title: 'Só meu', icon: 'heart' },
    { title: 'Vídeos', icon: 'play' },
    { title: 'VIP', icon: 'crown' },
  ];

  function buildRing(items) {
    if (!ring) return;
    const list = items.length >= 3 ? items.slice(0, 8) : fallback;
    const n = list.length;
    ring.style.setProperty('--step', `${360 / n}deg`);
    ring.style.setProperty('--radius', `${n <= 4 ? 175 : n <= 6 ? 215 : 240}px`);
    ring.innerHTML = list
      .map((item, i) => {
        const isMedia = Boolean(item.id);
        const label = escapeHtml(item.title || 'Henry VIP');
        const iconName = item.type === 'video' ? 'play' : item.type === 'photo' ? 'photo' : item.icon || 'spark';
        if (isMedia) {
          return `<div class="gcard" style="--i:${i}">
            <img src="${escapeHtml(item.posterUrl)}" alt="${label}" loading="lazy" draggable="false">
            <div class="gcard-shade"></div>
            <div class="gcard-label">${icon(iconName)} ${label}</div>
          </div>`;
        }
        return `<div class="gcard placeholder" style="--i:${i}">
          <span class="mono">H</span>
          <div class="gcard-shade"></div>
          <div class="gcard-label">${icon(iconName)} ${label}</div>
        </div>`;
      })
      .join('');
  }

  buildRing([]);
  if (stage) {
    stage.addEventListener('click', () => stage.classList.toggle('paused'));
  }

  // ------------------------------------------------------------------ plans
  let plans = [];
  async function loadPlans() {
    try {
      const data = await api('/api/plans');
      plans = data.plans || [];
    } catch {
      plans = [];
    }
    const wrap = $('#plansPreview');
    if (!wrap) return;
    if (!plans.length) {
      wrap.innerHTML = '<div class="empty-state" style="padding:26px 16px"><strong>Planos em breve</strong>Fale com o Henry para entrar no VIP.</div>';
      return;
    }
    wrap.innerHTML = plans
      .slice(0, 3)
      .map(
        (p, i) => `
        <a class="plan ${i === 1 ? 'selected' : ''}" href="/assinar?plan=${encodeURIComponent(p.id)}">
          ${p.badge ? `<span class="badge">${escapeHtml(p.badge)}</span>` : ''}
          <span class="radio"></span>
          <span class="plan-body">
            <span class="plan-name">${escapeHtml(p.name)}</span>
            <span class="plan-desc">${p.days} dias de acesso total</span>
          </span>
          <span class="plan-price"><strong>${money(p.priceCents)}</strong><span>à vista no Pix</span></span>
        </a>`,
      )
      .join('');
    const cheapest = Math.min(...plans.map((p) => p.priceCents));
    const priceEl = $('#ctaPrice');
    if (priceEl) priceEl.textContent = `· ${money(cheapest)}`;
  }

  // ---------------------------------------------------------------- gallery
  async function loadGallery() {
    try {
      const data = await api('/api/gallery');
      if (data.items && data.items.length) buildRing(data.items);
    } catch {
      // mantém placeholders
    }
  }

  // ------------------------------------------------------------------- auth
  async function loadMe() {
    try {
      const data = await me();
      if (data.user) {
        const btn = $('#topAuthBtn');
        if (btn) {
          btn.textContent = data.isVip ? 'Meu VIP' : 'Minha conta';
          btn.href = data.isVip ? '/vip' : '/conta';
        }
      }
    } catch {}
  }

  loadMe();
  loadPlans();
  loadGallery();
})();
