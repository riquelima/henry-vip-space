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

  const planDurationLabel = (plan) => {
    if (!plan) return '';
    const days = Number(plan.days || 0);
    const hours = Number(plan.hours || 0);
    if (hours > 0 && days === 0) return `${hours}h`;
    if (hours > 0) return `${days}d + ${hours}h`;
    return `${days} ${days === 1 ? 'dia' : 'dias'}`;
  };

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
    let data = await me(true);
    if (!data.user) {
      // Rede de segurança pós-Pix: se o cookie da liberação não colou, entra
      // de novo com o código guardado da última compra (nunca após logout).
      try {
        const txid = localStorage.getItem('hv_last_txid');
        if (txid) {
          await api('/api/auth/access', { method: 'POST', body: { code: txid } });
          data = await me(true);
        }
      } catch {}
    }
    if (!data.user) {
      // Instância fria restaurando a sessão do espelho pode demorar um
      // instante na primeira volta: tenta mais uma vez antes do login.
      await new Promise((r) => setTimeout(r, 900));
      data = await me(true);
    }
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
        <div class="gate-seal" aria-hidden="true">
          ${icon('shield')}
          <span class="gate-seal-badge">18+</span>
        </div>
        <div class="eyebrow" style="justify-content:center;color:var(--rose)">Conteúdo Adulto Exclusivo</div>
        <h2 style="margin:10px 0 8px">Você tem <em class="em-primary">18 anos</em> ou mais?</h2>
        <p class="lead small" style="margin-bottom:22px">Este espaço contém fotos e vídeos sensuais destinados apenas a maiores de idade. Ao entrar, você confirma sua maioridade.</p>
        <div class="stack">
          <button class="btn block" data-age-yes><i class="fa-solid fa-circle-check" style="color:var(--champagne)" aria-hidden="true"></i> Sim, tenho 18+</button>
          <button class="btn ghost block" data-age-no>Não, sair</button>
        </div>
        <p id="gateStatus" class="hidden" role="status" style="color:var(--green);font-size:12px;font-weight:600;margin-top:12px">Maioridade confirmada · Liberando acesso VIP...</p>
        <div class="gate-foot"><i class="fa-solid fa-lock" aria-hidden="true"></i> Acesso privado e discreto</div>
      </div>`;
    document.body.appendChild(modal);
    $('[data-age-yes]', modal).addEventListener('click', () => {
      localStorage.setItem('hv_age_ok', '1');
      const status = $('#gateStatus', modal);
      if (status) status.classList.remove('hidden');
      setTimeout(() => modal.remove(), 700);
    });
    $('[data-age-no]', modal).addEventListener('click', () => {
      location.href = 'https://www.google.com';
    });
  }

  // ---------------------------------------------------------------- viewer
  let viewerEl = null;
  let watermarkTimer = null;
  // Token do vídeo pré-buscado: o play começa sem esperar o servidor.
  const mediaTokenCache = new Map();

  function ensureViewer() {
    if (viewerEl) return viewerEl;
    viewerEl = document.createElement('div');
    viewerEl.className = 'viewer hidden';
    viewerEl.innerHTML = `
      <div class="viewer-top">
        <div class="row" style="min-width:0">
          <span class="viewer-title"></span>
        </div>
        <button class="icon-btn" data-viewer-close aria-label="Voltar">${icon('arrowLeft')}</button>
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

  function prefetchMediaToken(id) {
    if (!id || mediaTokenCache.has(id)) return;
    const promise = api(`/api/media/${encodeURIComponent(id)}/token`);
    mediaTokenCache.set(id, promise);
    promise.catch(() => mediaTokenCache.delete(id));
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
    initCaptureShield();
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
      let tokenPromise = mediaTokenCache.get(item.id);
      if (!tokenPromise) {
        tokenPromise = api(`/api/media/${encodeURIComponent(item.id)}/token`);
        mediaTokenCache.set(item.id, tokenPromise);
        tokenPromise.catch(() => mediaTokenCache.delete(item.id));
      }
      const token = await tokenPromise;
      if (item.type === 'video') {
        stage.innerHTML = '';
        const video = document.createElement('video');
        video.controls = false;
        video.playsInline = true;
        video.setAttribute('playsinline', '');
        video.setAttribute('controlsList', 'nodownload noplaybackrate noremoteplayback');
        video.setAttribute('disablePictureInPicture', '');
        video.setAttribute('disableRemotePlayback', '');
        video.preload = 'auto';
        video.src = token.url;
        stage.appendChild(video);
        video.addEventListener('contextmenu', (e) => e.preventDefault());

        // Barra de reprodução própria (adiantar, voltar e progresso).
        const fmt = (value) => {
          const s = Math.max(0, Math.round(Number(value) || 0));
          return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
        };
        const bar = document.createElement('div');
        bar.className = 'viewer-controls';
        bar.innerHTML = `
          <button type="button" data-vc-back aria-label="Voltar 10 segundos"><i class="fa-solid fa-backward-step" aria-hidden="true"></i></button>
          <button type="button" class="vc-play" data-vc-play aria-label="Reproduzir"><i class="fa-solid fa-play" aria-hidden="true"></i></button>
          <button type="button" data-vc-fwd aria-label="Adiantar 10 segundos"><i class="fa-solid fa-forward-step" aria-hidden="true"></i></button>
          <input type="range" min="0" max="1000" step="1" value="0" aria-label="Progresso do vídeo">
          <span class="vc-time">0:00 / 0:00</span>`;
        stage.appendChild(bar);
        const range = bar.querySelector('input');
        const timeEl = bar.querySelector('.vc-time');
        const playBtn = bar.querySelector('[data-vc-play]');
        const paint = () => {
          const duration = video.duration || 0;
          range.value = String(duration ? Math.round((video.currentTime / duration) * 1000) : 0);
          timeEl.textContent = `${fmt(video.currentTime)} / ${fmt(duration)}`;
        };
        const paintPlay = () => {
          playBtn.innerHTML = `<i class="fa-solid fa-${video.paused ? 'play' : 'pause'}" aria-hidden="true"></i>`;
          playBtn.setAttribute('aria-label', video.paused ? 'Reproduzir' : 'Pausar');
        };
        video.addEventListener('timeupdate', paint);
        video.addEventListener('loadedmetadata', paint);
        video.addEventListener('play', paintPlay);
        video.addEventListener('pause', paintPlay);
        range.addEventListener('input', () => {
          if (video.duration) video.currentTime = (Number(range.value) / 1000) * video.duration;
        });
        playBtn.addEventListener('click', () => {
          if (video.paused) video.play().catch(() => {});
          else video.pause();
        });
        bar.querySelector('[data-vc-back]').addEventListener('click', () => {
          video.currentTime = Math.max(0, video.currentTime - 10);
        });
        bar.querySelector('[data-vc-fwd]').addEventListener('click', () => {
          video.currentTime = Math.min(video.duration || 1e9, video.currentTime + 10);
        });
        video.addEventListener('click', () => {
          if (video.paused) video.play().catch(() => {});
          else video.pause();
        });
        paintPlay();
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
    const allowed = ['/', '/vip', '/conta', '/entrar', '/assinar'];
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
    // Na home, não cobre o palco de prévias: só depois de rolar além do hero.
    if (location.pathname === '/') {
      const onScroll = () => {
        if (window.scrollY > 480) {
          window.removeEventListener('scroll', onScroll);
          showInstallBanner();
        }
      };
      window.addEventListener('scroll', onScroll, { passive: true });
      setTimeout(() => {
        window.removeEventListener('scroll', onScroll);
        showInstallBanner();
      }, 25000);
      return;
    }
    setTimeout(showInstallBanner, 4000);
  }

  // ------------------------------------------------- cosmic background/motion
  const REDUCED_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function mulberry32(seed) {
    return function () {
      seed |= 0;
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function initCosmic() {
    if (document.getElementById('hv-cosmic')) return;
    const canvas = document.createElement('canvas');
    canvas.id = 'hv-cosmic';
    canvas.setAttribute('aria-hidden', 'true');
    document.body.appendChild(canvas);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const COLORS = ['221,184,255', '147,51,234', '53,210,255', '255,176,205', '255,255,255'];
    const rand = mulberry32(20261225);
    let stars = [];
    let meteor = null;
    let nextMeteor = 5000;
    let W = 0;
    let H = 0;

    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.75);
      W = window.innerWidth;
      H = window.innerHeight;
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const count = Math.max(36, Math.min(95, Math.round((W * H) / 16000)));
      stars = Array.from({ length: count }, () => ({
        x: rand() * W,
        y: rand() * H,
        r: 0.5 + rand() * 1.3,
        speed: 4 + rand() * 11,
        phase: rand() * Math.PI * 2,
        freq: 0.4 + rand() * 0.9,
        tw: 0.7 + rand() * 1.6,
        color: COLORS[Math.floor(rand() * COLORS.length)],
      }));
    }
    resize();
    window.addEventListener('resize', resize);

    function spawnMeteor() {
      const fromLeft = rand() > 0.5;
      meteor = {
        x: fromLeft ? W * 0.12 + rand() * W * 0.3 : W * 0.55 + rand() * W * 0.35,
        y: H * 0.08 + rand() * H * 0.25,
        vx: (fromLeft ? 1 : -1) * (340 + rand() * 220),
        vy: 200 + rand() * 140,
        born: performance.now(),
        life: 1100 + rand() * 500,
      };
    }

    function draw(now, dt) {
      ctx.clearRect(0, 0, W, H);
      const t = now / 1000;
      for (const s of stars) {
        s.y -= s.speed * dt;
        if (s.y < -4) {
          s.y = H + 4;
          s.x = rand() * W;
        }
        const x = s.x + Math.sin(t * s.freq + s.phase) * 7;
        const a = 0.22 + 0.55 * Math.abs(Math.sin(t * s.tw + s.phase));
        ctx.beginPath();
        ctx.arc(x, s.y, s.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${s.color},${a.toFixed(3)})`;
        ctx.fill();
      }
      if (!meteor && now > nextMeteor && !REDUCED_MOTION) spawnMeteor();
      if (meteor) {
        const age = now - meteor.born;
        const p = age / meteor.life;
        if (p >= 1) {
          meteor = null;
          nextMeteor = now + 6000 + rand() * 6000;
        } else {
          const x = meteor.x + meteor.vx * (age / 1000);
          const y = meteor.y + meteor.vy * (age / 1000);
          const fade = Math.sin(Math.PI * Math.min(1, p));
          const tail = 120;
          const grad = ctx.createLinearGradient(x, y, x - meteor.vx * 0.35, y - meteor.vy * 0.35);
          grad.addColorStop(0, `rgba(221,184,255,${(0.9 * fade).toFixed(3)})`);
          grad.addColorStop(0.35, `rgba(147,51,234,${(0.55 * fade).toFixed(3)})`);
          grad.addColorStop(1, 'rgba(53,210,255,0)');
          ctx.strokeStyle = grad;
          ctx.lineWidth = 1.8;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x - (meteor.vx / 1000) * tail, y - (meteor.vy / 1000) * tail);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(x, y, 2.1, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(255,255,255,${(0.95 * fade).toFixed(3)})`;
          ctx.fill();
        }
      }
    }

    if (REDUCED_MOTION) {
      draw(0, 0);
      return;
    }
    let last = performance.now();
    (function loop(now) {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!document.hidden) draw(now, dt);
      requestAnimationFrame(loop);
    })(last);
  }

  let fieldRaf = 0;
  function initPointerField() {
    if (REDUCED_MOTION) return;
    window.addEventListener('pointermove', (event) => {
      if (fieldRaf) return;
      fieldRaf = requestAnimationFrame(() => {
        fieldRaf = 0;
        const x = Math.round((event.clientX / Math.max(1, window.innerWidth)) * 100);
        const y = Math.round((event.clientY / Math.max(1, window.innerHeight)) * 100);
        document.documentElement.style.setProperty('--field-x', `${x}%`);
        document.documentElement.style.setProperty('--field-y', `${y}%`);
      });
    }, { passive: true });
  }

  const revealIO = REDUCED_MOTION
    ? null
    : new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting) {
              entry.target.classList.add('in');
              revealIO.unobserve(entry.target);
            }
          }
        },
        { threshold: 0.1, rootMargin: '0px 0px -5% 0px' },
      );

  function markReveals(root) {
    if (!revealIO || !root) return;
    const nodes = root.querySelectorAll
      ? root.querySelectorAll('.section, .faq details, .feature, .teaser, .stat, .admin-item, .card, .plan, .media-card')
      : [];
    let i = 0;
    for (const el of nodes) {
      if (el.classList.contains('reveal') || el.classList.contains('in')) continue;
      el.classList.add('reveal');
      if (el.matches('.plan, .media-card, .admin-item, .stat')) el.classList.add('reveal-flat');
      el.style.transitionDelay = `${(i % 4) * 70}ms`;
      i += 1;
      revealIO.observe(el);
    }
  }

  function initReveals() {
    if (!revealIO) return;
    markReveals(document);
    const mo = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) {
          if (node.nodeType === 1) markReveals(node.closest ? node.parentElement || document : document);
        }
      }
    });
    mo.observe(document.body, { childList: true, subtree: true });
  }

  function bindTilt(root) {
    if (REDUCED_MOTION || !window.gsap) return;
    if (!window.matchMedia('(pointer: fine)').matches) return;
    const scope = root && root.querySelectorAll ? root : document;
    for (const el of scope.querySelectorAll('.media-card, .plan')) {
      if (el.dataset.tiltBound) continue;
      el.dataset.tiltBound = '1';
      gsap.set(el, { transformPerspective: 900 });
      el.addEventListener('pointermove', (event) => {
        const rect = el.getBoundingClientRect();
        const px = (event.clientX - rect.left) / rect.width - 0.5;
        const py = (event.clientY - rect.top) / rect.height - 0.5;
        gsap.to(el, { rotationY: px * 7, rotationX: -py * 7, duration: 0.45, ease: 'power2.out', overwrite: 'auto' });
      });
      el.addEventListener('pointerleave', () => {
        gsap.to(el, { rotationX: 0, rotationY: 0, duration: 0.6, ease: 'power3.out', overwrite: 'auto' });
      });
    }
  }

  function initMotion() {
    try { initCosmic(); } catch {}
    try { initPointerField(); } catch {}
    try { initReveals(); } catch {}
    try { bindTilt(document); } catch {}
    if (REDUCED_MOTION || !window.gsap) return;
    try {
      const tl = gsap.timeline({ defaults: { ease: 'power3.out' } });
      tl.from('.topbar', { y: -18, autoAlpha: 0, duration: 0.7 }, 0)
        .from('.hero-copy > *', { y: 30, autoAlpha: 0, duration: 0.9, stagger: 0.1 }, 0.08)
        .from('#stage3d', { y: 36, autoAlpha: 0, scale: 0.97, duration: 1.05 }, 0.3)
        .from('.hero-actions', { y: 20, autoAlpha: 0, duration: 0.7 }, 0.5);
    } catch {}
    try {
      const moTilt = new MutationObserver((mutations) => {
        for (const mutation of mutations) {
          for (const node of mutation.addedNodes) {
            if (node.nodeType === 1) bindTilt(node.parentElement || document);
          }
        }
      });
      moTilt.observe(document.body, { childList: true, subtree: true });
    } catch {}
  }

  // ------------------------------------------------------ escudo anti-captura
  // A web não expõe evento de screenshot nem de gravação de tela, então o
  // máximo possível: esconder/desfocar o conteúdo quando a janela perde o
  // foco (control center, troca de app, gravador), quando a aba fica oculta
  // e nos atalhos de print/salvar conhecidos. O arquivo continua protegido
  // no servidor (token assinado + checagem VIP).
  let captureShieldEl = null;
  let shieldHideTimer = null;
  function initCaptureShield() {
    if (captureShieldEl) return captureShieldEl;
    captureShieldEl = document.createElement('div');
    captureShieldEl.className = 'capture-shield';
    captureShieldEl.setAttribute('role', 'alertdialog');
    captureShieldEl.setAttribute('aria-label', 'Conteúdo protegido');
    captureShieldEl.innerHTML = `
      <div class="cs-card">
        <div class="cs-icon">${icon('lock')}</div>
        <h2>Conteúdo protegido</h2>
        <p>Não é possível tirar print nem gravar a tela deste conteúdo.</p>
      </div>`;
    document.body.appendChild(captureShieldEl);

    const show = () => {
      clearTimeout(shieldHideTimer);
      captureShieldEl.classList.add('on');
    };
    const hide = () => {
      clearTimeout(shieldHideTimer);
      shieldHideTimer = setTimeout(() => captureShieldEl.classList.remove('on'), 700);
    };
    // blur também dispara quando o foco vai para uma aba embutida (iframe):
    // nesse caso não é captura de tela, então não cobre o conteúdo.
    const onBlur = () => {
      setTimeout(() => {
        const focused = document.activeElement;
        if (focused && focused.tagName === 'IFRAME') return;
        show();
      }, 150);
    };
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', hide);
    window.addEventListener('pagehide', show);
    document.addEventListener('freeze', show);
    document.addEventListener('resume', hide);
    document.addEventListener('visibilitychange', () => (document.hidden ? show() : hide()));
    document.addEventListener(
      'keydown',
      (event) => {
        const key = String(event.key || '');
        const combo =
          (event.metaKey || event.ctrlKey) &&
          event.shiftKey &&
          ['3', '4', '5', 's', 'S'].includes(key);
        const printKey = key === 'PrintScreen' || key === 'Snapshot';
        const printDialog = (event.metaKey || event.ctrlKey) && (key === 'p' || key === 'P');
        if (printKey || combo || printDialog) {
          event.preventDefault();
          show();
          if (printKey || combo) {
            navigator.clipboard?.writeText('').catch(() => {});
          }
        }
      },
      true,
    );
    return captureShieldEl;
  }

  // ------------------------------------------------------------ anti-copy
  function protectMedia() {
    initCaptureShield();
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

  // ------------------------------------------- SW registration + update prompt
  let swRegistration = null;
  let updateReloading = false;
  let pendingUpdateWorker = null;

  function showUpdateBanner(waitingWorker) {
    if (!waitingWorker) return;
    pendingUpdateWorker = waitingWorker;
    if (document.querySelector('.update-banner')) return;
    try {
      if (sessionStorage.getItem('hv_update_dismissed') === '1') return;
    } catch {}
    const el = document.createElement('div');
    el.className = 'update-banner';
    el.setAttribute('role', 'status');
    el.innerHTML = `
      <span class="update-icon"><i class="fa-solid fa-rotate" aria-hidden="true"></i></span>
      <span class="update-text">Nova versão do app disponível</span>
      <button class="btn sm" data-update-go type="button">Atualizar</button>
      <button class="update-x" data-update-x type="button" aria-label="Fechar">${icon('close')}</button>`;
    document.body.appendChild(el);
    $('[data-update-go]', el).addEventListener('click', async () => {
      el.remove();
      try { sessionStorage.removeItem('hv_update_dismissed'); } catch {}
      updateReloading = true; // este clique é dono do reload
      try {
        const reg = await navigator.serviceWorker.getRegistration();
        const target = (reg && reg.waiting) || pendingUpdateWorker;
        if (target) target.postMessage({ type: 'SKIP_WAITING' });
      } catch {}
      // Recarrega o app inteiro (topo), mesmo dentro do deck de abas.
      setTimeout(() => {
        try {
          (window.top || window).location.reload();
        } catch {
          location.reload();
        }
      }, 1200);
    });
    $('[data-update-x]', el).addEventListener('click', () => {
      try { sessionStorage.setItem('hv_update_dismissed', '1'); } catch {}
      el.remove();
    });
  }

  async function registerSW() {
    if (!('serviceWorker' in navigator)) return null;
    const hadController = Boolean(navigator.serviceWorker.controller);

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || updateReloading) return;
      updateReloading = true;
      location.reload();
    });

    let reg;
    try {
      reg = await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
    } catch {
      return null;
    }
    swRegistration = reg;

    const handleWaiting = () => {
      if (!reg.waiting) return;
      if (navigator.serviceWorker.controller) {
        showUpdateBanner(reg.waiting);
      } else {
        // Primeira instalação: ativa já, sem banner.
        try { reg.waiting.postMessage({ type: 'SKIP_WAITING' }); } catch {}
      }
    };
    handleWaiting();
    // Cobre a corrida entre register() resolver e o estado 'installed'.
    setTimeout(handleWaiting, 1200);
    setTimeout(handleWaiting, 3500);
    reg.addEventListener('updatefound', () => {
      const installing = reg.installing;
      if (!installing) return;
      installing.addEventListener('statechange', () => {
        if (installing.state === 'installed') handleWaiting();
      });
    });

    const checkForUpdate = () => {
      reg.update().catch(() => {});
    };
    setInterval(checkForUpdate, 60 * 60 * 1000);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') checkForUpdate();
    });
    return reg;
  }

  function getRegistration() {
    return swRegistration;
  }

  async function enablePush() {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
      throw new Error('Este navegador não suporta notificações. No iPhone, instale o site na tela inicial primeiro.');
    }
    const reg = swRegistration || (await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }));
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') throw new Error('Permissão de notificação não autorizada.');
    const { publicKey } = await api('/api/push/key');
    let existing = await reg.pushManager.getSubscription();
    if (existing?.options?.applicationServerKey) {
      // Inscrição antiga com chave VAPID trocada não recebe push: refaz.
      const onSub = new Uint8Array(existing.options.applicationServerKey);
      const wanted = urlBase64ToUint8Array(publicKey);
      const same = onSub.length === wanted.length && onSub.every((b, i) => b === wanted[i]);
      if (!same) {
        await existing.unsubscribe().catch(() => {});
        existing = null;
      }
    }
    const sub =
      existing ||
      (await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      }));
    await api('/api/push/subscribe', { method: 'POST', body: { subscription: sub } });
    return sub;
  }

  // Ao sair, mostra o código de acesso (permite copiar) para o usuário
  // conseguir entrar de novo em "Entrar com meu código".
  function showLogoutModal(code) {
    document.querySelector('.modal.logout-modal')?.remove();
    const modal = document.createElement('div');
    modal.className = 'modal logout-modal';
    modal.innerHTML = `
      <div class="modal-card">
        <div class="between" style="margin-bottom:12px">
          <h2 style="font-size:22px">Antes de sair</h2>
          <button class="icon-btn" data-close aria-label="Fechar">${icon('close')}</button>
        </div>
        <p class="small muted">Guarde seu código de acesso. Se quiser entrar de novo, use <strong>Entrar → Entrar com meu código</strong>.</p>
        <div class="pix-code" style="margin-top:14px"><code>${escapeHtml(code)}</code></div>
        <button class="btn block" data-copy type="button" style="margin-top:12px"><i class="fa-solid fa-copy" aria-hidden="true"></i> Copiar código</button>
        <button class="btn ghost block" data-confirm type="button" style="margin-top:10px">Sair da conta</button>
      </div>`;
    document.body.appendChild(modal);
    const close = () => modal.remove();
    modal.querySelector('[data-close]').addEventListener('click', close);
    modal.querySelector('[data-copy]').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(code);
        toast('Código copiado.', 'ok');
      } catch {
        toast('Não consegui copiar automaticamente.', 'error');
      }
    });
    modal.querySelector('[data-confirm]').addEventListener('click', async () => {
      try { await api('/api/auth/logout', { method: 'POST' }); } catch {}
      goHomeAfterLogout();
    });
    modal.addEventListener('click', (event) => { if (event.target === modal) close(); });
  }

  // Ao sair: para e descarta qualquer vídeo já carregado, remove as abas
  // pré-carregadas do deck e navega no topo para a homepage. Sem isso, a
  // camada VIP já renderizada continuava visível depois do logout.
  function goHomeAfterLogout() {
    try {
      // Saída intencional: não deixa a rede de segurança pós-Pix relogar.
      localStorage.removeItem('hv_last_txid');
    } catch {}
    try {
      for (const video of document.querySelectorAll('video')) {
        try { video.pause(); video.removeAttribute('src'); video.load(); } catch {}
      }
      for (const frame of document.querySelectorAll('iframe.tab-frame')) frame.remove();
      document.querySelector('.viewer')?.classList.add('hidden');
    } catch {}
    try {
      if (window.top && window.top !== window) {
        window.top.location.href = '/';
        return;
      }
    } catch {}
    location.href = '/';
  }

  async function logout() {
    let code = null;
    try {
      const data = await api('/api/account/access-code');
      code = data && data.code;
    } catch {}
    if (code) {
      showLogoutModal(code);
      return;
    }
    try { await api('/api/auth/logout', { method: 'POST' }); } catch {}
    goHomeAfterLogout();
  }

  // ---------------------------------------------- feedback do navbar
  // Som curto de toque (WebAudio) + vibração onde houver suporte. No iOS a
  // vibração não existe para web apps; o som respeita a chave de silêncio.
  let navAudioCtx = null;
  function navAudio() {
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return null;
    try {
      if (navigator.audioSession && navigator.audioSession.type !== 'ambient') {
        navigator.audioSession.type = 'ambient';
      }
      if (!navAudioCtx || navAudioCtx.state === 'closed') navAudioCtx = new Ctor();
    } catch {
      return null;
    }
    return navAudioCtx;
  }
  function primeNavAudio() {
    const ctx = navAudio();
    if (ctx && ctx.state !== 'running') ctx.resume().catch(() => {});
  }
  function playNavClick() {
    const ctx = navAudio();
    if (!ctx) return;
    try {
      if (ctx.state !== 'running') ctx.resume().catch(() => {});
      const now = ctx.currentTime;
      const tick = (type, f0, f1, peak, dur) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(f0, now);
        osc.frequency.exponentialRampToValueAtTime(f1, now + dur * 0.9);
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.linearRampToValueAtTime(peak, now + 0.0015);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + dur + 0.005);
      };
      tick('sine', 680, 240, 0.05, 0.02);
      tick('triangle', 1600, 720, 0.02, 0.009);
    } catch {}
  }
  function navFeedback() {
    try {
      if (navigator.vibrate) navigator.vibrate(12);
    } catch {}
    playNavClick();
  }

  function initNav(active) {
    $$('.bottom-nav .nav-item').forEach((el) => {
      if (el.dataset.nav === active) el.classList.add('active');
    });

    // ------------------------------------------------ deck de abas (app)
    // Padrão North Live: as telas da área logada ficam pré-carregadas e a troca
    // é um swipe horizontal animado, sem recarregar a página. Cada tela vizinha
    // roda num iframe same-origin (sessão compartilhada); a barra inferior fica
    // no documento de cima. Arrastar pra baixo no topo recarrega o sistema.
    const TAB_ROUTES = [
      { nav: 'vip', path: '/vip' },
      { nav: 'chat', path: '/chat' },
      { nav: 'conta', path: '/conta' },
    ];
    const inFrame = window.top !== window;
    const parentTabIndex = TAB_ROUTES.findIndex((r) => r.nav === active);
    let deck = null;

    function blockedSwipe(target) {
      let node = target instanceof Element ? target : null;
      while (node) {
        const style = getComputedStyle(node);
        if (style.overflowX === 'auto' || style.overflowX === 'scroll') return true;
        if (node.closest("input, textarea, select, [role='dialog'], [data-no-tab-swipe]")) return true;
        node = node.parentElement;
      }
      return false;
    }

    if (!inFrame && parentTabIndex !== -1) {
      const frames = new Map();
      const navItems = $$('.bottom-nav .nav-item');
      let current = parentTabIndex;
      const syncNav = (i) => {
        navItems.forEach((el) => el.classList.toggle('active', el.dataset.nav === TAB_ROUTES[i].nav));
      };
      const ensureFrame = (i) => {
        if (i === parentTabIndex) return null;
        let frame = frames.get(i);
        if (frame) return frame;
        frame = document.createElement('iframe');
        frame.className = 'tab-frame';
        frame.title = TAB_ROUTES[i].nav;
        frame.src = `${TAB_ROUTES[i].path}?embed=1`;
        frame.style.zIndex = String(70 + i);
        frame.setAttribute('aria-hidden', 'true');
        document.body.appendChild(frame);
        frames.set(i, frame);
        return frame;
      };
      const show = (i, opts = {}) => {
        if (i < 0 || i >= TAB_ROUTES.length || i === current) return;
        current = i;
        for (let j = 0; j < TAB_ROUTES.length; j++) {
          if (j === parentTabIndex) continue;
          const frame = ensureFrame(j);
          if (!frame) continue;
          const animate = opts.animate !== false;
          if (!animate) frame.classList.add('no-anim');
          frame.classList.toggle('on', j <= i);
          frame.setAttribute('aria-hidden', j <= i ? 'false' : 'true');
          if (!animate) {
            void frame.offsetWidth;
            frame.classList.remove('no-anim');
          }
        }
        syncNav(i);
        if (opts.push !== false) history.pushState({ hvTab: i }, '', TAB_ROUTES[i].path);
      };
      deck = { show, get current() { return current; } };
      history.replaceState({ hvTab: current }, '', location.pathname);
      window.addEventListener('popstate', (event) => {
        const i =
          event.state && typeof event.state.hvTab === 'number'
            ? event.state.hvTab
            : TAB_ROUTES.findIndex((r) => r.path === location.pathname);
        if (i >= 0) show(i, { push: false });
      });
      const preload = () => {
        for (let j = 0; j < TAB_ROUTES.length; j++) if (j !== parentTabIndex) ensureFrame(j);
      };
      if ('requestIdleCallback' in window) requestIdleCallback(preload, { timeout: 2000 });
      else setTimeout(preload, 600);

      window.addEventListener('message', (event) => {
        if (event.origin !== location.origin) return;
        const data = event.data || {};
        if (data.hv === 'swipe') show(current + (data.dir > 0 ? 1 : -1));
        else if (data.hv === 'pull') location.reload();
      });
    }

    // Swipe horizontal → aba vizinha (mesma lógica do use-tab-swipe do North Live).
    let startX = 0;
    let startY = 0;
    let tracking = false;
    let swipeFired = false;
    document.addEventListener('touchstart', (event) => {
      if (event.touches.length !== 1) return;
      const touch = event.touches[0];
      if (touch.clientX <= 28) return;
      if (blockedSwipe(event.target)) return;
      startX = touch.clientX;
      startY = touch.clientY;
      tracking = true;
      swipeFired = false;
    }, { passive: true });
    document.addEventListener('touchmove', (event) => {
      if (!tracking || swipeFired) return;
      const touch = event.touches[0];
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;
      if (Math.abs(dx) < 80 || Math.abs(dy) > Math.abs(dx) * 0.5) return;
      swipeFired = true;
      const dir = dx < 0 ? 1 : -1;
      if (inFrame) {
        try { window.top.postMessage({ hv: 'swipe', dir }, location.origin); } catch {}
      } else if (deck) {
        deck.show(deck.current + dir);
      }
    }, { passive: true });
    document.addEventListener('touchend', () => { tracking = false; }, { passive: true });
    document.addEventListener('touchcancel', () => { tracking = false; }, { passive: true });

    // Pull-to-refresh (padrão North Live): arrasta pra baixo no topo → atualiza.
    (function initPullRefresh(toParent) {
      if (document.querySelector('.pull-indicator')) return;
      const ind = document.createElement('div');
      ind.className = 'pull-indicator';
      ind.innerHTML = '<span class="pull-spin" aria-hidden="true"></span><span class="pull-label">Puxe para atualizar</span>';
      document.body.appendChild(ind);
      const label = ind.querySelector('.pull-label');
      let startY = null;
      let dist = 0;
      const atTop = () =>
        (window.scrollY || 0) <= 0 &&
        ((document.scrollingElement && document.scrollingElement.scrollTop) || 0) <= 0 &&
        ((document.querySelector('.chat-body') && document.querySelector('.chat-body').scrollTop) || 0) <= 0;
      const paint = (d, animate) => {
        dist = d;
        ind.style.transition = animate ? '' : 'none';
        ind.style.transform = `translate(-50%, ${-56 + Math.min(56, d * 0.5)}px)`;
        ind.style.opacity = d > 6 ? String(Math.min(1, d / 55)) : '0';
        if (label && !ind.classList.contains('busy')) {
          label.textContent = d > 70 ? 'Solte para atualizar' : 'Puxe para atualizar';
        }
      };
      document.addEventListener('touchstart', (event) => {
        if (event.touches.length !== 1 || !atTop()) return;
        startY = event.touches[0].clientY;
      }, { passive: true });
      document.addEventListener('touchmove', (event) => {
        if (startY === null) return;
        const dy = event.touches[0].clientY - startY;
        paint(dy <= 0 ? 0 : Math.min(110, dy * 0.65), dy <= 0);
      }, { passive: true });
      const finish = () => {
        if (startY === null) return;
        startY = null;
        if (dist > 70) {
          ind.classList.add('busy');
          if (label) label.textContent = 'Atualizando…';
          paint(80, true);
          if (toParent) {
            try { window.top.postMessage({ hv: 'pull' }, location.origin); } catch {}
          } else {
            location.reload();
          }
          setTimeout(() => paint(0, true), 900);
        } else {
          paint(0, true);
        }
      };
      document.addEventListener('touchend', finish, { passive: true });
      document.addEventListener('touchcancel', finish, { passive: true });
    })(inFrame);

    // Troca de aba com rolagem 3D: ícone gira 360°, conteúdo vira pra cima e
    // a próxima tela entra rolando. A sessão de quem logou atravessa tudo —
    // a navegação é na mesma origem, sem sair da conta.
    let leaving = false;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    $$('.bottom-nav .nav-item').forEach((el) => {
      el.addEventListener('pointerdown', primeNavAudio, { passive: true });
      el.addEventListener('click', (event) => {
        navFeedback();
        const href = el.getAttribute('href');
        if (!href || href.startsWith('http') || href.startsWith('#')) return;
        el.classList.remove('rolling');
        void el.offsetWidth;
        el.classList.add('rolling');
        let target;
        try {
          target = new URL(href, location.origin);
        } catch {
          return;
        }
        if (target.origin === location.origin && deck) {
          const tabIndex = TAB_ROUTES.findIndex((r) => r.path === target.pathname);
          if (tabIndex !== -1) {
            event.preventDefault();
            if (tabIndex === deck.current) window.scrollTo({ top: 0, behavior: 'smooth' });
            else deck.show(tabIndex);
            return;
          }
        }
        if (reducedMotion || leaving) return;
        if (target.origin !== location.origin) return;
        if (target.pathname === location.pathname) {
          event.preventDefault();
          window.scrollTo({ top: 0, behavior: 'smooth' });
          return;
        }
        event.preventDefault();
        leaving = true;
        const page = $('.page') || $('.chat-page');
        if (page) page.classList.add('page-leave');
        setTimeout(() => {
          location.href = href;
        }, 275);
      });
    });
    for (const logoutBtn of $$('[data-logout]')) logoutBtn.addEventListener('click', logout);
    me().then((data) => {
      const dot = $('[data-chat-dot]');
      if (dot && data.unreadMessages) dot.classList.remove('hidden');
    }).catch(() => {});
  }

  function playerNote() {
    return 'Reprodução protegida.';
  }

  window.HV = {
    $, $$, icon, ICONS, escapeHtml, api, money, dateBR, timeBR, planDurationLabel, toast,
    me, requireUser, initial, initAgeGate, openViewer, closeViewer, protectMedia, prefetchMediaToken,
    enablePush, logout, initNav, playerNote, initCaptureShield,
    initInstallBanner, showInstallBanner, installApp, isStandalone, isIOS,
    initMotion, bindTilt,
    registerSW, showUpdateBanner, getRegistration,
  };

  // Trava de viewport iOS (padrão North Live): sem pinch-to-zoom, sem zoom de
  // toque duplo acidental — a interface se comporta como app nativo.
  function initIosViewportLock() {
    const preventDefault = (e) => e.preventDefault();
    const preventPinch = (e) => {
      if (e.touches.length > 1) e.preventDefault();
    };
    let lastTouchEnd = 0;
    const preventDoubleTapZoom = (e) => {
      const now = Date.now();
      if (now - lastTouchEnd <= 300) {
        const target = e.target;
        const isEditable =
          target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable);
        if (!isEditable) e.preventDefault();
      }
      lastTouchEnd = now;
    };
    document.addEventListener('gesturestart', preventDefault, { passive: false });
    document.addEventListener('gesturechange', preventDefault, { passive: false });
    document.addEventListener('gestureend', preventDefault, { passive: false });
    document.addEventListener('touchstart', preventPinch, { passive: false });
    document.addEventListener('touchmove', preventPinch, { passive: false });
    document.addEventListener('touchend', preventDoubleTapZoom, { passive: false });
    document.addEventListener(
      'dblclick',
      (e) => {
        const target = e.target;
        const isEditable =
          target && target.closest && target.closest('input, textarea, select, [contenteditable]');
        if (!isEditable) e.preventDefault();
      },
      { passive: false },
    );
  }

  function bootMotion() {
    initIosViewportLock();
    registerSW().catch(() => {});
    initMotion();
    initInstallBanner();
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootMotion);
  } else {
    bootMotion();
  }
})();
