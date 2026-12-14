/* painel do administrador */
(() => {
  'use strict';
  const { $, $$, icon, api, money, dateBR, timeBR, toast, escapeHtml, initial, enablePush } = HV;

  const state = {
    me: null,
    users: [],
    chats: [],
    media: [],
    activeChat: null,
    ws: null,
    online: new Set(),
    settings: null,
    plans: [],
  };

  for (const el of $$('[data-icon]')) el.innerHTML = icon(el.dataset.icon);
  for (const el of $$('[data-logout]')) el.addEventListener('click', () => HV.logout());

  // ============================================================== login/app
  function showLogin() {
    $('#adminLogin').classList.remove('hidden');
    $('#adminApp').classList.add('hidden');
  }

  function showApp() {
    $('#adminLogin').classList.add('hidden');
    $('#adminApp').classList.remove('hidden');
    connectWs();
    const tab = (location.hash || '#home').slice(1);
    go(['home', 'media', 'subs', 'chat', 'notify', 'settings'].includes(tab) ? tab : 'home');
  }

  $('#adminLoginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('#adminLoginBtn');
    const err = $('#adminLoginError');
    err.textContent = '';
    btn.disabled = true;
    btn.innerHTML = '<span class="spin"></span> Entrando...';
    try {
      const data = await api('/api/auth/login', {
        method: 'POST',
        body: { email: $('#adminEmail').value.trim(), password: $('#adminPassword').value },
      });
      if (data.user.role !== 'admin') {
        err.textContent = 'Essa conta não é administradora.';
        btn.disabled = false;
        btn.textContent = 'Entrar no painel';
        return;
      }
      state.me = data.user;
      showApp();
    } catch (error) {
      err.textContent = error.message;
      btn.disabled = false;
      btn.textContent = 'Entrar no painel';
    }
  });

  // ================================================================== tabs
  function go(tab) {
    $$('.admin-tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    $$('.admin-view').forEach((p) => p.classList.toggle('hidden', p.dataset.panel !== tab));
    if (location.hash !== '#' + tab) history.replaceState(null, '', '#' + tab);
    window.scrollTo({ top: 0 });
    if (tab === 'home') loadStats();
    if (tab === 'media') loadMedia();
    if (tab === 'subs') { loadUsers(); loadPayments(); }
    if (tab === 'chat') loadChats();
    if (tab === 'notify') { loadNotifyHistory(); ensureUsers(); }
    if (tab === 'settings') loadSettings();
  }

  for (const tabBtn of $$('.admin-tab')) tabBtn.addEventListener('click', () => go(tabBtn.dataset.tab));
  for (const goto of $$('[data-goto]')) goto.addEventListener('click', () => go(goto.dataset.goto));

  // ================================================================= stats
  function renderMiniBars(el, series, key, fmt) {
    if (!el) return;
    const max = Math.max(1, ...series.map((d) => d[key] || 0));
    el.innerHTML = series
      .map(
        (d) =>
          `<span class="mini-bar" title="${d.day}: ${fmt(d[key] || 0)}"><i style="height:${Math.max(2, Math.round(((d[key] || 0) / max) * 100))}%"></i><em>${d.day.slice(8)}</em></span>`,
      )
      .join('');
  }

  async function loadStats() {
    try {
      const s = await api('/api/admin/stats');
      $('#statSubs').textContent = s.activeSubs;
      $('#statRevenue').textContent = money(s.revenue);
      $('#statRevenue30').textContent = `${money(s.revenue30)} nos últimos 30 dias`;
      $('#statUsers').textContent = s.users;
      $('#statMedia').textContent = s.mediaCount;
      $('#statPending').textContent = s.pendingPix;
      $('#statUnread').textContent = s.unread;
      if ($('#onlineNow')) $('#onlineNow').textContent = String(s.online || 0);
      if ($('#expiringSoon')) $('#expiringSoon').textContent = String(s.expiring || 0);
      const series = s.series || [];
      renderMiniBars($('#chartRevenue'), series, 'revenue', (n) => money(n));
      renderMiniBars($('#chartUsers'), series, 'users', (n) => String(n));
      if ($('#chartRevenueSum')) $('#chartRevenueSum').textContent = money(series.reduce((a, d) => a + (d.revenue || 0), 0));
      if ($('#chartUsersSum')) $('#chartUsersSum').textContent = String(series.reduce((a, d) => a + (d.users || 0), 0));
      $('#pushStats').textContent = `${s.pushCount} dispositivo(s) com notificações ativas.`;
      renderPayments(s.recentPayments, $('#recentPayments'), false);
    } catch (error) {
      toast(error.message, 'error');
    }
  }
  $('#refreshHome').addEventListener('click', loadStats);

  // ================================================================= mídia
  function mediaItem(m) {
    return `<div class="admin-item" data-media-item="${m.id}">
      <img class="ai-media" src="${escapeHtml(m.posterUrl)}" alt="" loading="lazy">
      <div class="ai-body">
        <div class="ai-title">${escapeHtml(m.title)}</div>
        <div class="ai-sub">${m.type === 'video' ? 'Vídeo' : 'Foto'} · ${m.visibility === 'vip' ? 'VIP' : 'Público'} · ${m.views} view(s)</div>
      </div>
      <div class="actions">
        <button class="btn xs ghost" data-toggle="${m.id}" title="Alternar visibilidade">${m.visibility === 'vip' ? 'Público' : 'VIP'}</button>
        <button class="btn xs danger" data-delete="${m.id}" title="Apagar">${icon('trash')}</button>
      </div>
    </div>`;
  }

  async function loadMedia() {
    try {
      const data = await api('/api/admin/media');
      state.media = data.items;
      $('#mediaCount').textContent = String(data.items.length);
      const list = $('#mediaList');
      list.innerHTML = data.items.length
        ? data.items.map(mediaItem).join('')
        : '<div class="empty-state"><strong>Nada postado ainda</strong>Publica teu primeiro vídeo acima.</div>';
      for (const btn of $$('[data-toggle]', list)) {
        btn.addEventListener('click', async () => {
          const m = state.media.find((x) => x.id === btn.dataset.toggle);
          try {
            await api(`/api/admin/media/${m.id}`, { method: 'PATCH', body: { visibility: m.visibility === 'vip' ? 'public' : 'vip' } });
            toast('Visibilidade atualizada.', 'ok');
            loadMedia();
          } catch (error) { toast(error.message, 'error'); }
        });
      }
      for (const btn of $$('[data-delete]', list)) {
        btn.addEventListener('click', async () => {
          if (!confirm('Apagar esse conteúdo para sempre?')) return;
          try {
            await api(`/api/admin/media/${btn.dataset.delete}`, { method: 'DELETE' });
            toast('Conteúdo apagado.', 'ok');
            loadMedia();
            loadStats();
          } catch (error) { toast(error.message, 'error'); }
        });
      }
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  const mediaFileInput = $('#mediaFile');
  mediaFileInput.addEventListener('change', () => {
    const f = mediaFileInput.files[0];
    if (!f) return;
    $('#uploadZoneText').innerHTML = `${icon(f.type.startsWith('video') ? 'video' : 'photo')} <strong>${escapeHtml(f.name)}</strong><br><span class="tiny">${(f.size / 1024 / 1024).toFixed(1)} MB · toque para trocar</span>`;
  });

  $('#uploadForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const file = mediaFileInput.files[0];
    const title = $('#mediaTitle').value.trim();
    if (!file) return toast('Escolha um arquivo.', 'error');
    if (!title) return toast('Dê um título ao conteúdo.', 'error');

    const fd = new FormData();
    fd.append('file', file);
    fd.append('title', title);
    fd.append('description', $('#mediaDescription').value.trim());
    fd.append('visibility', $('#mediaVisibility').value);
    const poster = $('#mediaPoster').files[0];
    if (poster) fd.append('poster', poster);

    const btn = $('#uploadBtn');
    const progress = $('#uploadProgress');
    const bar = $('i', progress);
    btn.disabled = true;
    btn.innerHTML = '<span class="spin"></span> Publicando...';
    progress.classList.remove('hidden');
    bar.style.width = '0%';

    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/admin/media');
    xhr.withCredentials = true;
    xhr.upload.addEventListener('progress', (ev) => {
      if (ev.lengthComputable) bar.style.width = `${Math.round((ev.loaded / ev.total) * 100)}%`;
    });
    xhr.addEventListener('load', () => {
      btn.disabled = false;
      btn.textContent = 'Publicar no espaço';
      progress.classList.add('hidden');
      let data = {};
      try { data = JSON.parse(xhr.responseText); } catch {}
      if (xhr.status >= 200 && xhr.status < 300) {
        toast('Conteúdo publicado!', 'ok');
        $('#uploadForm').reset();
        $('#uploadZoneText').innerHTML = `${icon('upload')} Toque para escolher um vídeo ou foto<br><span class="tiny">MP4, WebM, JPG, PNG · até 320 MB</span>`;
        loadMedia();
        loadStats();
      } else {
        toast(data.error || 'Falha no upload.', 'error');
      }
    });
    xhr.addEventListener('error', () => {
      btn.disabled = false;
      btn.textContent = 'Publicar no espaço';
      progress.classList.add('hidden');
      toast('Falha de conexão no upload.', 'error');
    });
    xhr.send(fd);
  });

  // ============================================================= assinantes
  async function loadUsers(q = '') {
    try {
      const data = await api(`/api/admin/users?q=${encodeURIComponent(q)}`);
      state.users = data.items;
      state.online = new Set(data.online || []);
      const list = $('#usersList');
      list.innerHTML = data.items.length
        ? data.items
            .map(
              (u) => `<div class="admin-item">
                <span class="avatar dark">${escapeHtml(initial(u.name))}</span>
                <div class="ai-body">
                  <div class="ai-title">${escapeHtml(u.name)} <span class="presence-dot${state.online.has(u.id) ? ' on' : ''}"></span> ${u.isVip ? '<span class="chip gold" style="height:18px;font-size:8px">VIP</span>' : ''}</div>
                  <div class="ai-sub">${escapeHtml(u.email)}</div>
                  <div class="ai-sub">${u.isVip ? `até ${dateBR(u.expiresAt)} · ${escapeHtml(u.planName || 'VIP')}` : 'sem assinatura'}</div>
                </div>
                <div class="actions"><button class="btn xs ghost" data-chat-user="${u.id}">Chat</button><button class="btn xs danger" data-del-user="${u.id}" data-user-name="${escapeHtml(u.name)}">Excluir</button></div>
              </div>`,
            )
            .join('')
        : '<div class="empty-state" style="padding:26px"><strong>Ninguém por aqui</strong>Nenhum usuário encontrado.</div>';
      for (const btn of $$('[data-chat-user]', list)) {
        btn.addEventListener('click', () => { go('chat'); setTimeout(() => openChat(btn.dataset.chatUser), 60); });
      }
      for (const btn of $$('[data-del-user]', list)) {
        btn.addEventListener('click', async () => {
          if (!confirm(`Excluir o assinante ${btn.dataset.userName}? Isso remove a conta e a assinatura do banco.`)) return;
          btn.disabled = true;
          try {
            await api(`/api/admin/users/${encodeURIComponent(btn.dataset.delUser)}`, { method: 'DELETE' });
            toast('Assinante excluído.', 'ok');
            loadUsers($('#userSearch').value.trim());
            loadStats();
          } catch (error) {
            toast(error.message, 'error');
            btn.disabled = false;
          }
        });
      }
      fillNotifyUsers();
    } catch (error) { toast(error.message, 'error'); }
  }

  $('#userSearchBtn').addEventListener('click', () => loadUsers($('#userSearch').value.trim()));
  $('#userSearch').addEventListener('keydown', (e) => { if (e.key === 'Enter') loadUsers($('#userSearch').value.trim()); });

  function paymentItem(p, withActions = true) {
    const badge = p.status === 'paid' ? 'green' : p.status === 'pending' ? 'gold' : 'muted';
    const label = p.status === 'paid' ? 'Pago' : p.status === 'pending' ? 'Pendente' : 'Expirado';
    return `<div class="admin-item">
      <div class="ai-body">
        <div class="ai-title">${escapeHtml(p.userName || '')} · ${money(p.amountCents)}</div>
        <div class="ai-sub">${escapeHtml(p.planName || 'VIP')} · ${dateBR(p.createdAt, true)}</div>
        <div class="ai-sub">txid ${escapeHtml(p.txid)}</div>
      </div>
      <div class="actions">
        <span class="chip ${badge}">${label}</span>
        ${withActions && p.status === 'pending' ? `<button class="btn xs" data-confirm="${p.id}">Confirmar</button>` : ''}
        ${withActions ? `<button class="btn xs danger" data-delpay="${p.id}">Excluir</button>` : ''}
      </div>
    </div>`;
  }

  function renderPayments(items, target, withActions = true) {
    if (!target) return;
    target.innerHTML = items && items.length
      ? items.map((p) => paymentItem(p, withActions)).join('')
      : '<div class="empty-state" style="padding:26px"><strong>Nenhum Pix</strong>As cobranças aparecem aqui.</div>';
    for (const btn of $$('[data-confirm]', target)) {
      btn.addEventListener('click', async () => {
        if (!confirm('Confirmar que esse Pix foi recebido? O acesso do usuário será liberado.')) return;
        try {
          await api(`/api/admin/payments/${btn.dataset.confirm}/confirm`, { method: 'POST' });
          toast('Pix confirmado e acesso liberado.', 'ok');
          loadPayments();
          loadUsers();
          loadStats();
        } catch (error) { toast(error.message, 'error'); }
      });
    }
    for (const btn of $$('[data-delpay]', target)) {
      btn.addEventListener('click', async () => {
        if (!confirm('Excluir este Pix do histórico? Ele sai dos cálculos de receita.')) return;
        btn.disabled = true;
        try {
          await api(`/api/admin/payments/${encodeURIComponent(btn.dataset.delpay)}`, { method: 'DELETE' });
          toast('Pix excluído.', 'ok');
          loadPayments();
          loadStats();
        } catch (error) {
          toast(error.message, 'error');
          btn.disabled = false;
        }
      });
    }
  }

  async function loadPayments() {
    try {
      const data = await api('/api/admin/payments');
      renderPayments(data.items, $('#paymentsList'));
    } catch (error) { toast(error.message, 'error'); }
  }

  // ================================================================== chat
  function connectWs() {
    if (state.ws && state.ws.readyState <= 1) return;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/ws`);
    state.ws = ws;
    ws.addEventListener('message', (event) => {
      let data;
      try { data = JSON.parse(event.data); } catch { return; }
      handleWs(data);
    });
    ws.addEventListener('close', () => {
      state.ws = null;
      setTimeout(connectWs, 2500);
    });
  }

  function handleWs(data) {
    if (data.type === 'presence') {
      if (data.online) state.online.add(data.userId);
      else state.online.delete(data.userId);
      const conv = state.chats.find((c) => c.id === data.userId);
      if (conv) conv.online = data.online;
      if (state.activeChat === data.userId) {
        $('#threadOnline').classList.toggle('on', data.online);
        $('#threadStatus').textContent = data.online ? 'online agora' : 'offline';
      }
      renderChats();
    }
    if (data.type === 'admin:new') {
      const conv = state.chats.find((c) => c.id === data.userId);
      if (conv) {
        conv.lastMessage = data.message.body;
        conv.lastAt = data.message.createdAt;
        if (state.activeChat !== data.userId) conv.unread = (conv.unread || 0) + 1;
      } else {
        loadChats();
      }
      if (state.activeChat === data.userId) appendThreadMessage(data.message);
      renderChats();
    }
    if (data.type === 'admin:sent') {
      if (state.activeChat === data.userId) appendThreadMessage(data.message);
      const conv = state.chats.find((c) => c.id === data.userId);
      if (conv) { conv.lastMessage = data.message.body; conv.lastAt = data.message.createdAt; }
      renderChats();
    }
    if (data.type === 'typing' && state.activeChat === data.userId) {
      $('#threadStatus').textContent = 'digitando…';
      clearTimeout(state.typingTimer);
      state.typingTimer = setTimeout(() => {
        $('#threadStatus').textContent = state.online.has(data.userId) ? 'online agora' : 'offline';
      }, 2500);
    }
    if (data.type === 'read' && state.activeChat === data.userId) {
      // mensagens do admin lidas pelo usuário
    }
  }

  async function loadChats() {
    try {
      const data = await api('/api/admin/chats');
      state.chats = data.items;
      for (const c of state.chats) if (state.online.has(c.id)) c.online = true;
      renderChats();
    } catch (error) { toast(error.message, 'error'); }
  }

  function renderChats() {
    const list = $('#adminChatList');
    if (!list) return;
    $('#chatOnlineCount').textContent = `${state.online.size} online`;
    const unread = state.chats.reduce((n, c) => n + (c.unread || 0), 0);
    $('#chatUnreadTab').innerHTML = unread ? `<span class="unread-dot" style="display:inline-grid;vertical-align:middle;margin-left:4px">${unread}</span>` : '';
    list.innerHTML = state.chats.length
      ? state.chats
          .map(
            (c) => `<div class="admin-item chat-conv ${state.activeChat === c.id ? 'active' : ''}" data-conv="${c.id}">
              <span class="avatar dark" style="position:relative">${escapeHtml(initial(c.name))}
                <i class="online-mini ${c.online ? 'on' : ''}" style="position:absolute;right:-1px;bottom:-1px;border:2px solid var(--surface)"></i>
              </span>
              <div class="ai-body">
                <div class="ai-title">${escapeHtml(c.name)}</div>
                <div class="ai-sub">${escapeHtml(c.lastMessage || 'Sem mensagens ainda')}</div>
              </div>
              <div class="stack" style="gap:4px;justify-items:end">
                <span class="tiny muted">${c.lastAt ? timeBR(c.lastAt) : ''}</span>
                ${c.unread ? `<span class="unread-dot">${c.unread}</span>` : ''}
              </div>
            </div>`,
          )
          .join('')
      : '<div class="empty-state" style="padding:26px"><strong>Nenhuma conversa</strong>Quando alguém chamar no chat, aparece aqui.</div>';
    for (const row of $$('[data-conv]', list)) row.addEventListener('click', () => openChat(row.dataset.conv));
  }

  function threadBubble(m) {
    const mine = m.sender === 'admin';
    return `<div class="bubble ${mine ? 'me' : 'them'}">${escapeHtml(m.body).replace(/\n/g, '<br>')}<span class="time">${timeBR(m.createdAt)}</span></div>`;
  }

  function appendThreadMessage(m) {
    const thread = $('#adminThread');
    thread.insertAdjacentHTML('beforeend', threadBubble(m));
    thread.scrollTop = thread.scrollHeight;
  }

  async function openChat(userId) {
    try {
      const data = await api(`/api/admin/chats/${userId}/messages`);
      state.activeChat = userId;
      $('#chatListView').classList.add('hidden');
      $('#chatThreadView').classList.remove('hidden');
      $('#threadName').textContent = data.user.name;
      $('#threadEmail').textContent = data.user.email;
      $('#threadAvatar').textContent = initial(data.user.name);
      const online = state.online.has(userId);
      $('#threadOnline').classList.toggle('on', online);
      $('#threadStatus').textContent = online ? 'online agora' : 'offline';
      const thread = $('#adminThread');
      thread.innerHTML = data.messages.length
        ? data.messages.map(threadBubble).join('')
        : '<p class="hint center" style="margin:auto">Nenhuma mensagem ainda.</p>';
      thread.scrollTop = thread.scrollHeight;
      const conv = state.chats.find((c) => c.id === userId);
      if (conv) conv.unread = 0;
      renderChats();
      if (state.ws?.readyState === WebSocket.OPEN) state.ws.send(JSON.stringify({ type: 'read', userId }));
      $('#adminReply').focus();
    } catch (error) { toast(error.message, 'error'); }
  }

  $('#chatBack').addEventListener('click', () => {
    state.activeChat = null;
    $('#chatThreadView').classList.add('hidden');
    $('#chatListView').classList.remove('hidden');
    loadChats();
  });

  async function sendReply() {
    const input = $('#adminReply');
    const body = input.value.trim();
    if (!body || !state.activeChat) return;
    input.value = '';
    if (state.ws?.readyState === WebSocket.OPEN) {
      state.ws.send(JSON.stringify({ type: 'message', userId: state.activeChat, body }));
    } else {
      try {
        const data = await api(`/api/admin/chats/${state.activeChat}/message`, { method: 'POST', body: { body } });
        appendThreadMessage(data.message);
      } catch (error) { toast(error.message, 'error'); input.value = body; }
    }
  }
  $('#adminSend').addEventListener('click', sendReply);
  $('#adminReply').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && window.matchMedia('(min-width: 700px)').matches) {
      e.preventDefault();
      sendReply();
    }
  });

  // ================================================================ avisos
  function fillNotifyUsers() {
    const select = $('#notifyUser');
    if (!select) return;
    select.innerHTML = state.users.map((u) => `<option value="${u.id}">${escapeHtml(u.name)} · ${escapeHtml(u.email)}</option>`).join('');
  }
  async function ensureUsers() {
    if (!state.users.length) await loadUsers();
    else fillNotifyUsers();
  }

  async function loadNotifyHistory() {
    try {
      const data = await api('/api/admin/notifications');
      $('#notifyHistory').innerHTML = data.items.length
        ? data.items.map((n) => `<div class="admin-item"><div class="ai-body"><div class="ai-title">${escapeHtml(n.title)}</div><div class="ai-sub">${escapeHtml(n.body)}</div></div><span class="tiny muted">${dateBR(n.createdAt)}</span></div>`).join('')
        : '<div class="empty-state" style="padding:26px"><strong>Nada enviado</strong>Os avisos enviados aparecem aqui.</div>';
    } catch (error) { toast(error.message, 'error'); }
  }
  $('#notifyAudience').addEventListener('change', (e) => {
    $('#notifyUserField').classList.toggle('hidden', e.target.value !== 'user');
  });

  $('#notifyForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const audienceSel = $('#notifyAudience').value;
    const audience = audienceSel === 'user' ? `user:${$('#notifyUser').value}` : audienceSel;
    try {
      const res = await api('/api/admin/notifications', {
        method: 'POST',
        body: { title: $('#notifyTitle').value.trim(), body: $('#notifyBody').value.trim(), audience },
      });
      toast(`Aviso enviado para ${res.sent} dispositivo(s).`, 'ok');
      $('#notifyForm').reset();
      $('#notifyUserField').classList.add('hidden');
      loadNotifyHistory();
    } catch (error) { toast(error.message, 'error'); }
  });

  $('#adminPushBtn')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.innerHTML = '<span class="spin"></span> Ativando…';
    try {
      await enablePush();
      toast('Notificações ativadas neste aparelho.', 'ok');
      btn.innerHTML = '<i class="fa-solid fa-check" aria-hidden="true"></i> Notificações ativas';
    } catch (error) {
      toast(error.message, 'error');
      btn.disabled = false;
      btn.innerHTML = '<i class="fa-solid fa-bell" aria-hidden="true"></i> Ativar notificações neste aparelho';
    }
  });

  $('#testPushBtn')?.addEventListener('click', async () => {
    if (!state.me) return toast('Entra no painel de novo para testar.', 'error');
    try {
      const res = await api('/api/admin/notifications', {
        method: 'POST',
        body: {
          title: 'Teste · Henry VIP',
          body: 'Push funcionando neste aparelho.',
          audience: `user:${state.me.id}`,
          url: '/vip',
        },
      });
      if (res.sent > 0) toast(`Teste enviado para ${res.sent} dispositivo(s).`, 'ok');
      else toast('Nenhum dispositivo ativou push ainda. Ativa em Espaço VIP → Ativar neste aparelho.', 'error');
    } catch (error) { toast(error.message, 'error'); }
  });

  // =============================================================== ajustes
  async function loadSettings() {
    try {
      const s = await api('/api/admin/settings');
      state.settings = s;
      $('#pixKey').value = s.pixKey || '';
      $('#pixKeyType').value = s.pixKeyType || 'aleatoria';
      $('#pixName').value = s.pixName || '';
      $('#pixCity').value = s.pixCity || '';
      $('#pixBank').value = s.pixBank || '';
      $('#webhookUrl').textContent = s.webhookUrl;
      $('#webhookSecret').textContent = s.webhookSecret;
      const efiEl = $('#efiStatusText');
      if (efiEl && s.efi) {
        efiEl.textContent = s.efi.configured
          ? ` API ativa (${s.efi.env}) · chave ${s.efi.pixKey || '—'}`
          : ' API não configurada — usando chave estática';
      }
      $('#siteName').value = s.siteName || '';
      $('#siteTagline').value = s.tagline || '';
      $('#vipBanner').value = s.vipBanner || '';
      $('#chatGreeting').value = s.chatGreeting || '';
      loadPlans();
    } catch (error) { toast(error.message, 'error'); }
  }

  $('#pixForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/api/admin/settings', {
        method: 'PUT',
        body: {
          pixKey: $('#pixKey').value.trim(),
          pixKeyType: $('#pixKeyType').value,
          pixName: $('#pixName').value.trim(),
          pixCity: $('#pixCity').value.trim(),
          pixBank: $('#pixBank').value.trim(),
        },
      });
      toast('Dados do Pix salvos.', 'ok');
    } catch (error) { toast(error.message, 'error'); }
  });

  $('#siteForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/api/admin/settings', {
        method: 'PUT',
        body: {
          siteName: $('#siteName').value.trim(),
          tagline: $('#siteTagline').value.trim(),
          vipBanner: $('#vipBanner').value.trim(),
          chatGreeting: $('#chatGreeting').value.trim(),
        },
      });
      toast('Textos salvos.', 'ok');
    } catch (error) { toast(error.message, 'error'); }
  });

  $('#copyWebhook').addEventListener('click', async () => {
    const text = `URL: ${$('#webhookUrl').textContent}\nSegredo: ${$('#webhookSecret').textContent}`;
    try { await navigator.clipboard.writeText(text); toast('Webhook copiado.', 'ok'); }
    catch { toast('Não foi possível copiar.', 'error'); }
  });

  $('#adminPasswordForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/api/admin/password', {
        method: 'POST',
        body: { current: $('#adminCurrent').value, next: $('#adminNext').value },
      });
      $('#adminCurrent').value = '';
      $('#adminNext').value = '';
      toast('Senha do admin alterada.', 'ok');
    } catch (error) { toast(error.message, 'error'); }
  });

  async function loadPlans() {
    try {
      const data = await api('/api/admin/plans');
      state.plans = data.plans;
      $('#plansEditor').innerHTML = data.plans
        .map(
          (p) => `<div class="card flat" data-plan-card="${p.id}">
            <div class="between" style="margin-bottom:10px"><span class="chip gold">${escapeHtml(p.name)}</span><label class="check" style="font-size:11px"><input type="checkbox" data-p-active ${p.active ? 'checked' : ''}> ativo</label></div>
            <div class="form-grid" style="gap:8px">
              <input class="input" data-p-name value="${escapeHtml(p.name)}" placeholder="Nome" style="min-height:44px">
              <input class="input" data-p-price value="${(p.priceCents / 100).toFixed(2)}" inputmode="decimal" placeholder="Preço (R$)" style="min-height:44px">
              <input class="input" data-p-days value="${p.days}" inputmode="numeric" placeholder="Dias" style="min-height:44px">
              <input class="input" data-p-hours value="${p.hours || 0}" inputmode="numeric" placeholder="Horas (0)" style="min-height:44px">
              <input class="input" data-p-badge value="${escapeHtml(p.badge || '')}" placeholder="Selo (opcional)" style="min-height:44px">
              <button class="btn xs ghost" data-p-save="${p.id}">Salvar plano</button>
            </div>
          </div>`,
        )
        .join('');
      for (const btn of $$('[data-p-save]')) {
        btn.addEventListener('click', async () => {
          const card = btn.closest('[data-plan-card]');
          try {
            await api(`/api/admin/plans/${btn.dataset.pSave}`, {
              method: 'PATCH',
              body: {
                name: $('[data-p-name]', card).value,
                priceCents: Math.round(Number($('[data-p-price]', card).value.replace(',', '.')) * 100),
                days: Number($('[data-p-days]', card).value),
                hours: Number($('[data-p-hours]', card).value || 0),
                badge: $('[data-p-badge]', card).value || null,
                active: $('[data-p-active]', card).checked,
              },
            });
            toast('Plano salvo.', 'ok');
            loadPlans();
          } catch (error) { toast(error.message, 'error'); }
        });
      }
    } catch (error) { toast(error.message, 'error'); }
  }

  // =================================================================== boot
  (async () => {
    try {
      const data = await api('/api/me');
      if (data.user && data.user.role === 'admin') {
        state.me = data.user;
        showApp();
      } else {
        showLogin();
      }
    } catch {
      showLogin();
    }
  })();
})();
