/* home */
(() => {
  'use strict';
  const { $, $$, icon, api, money, escapeHtml, planDurationLabel, initAgeGate, me, initNav } = HV;

  initAgeGate();

  for (const el of $$('[data-icon]')) el.innerHTML = icon(el.dataset.icon);
  for (const el of $$('[data-lock]')) el.innerHTML = icon('lock');
  const year = $('#year');
  if (year) year.textContent = new Date().getFullYear();

  // ------------------------------------------------- viral cuts (hyperframe)
  // Cortes rápidos de vídeos/fotos públicos: vídeo tocando no centro,
  // laterais em 3D, barras estilo stories e palavra cinética por corte.
  const stage = $('#stage3d');
  const deck = $('#viralDeck');
  const mainSlot = $('#viralMain');
  const prevSlot = $('#viralPrev');
  const nextSlot = $('#viralNext');
  const barsWrap = $('#viralBars');
  const wordEl = $('#viralWord');
  const REDUCED = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const FALLBACK = [
    { title: 'Conteúdo quente', ph: 'ph-a' },
    { title: 'Exclusivo', ph: 'ph-b' },
    { title: 'O que você não vê no X', ph: 'ph-c' },
    { title: 'Sem corte', ph: 'ph-d' },
    { title: 'Direto comigo', ph: 'ph-e' },
    { title: 'Só pra assinantes', ph: 'ph-f' },
  ];

  let items = FALLBACK;
  let idx = 0;
  let paused = false;
  let segmentTween = null;
  let tokenCache = new Map();
  let swiped = false;

  function cutDuration(item) {
    if (!item || !item.id) return 2.4;
    return item.type === 'video' ? 2.9 : 2.2;
  }

  async function tokenFor(item) {
    if (!item || !item.id) return null;
    if (tokenCache.has(item.id)) return tokenCache.get(item.id);
    try {
      const data = await api(`/api/media/${encodeURIComponent(item.id)}/token`);
      tokenCache.set(item.id, data.url);
      return data.url;
    } catch {
      return null;
    }
  }

  function captionFor() {
    // Sem texto dentro do carrossel: o título aparece só na palavra abaixo dele.
    return '';
  }

  function fillSlot(slot, item, asVideo) {
    if (!slot) return;
    slot.innerHTML = '';
    if (!item) return;
    if (!item.id) {
      slot.innerHTML = `<div class="viral-fallback ${escapeHtml(item.ph || 'ph-a')}"></div>${captionFor(item)}`;
      return;
    }
    if (asVideo && item.type === 'video') {
      const video = document.createElement('video');
      video.muted = true;
      video.loop = true;
      video.playsInline = true;
      video.setAttribute('playsinline', '');
      video.setAttribute('preload', 'metadata');
      video.setAttribute('disablePictureInPicture', '');
      video.className = 'viral-media';
      slot.appendChild(video);
      slot.insertAdjacentHTML('beforeend', captionFor(item));
      // Conteúdo VIP: toca só a prévia curta (15 s), nunca o arquivo completo.
      const srcPromise = item.locked && item.previewUrl ? Promise.resolve(item.previewUrl) : tokenFor(item);
      srcPromise.then((url) => {
        if (!url || !document.body.contains(video)) return;
        video.src = url;
        if (!paused && !REDUCED) video.play().catch(() => {});
      });
      return;
    }
    const img = document.createElement('img');
    img.src = item.posterUrl || '/icons/icon-192.png';
    img.onerror = () => { img.onerror = null; img.src = '/icons/icon-192.png'; };
    img.alt = '';
    img.loading = 'lazy';
    img.draggable = false;
    img.className = 'viral-media';
    slot.appendChild(img);
    slot.insertAdjacentHTML('beforeend', captionFor(item));
  }

  function wordFor(item) {
    const title = String(item.title || '').trim().toLowerCase();
    return title.length > 2 ? title : 'sem corte';
  }

  function renderWord(item) {
    if (!wordEl) return;
    const next = wordFor(item);
    if (wordEl.textContent === next) return;
    if (window.gsap && !REDUCED) {
      gsap.to(wordEl, {
        yPercent: -60,
        autoAlpha: 0,
        duration: 0.22,
        ease: 'power2.in',
        onComplete: () => {
          wordEl.textContent = next;
          gsap.fromTo(wordEl, { yPercent: 60, autoAlpha: 0 }, { yPercent: 0, autoAlpha: 1, duration: 0.38, ease: 'power3.out' });
        },
      });
    } else {
      wordEl.textContent = next;
    }
  }

  function renderBars() {
    if (!barsWrap) return;
    barsWrap.innerHTML = items.map(() => '<span class="viral-bar"><i></i></span>').join('');
  }

  function paintBars() {
    if (!barsWrap) return;
    [...barsWrap.children].forEach((bar, i) => {
      bar.classList.toggle('done', i < idx);
      bar.classList.toggle('active', i === idx);
      const fill = bar.querySelector('i');
      if (fill && i !== idx) fill.style.transform = i < idx ? 'scaleX(1)' : 'scaleX(0)';
    });
  }

  function pauseVideos() {
    if (!mainSlot) return;
    const video = mainSlot.querySelector('video');
    if (video) video.pause();
  }
  function resumeVideos() {
    if (!mainSlot || paused || REDUCED) return;
    const video = mainSlot.querySelector('video');
    if (video) video.play().catch(() => {});
  }

  function armSegment() {
    if (segmentTween) segmentTween.kill();
    if (REDUCED || !window.gsap) return;
    const fill = barsWrap && idx < barsWrap.children.length
      ? barsWrap.children[idx].querySelector('i')
      : null;
    if (!fill) return;
    segmentTween = gsap.fromTo(
      fill,
      { scaleX: 0 },
      {
        scaleX: 1,
        duration: cutDuration(items[idx]),
        ease: 'none',
        paused,
        onComplete: () => show(idx + 1, 1),
      },
    );
  }

  function show(nextIdx, dir = 1) {
    if (!items.length || !mainSlot) return;
    idx = ((nextIdx % items.length) + items.length) % items.length;
    const item = items[idx];
    const prevItem = items[(idx - 1 + items.length) % items.length];
    const nextItem = items[(idx + 1) % items.length];
    fillSlot(prevSlot, prevItem, false);
    fillSlot(nextSlot, nextItem, false);
    paintBars();
    renderWord(item);

    if (window.gsap && !REDUCED) {
      const layer = captionFor(item);
      gsap.killTweensOf(mainSlot);
      const swap = () => {
        fillSlot(mainSlot, item, true);
        if (paused) pauseVideos();
      };
      gsap.to(mainSlot, {
        autoAlpha: 0,
        scale: 0.96,
        x: -26 * dir,
        filter: 'blur(6px)',
        duration: 0.22,
        ease: 'power2.in',
        onComplete: () => {
          swap();
          gsap.fromTo(
            mainSlot,
            { autoAlpha: 0, scale: 1.1, x: 30 * dir, filter: 'blur(6px)' },
            { autoAlpha: 1, scale: 1, x: 0, filter: 'blur(0px)', duration: 0.5, ease: 'power3.out', clearProps: 'filter' },
          );
        },
      });
      void layer;
    } else {
      fillSlot(mainSlot, item, true);
    }
    armSegment();
  }

  function setPaused(value) {
    paused = value;
    if (stage) stage.classList.toggle('is-paused', paused);
    if (segmentTween) {
      if (paused) segmentTween.pause();
      else segmentTween.resume();
    }
    if (paused) pauseVideos();
    else resumeVideos();
  }

  function buildStage(list) {
    const source = Array.isArray(list) && list.length >= 1 ? list.slice(0, 8) : FALLBACK;
    items = source;
    idx = 0;
    renderBars();
    show(0, 1);
    // Pré-carrega os vídeos públicos; conteúdo VIP usa a prévia (nunca o
    // token do arquivo completo, que exige assinatura).
    for (const item of items) {
      if (item.type === 'video' && !item.locked) tokenFor(item);
    }
  }

  if (stage && deck) {
    buildStage([]);
    deck.addEventListener('click', (event) => {
      if (swiped) return;
      if (event.target.closest('button')) return;
      setPaused(!paused);
    });
    const prevBtn = $('#viralPrevBtn');
    const nextBtn = $('#viralNextBtn');
    if (prevBtn) prevBtn.addEventListener('click', (e) => { e.stopPropagation(); show(idx - 1, -1); });
    if (nextBtn) nextBtn.addEventListener('click', (e) => { e.stopPropagation(); show(idx + 1, 1); });

    let downX = null;
    deck.addEventListener('pointerdown', (e) => { downX = e.clientX; });
    deck.addEventListener('pointerup', (e) => {
      if (downX === null) return;
      const dx = e.clientX - downX;
      downX = null;
      if (Math.abs(dx) > 42) {
        swiped = true;
        show(dx < 0 ? idx + 1 : idx - 1, dx < 0 ? 1 : -1);
        setTimeout(() => { swiped = false; }, 80);
      }
    });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        if (segmentTween) segmentTween.pause();
        pauseVideos();
      } else if (!paused) {
        if (segmentTween) segmentTween.resume();
        resumeVideos();
      }
    });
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
      wrap.innerHTML = '<div class="empty-state"><strong>Planos em breve</strong>Fale com o Henry para liberar o acesso.</div>';
      return;
    }
    wrap.innerHTML = plans
      .map(
        (p, i) => `
        <a class="plan ${i === 1 ? 'selected' : ''}" href="/assinar?plan=${encodeURIComponent(p.id)}">
          ${p.badge ? `<span class="badge ${/escolhido/i.test(p.badge) ? 'badge-gold' : /valor/i.test(p.badge) ? 'badge-pink' : ''}">${escapeHtml(p.badge)}</span>` : ''}
          <span class="radio"></span>
          <span class="plan-body">
            <span class="plan-name">${escapeHtml(p.name)}</span>
            <span class="plan-desc">${planDurationLabel(p)} de acesso total</span>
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
  // Grade inferior: prévias VIP já desfocadas no servidor, rodando em loop e
  // trocando o conjunto a cada 30 s (sempre aparece coisa diferente).
  function buildTeasers(list) {
    const grid = document.querySelector('.teaser-grid');
    if (!grid || !list.length) return;
    const pool = list.slice();
    let offset = 0;
    const render = () => {
      const picks = [];
      for (let k = 0; k < 4 && k < pool.length; k++) picks.push(pool[(offset + k) % pool.length]);
      grid.innerHTML = picks
        .map(
          (it) => `
          <div class="teaser teaser-live">
            <video muted loop playsinline preload="metadata" src="${escapeHtml(it.blurUrl)}"></video>
            <span class="tag badge">VIP</span>
            <div class="lock">${icon('lock')}</div>
            <div class="teaser-title">${escapeHtml(it.title || 'Prévia VIP')}</div>
          </div>`,
        )
        .join('');
      for (const v of grid.querySelectorAll('video')) {
        v.play().catch(() => {});
      }
      offset = (offset + picks.length) % pool.length;
      setTimeout(render, 30000);
    };
    render();
  }

  async function loadGallery() {
    try {
      const data = await api('/api/gallery');
      const items = (data && data.items) || [];
      if (items.length >= 1) buildStage(items);
      buildTeasers(items.filter((it) => it.blurUrl));
    } catch {
      // mantém placeholders
    }
  }

  // ------------------------------------------------------------------- auth
  async function loadMe() {
    try {
      const data = await me();
      if (!data.user) return;
      // Logado, a home ganha a mesma barra das outras telas (com o botão
      // Início): quem já pagou nunca fica sem navegação ao voltar pro início.
      if (!document.querySelector('.bottom-nav')) {
        document.body.insertAdjacentHTML(
          'beforeend',
          `<nav class="bottom-nav" aria-label="Navegação">
            <a class="nav-item" data-nav="vip" href="/vip"><i class="fa-solid fa-crown" aria-hidden="true"></i>VIP</a>
            <a class="nav-item" data-nav="chat" href="/chat"><i class="fa-regular fa-message" aria-hidden="true"></i>Chat<span class="dot hidden" data-chat-dot></span></a>
            <a class="nav-item" data-nav="conta" href="/conta"><i class="fa-regular fa-user" aria-hidden="true"></i>Conta</a>
          </nav>`,
        );
        initNav('');
        const main = document.querySelector('main.page');
        if (main) main.classList.add('with-nav');
      }
    } catch {}
  }

  // ------------------------------------------ duo horizontal (arrastar pro lado)
  const duo = $('#duoTrack');
  if (duo) {
    const dots = $$('.duo-dot');
    let downX = null;
    let startScroll = 0;
    let dragging = false;
    let ticking = false;

    function paintDots() {
      const panel = duo.querySelector('.duo-panel');
      const w = panel ? panel.offsetWidth : duo.clientWidth;
      const idx = w > 0 ? Math.round(duo.scrollLeft / w) : 0;
      dots.forEach((dot, i) => dot.classList.toggle('is-active', i === idx));
    }

    duo.addEventListener('scroll', () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        ticking = false;
        paintDots();
      });
    }, { passive: true });

    duo.addEventListener('pointerdown', (event) => {
      if (event.pointerType === 'touch') return;
      downX = event.clientX;
      startScroll = duo.scrollLeft;
    });
    duo.addEventListener('pointermove', (event) => {
      if (downX === null) return;
      const dx = event.clientX - downX;
      if (!dragging && Math.abs(dx) > 6) {
        dragging = true;
        duo.classList.add('dragging');
      }
      if (dragging) duo.scrollLeft = startScroll - dx;
    });
    const endDrag = () => {
      if (dragging) {
        duo.classList.remove('dragging');
        setTimeout(() => { dragging = false; }, 60);
      }
      downX = null;
    };
    duo.addEventListener('pointerup', endDrag);
    duo.addEventListener('pointercancel', endDrag);
    duo.addEventListener('click', (event) => {
      if (!dragging) return;
      event.preventDefault();
      event.stopPropagation();
    }, true);
  }

  // --------------------------------------- rotating headline (efeito 3D suave)
  const phraseEl = $('#heroPhrase');
  if (phraseEl && items) {
    const PHRASES = [
      { t: 'Entre no meu ', em: 'Espaço VIP' },
      { icon: 'fire', t: '+150 ', em: 'posts' },
      { t: 'Assine ', em: 'agora' },
      { t: 'Conteúdo ', em: 'exclusivo' },
      { t: 'Só para ', em: 'assinantes' },
      { t: 'Sem dados ', em: 'coletados' },
      { icon: 'bolt', t: 'Pague no ', em: 'Pix' },
      { t: 'Acesso ', em: 'imediato' },
      { t: 'Todos os ', em: 'vídeos' },
      { t: 'Rápido, sem ', em: 'burocracia' },
    ];
    const phraseHTML = (p) =>
      `${p.icon ? `<i class="fa-solid fa-${p.icon}" aria-hidden="true"></i>` : ''}${escapeHtml(p.t)}<em>${escapeHtml(p.em)}</em>`;
    let phraseIdx = 0;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!reducedMotion) {
      const rotatePhrase = () => {
        if (document.hidden) return;
        phraseIdx = (phraseIdx + 1) % PHRASES.length;
        const next = PHRASES[phraseIdx];
        if (window.gsap) {
          gsap.to(phraseEl, {
            rotationX: -78,
            y: -6,
            autoAlpha: 0,
            filter: 'blur(4px)',
            duration: 0.36,
            ease: 'power2.in',
            transformOrigin: '50% 100%',
            onComplete: () => {
              phraseEl.innerHTML = phraseHTML(next);
              gsap.fromTo(
                phraseEl,
                { rotationX: 78, y: 10, autoAlpha: 0, filter: 'blur(4px)' },
                {
                  rotationX: 0,
                  y: 0,
                  autoAlpha: 1,
                  filter: 'blur(0px)',
                  duration: 0.62,
                  ease: 'power3.out',
                  transformOrigin: '50% 0%',
                  clearProps: 'filter,transform',
                },
              );
            },
          });
        } else {
          phraseEl.innerHTML = phraseHTML(next);
        }
      };
      setTimeout(() => setInterval(rotatePhrase, 2800), 3200);
    }
  }

  loadMe();
  loadPlans();
  loadGallery();
})();
