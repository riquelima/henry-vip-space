/* chat do assinante */
(() => {
  'use strict';
  const { $, api, timeBR, escapeHtml, toast, requireUser, initNav } = HV;

  initNav('chat');

  const body = $('#chatBody');
  const input = $('#chatText');
  const sendBtn = $('#sendBtn');
  const status = $('#chatStatus');
  const statusDot = $('#chatStatusDot');

  let ws = null;
  let retry = 0;
  let closedByPage = false;
  let typingEl = null;
  let typingTimer = null;
  let lastTypingSent = 0;
  let account = null;

  function scrollDown() {
    requestAnimationFrame(() => { body.scrollTop = body.scrollHeight; });
  }

  function bubble(message, animate = true) {
    const mine = message.sender === 'user';
    const el = document.createElement('div');
    el.className = `bubble ${mine ? 'me' : 'them'}`;
    if (!animate) el.style.animation = 'none';
    el.innerHTML = `${escapeHtml(message.body).replace(/\n/g, '<br>')}<span class="time">${timeBR(message.createdAt)}</span>`;
    body.appendChild(el);
    scrollDown();
    return el;
  }

  function systemNote(text) {
    const el = document.createElement('div');
    el.className = 'chat-day';
    el.textContent = text;
    body.appendChild(el);
    scrollDown();
  }

  function showTyping() {
    if (typingEl) return;
    typingEl = document.createElement('div');
    typingEl.className = 'bubble them';
    typingEl.innerHTML = '<span class="typing-dots"><i></i><i></i><i></i></span>';
    body.appendChild(typingEl);
    scrollDown();
    clearTimeout(typingTimer);
    typingTimer = setTimeout(hideTyping, 4000);
  }
  function hideTyping() {
    if (!typingEl) return;
    typingEl.remove();
    typingEl = null;
  }

  function setStatus(text, online) {
    status.textContent = text;
    status.style.color = online ? '#34d399' : '';
    statusDot.style.background = online ? 'var(--green)' : 'var(--muted-2)';
    statusDot.style.boxShadow = online ? '0 0 8px rgba(111,214,160,.6)' : 'none';
  }

  function connect() {
    if (closedByPage) return;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    ws = new WebSocket(`${proto}://${location.host}/ws`);

    ws.addEventListener('open', () => {
      retry = 0;
      setStatus('online', true);
      ws.send(JSON.stringify({ type: 'read' }));
    });

    ws.addEventListener('message', (event) => {
      let data;
      try { data = JSON.parse(event.data); } catch { return; }
      if (data.type === 'hello') {
        setStatus('online', true);
      } else if (data.type === 'message') {
        hideTyping();
        bubble(data.message);
        if (data.message.sender === 'admin') ws.send(JSON.stringify({ type: 'read' }));
      } else if (data.type === 'typing' && data.from === 'admin') {
        showTyping();
      } else if (data.type === 'error') {
        toast(data.error || 'Erro no chat.', 'error');
      }
    });

    ws.addEventListener('close', () => {
      ws = null;
      if (closedByPage) return;
      setStatus('reconectando…', false);
      retry = Math.min(retry + 1, 6);
      setTimeout(connect, 800 * retry);
    });
    ws.addEventListener('error', () => {});
  }

  async function send() {
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    input.style.height = 'auto';
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'message', body: text }));
    } else {
      try {
        const data = await api('/api/chat/message', { method: 'POST', body: { body: text } });
        bubble(data.message);
      } catch (error) {
        toast(error.message, 'error');
        input.value = text;
      }
    }
  }

  function onInput() {
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 120) + 'px';
    const now = Date.now();
    if (ws && ws.readyState === WebSocket.OPEN && now - lastTypingSent > 2500) {
      lastTypingSent = now;
      ws.send(JSON.stringify({ type: 'typing' }));
    }
  }

  async function start() {
    account = await requireUser('/chat');
    if (!account) return;

    try {
      const history = await api('/api/chat/history');
      body.innerHTML = '';
      if (history.greeting) {
        systemNote('Henry VIP · Direto');
        bubble({ sender: 'admin', body: history.greeting, createdAt: new Date().toISOString() }, false);
      }
      for (const message of history.messages) bubble(message, false);
      if (!history.messages.length && !history.greeting) {
        systemNote('Manda a primeira mensagem');
      }
      scrollDown();
    } catch (error) {
      if (error.status === 401) location.href = '/entrar?next=/chat';
      else toast(error.message, 'error');
    }

    connect();
  }

  sendBtn.addEventListener('click', send);
  input.addEventListener('input', onInput);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && window.matchMedia('(min-width: 700px)').matches) {
      e.preventDefault();
      send();
    }
  });
  window.addEventListener('pagehide', () => { closedByPage = true; if (ws) ws.close(); });

  start();
})();
