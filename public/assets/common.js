/* Henry VIP Space · helpers compartilhados */
(() => {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

  // Font Awesome Free 7 (self-hosted em /vendor/fontawesome)
  // https://github.com/FortAwesome/Font-Awesome — mapa semântico usado por icon()
  const ICONS = {
    home: 'fa-solid fa-house',
    crown: 'fa-solid fa-crown',
    lock: 'fa-solid fa-lock',
    unlock: 'fa-solid fa-lock-open',
    play: 'fa-solid fa-play',
    chat: 'fa-solid fa-message',
    user: 'fa-solid fa-user',
    bell: 'fa-solid fa-bell',
    arrow: 'fa-solid fa-arrow-right',
    arrowLeft: 'fa-solid fa-arrow-left',
    check: 'fa-solid fa-check',
    close: 'fa-solid fa-xmark',
    send: 'fa-solid fa-paper-plane',
    spark: 'fa-solid fa-wand-magic-sparkles',
    shield: 'fa-solid fa-shield-halved',
    pix: 'fa-brands fa-pix',
    menu: 'fa-solid fa-bars',
    upload: 'fa-solid fa-cloud-arrow-up',
    trash: 'fa-solid fa-trash-can',
    eye: 'fa-solid fa-eye',
    heart: 'fa-solid fa-heart',
    logout: 'fa-solid fa-right-from-bracket',
    settings: 'fa-solid fa-gear',
    photo: 'fa-solid fa-image',
    video: 'fa-solid fa-video',
    calendar: 'fa-solid fa-calendar',
    clock: 'fa-solid fa-clock',
    copy: 'fa-solid fa-copy',
    dollar: 'fa-solid fa-circle-dollar-to-slot',
    users: 'fa-solid fa-users',
  };

  function icon(name, cls = '') {
    const faClass = ICONS[name] || (String(name).startsWith('fa-') ? name : ICONS.spark);
    return `<i class="${faClass}${cls ? ' ' + cls : ''}" aria-hidden="true"></i>`;
  }

  function escapeHtml(value) {
    return String(value ?? '')
      .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
  }

  async function api(path, options = {}) {
    const opts = { credentials: 'same-origin', ...options };
    if (opts.body !== undefined && !(opts.body instanceof FormData)) {
      opts.headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
      opts.body = JSON.stringify(opts.body);
    }
    let res;
    try {
      res = await fetch(path, opts);
    } catch {
      throw Object.assign(new Error('Sem conexão. Verifique a internet.'), { status: 0 });
    }
    const isJson = (res.headers.get('content-type') || '').includes('application/json');
    const data = isJson ? await res.json().catch(() => ({})) : {};
    if (!res.ok) {
      throw Object.assign(new Error(data.error || `Erro ${res.status}`), { status: res.status, data });
    }
    return data;
  }

  const money = (cents) =>
    (Number(cents || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

  const dateBR = (iso, withTime = false) => {
    if (!iso) return '—';
    const d = new Date(iso);
    return withTime
      ? d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
      : d.toLocaleDateString('pt-BR');
  };
  const timeBR = (iso) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

  function toast(message, type = '') {
    let wrap = $('.toast-wrap');
    if (!wrap) {
      wrap = document.createElement('div');
      wrap.className = 'toast-wrap';
      document.body.appendChild(wrap);
    }
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = message;
    wrap.appendChild(el);
    setTimeout(() => el.remove(), 4200);
  }

  let meCache = null;
  async function me(force = false) {
    if (meCache && !force) return meCache;
    meCache = await api('/api/me');
    return meCache;
  }

  async function requireUser(next) {
    const data = await me(true);
    if (!data.user) {
      location.href = `/entrar?next=${encodeURIComponent(next || location.pathname)}`;
      return null;
    }
    return data;
  }

  function initial(name) {
    return (name || 'H').trim().charAt(0).toUpperCase();
  }

  // ------------------------------------------------------------- age gate
  function initAgeGate() {
    if (localStorage.getItem('hv_age_ok') === '1') return;
    const modal = document.createElement('div');
    modal.className = 'modal';
    modal.innerHTML = `
      <div class="modal-card center">
        <div class="brand-mark" style="margin:0 auto 18px">H</div>
        <div class="eyebrow" style="justify-content:center">Conteúdo adulto</div>
        <h2 style="margin:10px 0 8px">Você tem 18 anos ou mais?</h2>
        <p class="lead small" style="margin-bottom:22px">Este espaço tem conteúdo adulto exclusivo. A sua idade será confirmada a cada novo dispositivo.</p>
        <div class="stack">
          <button class="btn block" data-age-yes>Sim, tenho 18+</button>
          <button class="btn ghost block" data-age-no>Não, sair</button>
        </div>
        <p class="tiny muted" style="margin-top:16px">Ao entrar você concorda com os termos de uso e com a política de privacidade.</p>
      </div>`;
    document.body.appendChild(modal);
    $('[data-age-yes]', modal).addEventListener('click', () => {
      localStorage.setItem('hv_age_ok', '1');
      modal.remove();
    });
    $('[data-age-no]', modal).addEventListener('click', () => {
      location.href = 'https://www.google.com';
    });
  }

  // ---------------------------------------------------------------- viewer
  let viewerEl = null;
  let watermarkTimer = null;

  function ensureViewer() {
    if (viewerEl) return viewerEl;
    viewerEl = document.createElement('div');
    viewerEl.className = 'viewer hidden';
    viewerEl.innerHTML = `
      <div class="viewer-top">
        <div class="row" style="min-width:0">
          <span class="viewer-title"></span>
        </div>
        <button class="icon-btn" data-viewer-close aria-label="Fechar">${icon('close')}</button>
      </div>
      <div class="viewer-stage"></div>
      <div class="watermark"></div>
      <div class="viewer-note">Conteúdo exclusivo · reprodução pessoal · proibida a distribuição</div>`;
    document.body.appendChild(viewerEl);
    $('[data-viewer-close]', viewerEl).addEventListener('click', closeViewer);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !viewerEl.classList.contains('hidden')) closeViewer();
    });
    for (const ev of ['contextmenu', 'dragstart', 'copy', 'cut']) {
      viewerEl.addEventListener(ev, (e) => e.preventDefault());
    }
    return viewerEl;
  }

  function moveWatermark() {
    if (!viewerEl) return;
    const wm = $('.watermark', viewerEl);
    const stage = $('.viewer-stage', viewerEl);
    if (!wm || !stage) return;
    const w = stage.clientWidth;
    const h = stage.clientHeight;
    wm.style.left = `${12 + Math.random() * Math.max(10, w * 0.62)}px`;
    wm.style.top = `${70 + Math.random() * Math.max(10, h * 0.6)}px`;
  }

  function closeViewer() {
    if (!viewerEl) return;
    const video = $('video', viewerEl);
    if (video) {
      video.pause();
      video.removeAttribute('src');
      video.load();
    }
    $('.viewer-stage', viewerEl).innerHTML = '';
    viewerEl.classList.add('hidden');
    document.body.style.overflow = '';
    clearInterval(watermarkTimer);
    watermarkTimer = null;
  }

  async function openViewer(item) {
    ensureViewer();
    const stage = $('.viewer-stage', viewerEl);
    const title = $('.viewer-title', viewerEl);
    const wm = $('.watermark', viewerEl);
    title.textContent = item.title || 'Conteúdo VIP';
    viewerEl.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    stage.innerHTML = '<div class="spinner"></div>';

    const account = meCache && meCache.user ? meCache.user : null;
    wm.textContent = account ? `${account.email} · ${account.id.slice(-6)}` : 'HENRY VIP SPACE';
    moveWatermark();
    clearInterval(watermarkTimer);
    watermarkTimer = setInterval(moveWatermark, 18000);

    try {
      const token = await api(`/api/media/${encodeURIComponent(item.id)}/token`);
      if (item.type === 'video') {
        stage.innerHTML = '';
        const video = document.createElement('video');
        video.controls = true;
        video.playsInline = true;
        video.setAttribute('playsinline', '');
        video.setAttribute('controlsList', 'nodownload noplaybackrate noremoteplayback');
        video.setAttribute('disablePictureInPicture', '');
        video.setAttribute('disableRemotePlayback', '');
        video.preload = 'metadata';
        video.src = token.url;
        stage.appendChild(video);
        video.addEventListener('contextmenu', (e) => e.preventDefault());
        video.play().catch(() => {});
      } else {
        stage.innerHTML = '';
        const img = document.createElement('img');
        img.src = token.url;
        img.alt = item.title || '';
        img.draggable = false;
        stage.appendChild(img);
      }
    } catch (error) {
      stage.innerHTML = `<div class="empty-state" style="border:0"><strong>Acesso restrito</strong>${escapeHtml(error.message)}</div>`;
    }
  }

  // ---------------------------------------------------------- PWA install
  let deferredInstallPrompt = null;
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    showInstallBanner();
  });
  window.addEventListener('appinstalled', () => {
    try {
      localStorage.setItem('hv_installed', '1');
    } catch {}
    document.querySelector('.install-banner')?.remove();
  });

  function isStandalone() {
    return (
      window.matchMedia('(display-mode: standalone)').matches ||
      window.navigator.standalone === true
    );
  }
  function isIOS() {
    return /iphone|ipad|ipod/i.test(navigator.userAgent || '');
  }
  function installDismissed() {
    try {
      if (localStorage.getItem('hv_installed') === '1') return true;
      const at = Number(localStorage.getItem('hv_install_dismissed') || 0);
      return at > 0 && Date.now() - at < 7 * 86400_000;
    } catch {
      return false;
    }
  }
  function dismissInstall() {
    try {
      localStorage.setItem('hv_install_dismissed', String(Date.now()));
    } catch {}
    document.querySelector('.install-banner')?.remove();
  }

  function showInstallInstructions() {
    const modal = document.createElement('div');
    modal.className = 'modal';
    modal.innerHTML = isIOS()
      ? `
      <div class="modal-card">
        <div class="between" style="margin-bottom:12px">
          <h2 style="font-size:24px">Instalar no iPhone</h2>
          <button class="icon-btn" data-install-close aria-label="Fechar">${icon('close')}</button>
        </div>
        <div class="feature-list">
          <div class="feature"><div class="fi">${icon('send')}</div><div><strong>1. Toque em Compartilhar</strong><p>No Safari, toca no ícone de compartilhar (caixa com seta pra cima) na barra inferior.</p></div></div>
          <div class="feature"><div class="fi"><i class="fa-solid fa-square-plus" aria-hidden="true"></i></div><div><strong>2. Adicionar à Tela de Início</strong><p>Escolhe essa opção na lista que aparece.</p></div></div>
          <div class="feature"><div class="fi"><i class="fa-solid fa-bell" aria-hidden="true"></i></div><div><strong>3. Abre pelo ícone novo</strong><p>O app fica na tua tela inicial. Dentro dele, ativa as notificações no Espaço VIP.</p></div></div>
        </div>
        <button class="btn block" data-install-close style="margin-top:20px">Entendi</button>
      </div>`
      : `
      <div class="modal-card">
        <div class="between" style="margin-bottom:12px">
          <h2 style="font-size:24px">Instalar o app</h2>
          <button class="icon-btn" data-install-close aria-label="Fechar">${icon('close')}</button>
        </div>
        <div class="feature-list">
          <div class="feature"><div class="fi"><i class="fa-solid fa-ellipsis-vertical" aria-hidden="true"></i></div><div><strong>1. Abre o menu do navegador</strong><p>Toca nos três pontinhos no canto da tela.</p></div></div>
          <div class="feature"><div class="fi"><i class="fa-solid fa-download" aria-hidden="true"></i></div><div><strong>2. Instalar app / Adicionar à tela inicial</strong><p>Confirma e o Espaço VIP entra na tua tela inicial.</p></div></div>
          <div class="feature"><div class="fi"><i class="fa-solid fa-bell" aria-hidden="true"></i></div><div><strong>3. Ativa as notificações</strong><p>Abre o app instalado e toca em Ativar no aviso de notificações.</p></div></div>
        </div>
        <button class="btn block" data-install-close style="margin-top:20px">Entendi</button>
      </div>`;
    document.body.appendChild(modal);
    const close = () => modal.remove();
    for (const el of $$('[data-install-close]', modal)) el.addEventListener('click', close);
    modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
  }

  async function installApp() {
    if (deferredInstallPrompt) {
      deferredInstallPrompt.prompt();
      const choice = await deferredInstallPrompt.userChoice.catch(() => null);
      deferredInstallPrompt = null;
      if (choice && choice.outcome === 'accepted') {
        try { localStorage.setItem('hv_installed', '1'); } catch {}
        document.querySelector('.install-banner')?.remove();
        toast('App instalado. Te vejo na tela inicial.', 'ok');
      }
      return;
    }
    showInstallInstructions();
  }

  function showInstallBanner() {
    if (isStandalone() || installDismissed()) return;
    if (document.querySelector('.install-banner')) return;
    const allowed = ['/', '/vip', '/conta', '/entrar', '/assinar', '/criar-conta'];
    if (!allowed.includes(location.pathname)) return;
    const el = document.createElement('div');
    el.className = 'install-banner';
    el.innerHTML = `
      <span class="brand-mark" style="flex:none">H</span>
      <div class="install-text">
        <strong>Instala o app do Henry</strong>
        <span>Acesso rápido na tela inicial + avisos de conteúdo novo</span>
      </div>
      <button class="btn sm" data-install-go type="button">Instalar</button>
      <button class="icon-btn install-x" data-install-x type="button" aria-label="Fechar">${icon('close')}</button>`;
    document.body.appendChild(el);
    $('[data-install-go]', el).addEventListener('click', installApp);
    $('[data-install-x]', el).addEventListener('click', dismissInstall);
  }

  function initInstallBanner() {
    if (isStandalone() || installDismissed()) return;
    setTimeout(showInstallBanner, 4000);
  }

  // ------------------------------------------------------------ anti-copy
  function protectMedia() {
    document.addEventListener('contextmenu', (e) => {
      if (e.target.closest('video, img, .media-card, .viewer')) e.preventDefault();
    });
    document.addEventListener('dragstart', (e) => {
      if (e.target.closest('video, img')) e.preventDefault();
    });
  }

  // ---------------------------------------------------------------- push
  function urlBase64ToUint8Array(base64String) {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const raw = atob(base64);
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }

  async function enablePush() {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
      throw new Error('Este navegador não suporta notificações. No iPhone, instale o site na tela inicial primeiro.');
    }
    const reg = await navigator.serviceWorker.register('/sw.js');
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') throw new Error('Permissão de notificação não autorizada.');
    const { publicKey } = await api('/api/push/key');
    const existing = await reg.pushManager.getSubscription();
    const sub =
      existing ||
      (await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      }));
    await api('/api/push/subscribe', { method: 'POST', body: { subscription: sub } });
    return sub;
  }

  async function logout() {
    try { await api('/api/auth/logout', { method: 'POST' }); } catch {}
    location.href = '/';
  }

  function initNav(active) {
    $$('.bottom-nav .nav-item').forEach((el) => {
      if (el.dataset.nav === active) el.classList.add('active');
    });
    const logoutBtn = $('[data-logout]');
    if (logoutBtn) logoutBtn.addEventListener('click', logout);
    me().then((data) => {
      const dot = $('[data-chat-dot]');
      if (dot && data.unreadMessages) dot.classList.remove('hidden');
    }).catch(() => {});
  }

  function playerNote() {
    return 'Reprodução protegida.';
  }

  window.HV = {
    $, $$, icon, ICONS, escapeHtml, api, money, dateBR, timeBR, toast,
    me, requireUser, initial, initAgeGate, openViewer, closeViewer, protectMedia,
    enablePush, logout, initNav, playerNote,
    initInstallBanner, showInstallBanner, installApp, isStandalone, isIOS,
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initInstallBanner);
  } else {
    initInstallBanner();
  }
})();
