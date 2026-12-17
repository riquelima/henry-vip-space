'use strict';

const { WebSocketServer } = require('ws');
const { get, all, run, uid, nowIso } = require('./db');
const { parseCookies, userFromSession, COOKIE } = require('./auth');
const sync = require('./supabase-sync');
const config = require('./config');

const userSockets = new Map(); // userId -> Set<ws>
const adminSockets = new Set();

function toMessage(row) {
  return {
    id: row.id,
    userId: row.user_id,
    sender: row.sender,
    body: row.body,
    createdAt: row.created_at,
    readAt: row.read_at,
  };
}

function addSocket(map, key, ws) {
  if (!map.has(key)) map.set(key, new Set());
  map.get(key).add(ws);
}
function removeSocket(map, key, ws) {
  const set = map.get(key);
  if (!set) return;
  set.delete(ws);
  if (!set.size) map.delete(key);
}

function deliverToUser(userId, data) {
  const set = userSockets.get(userId);
  if (!set) return 0;
  const text = JSON.stringify(data);
  let n = 0;
  for (const ws of set) {
    if (ws.readyState === ws.OPEN) {
      ws.send(text);
      n++;
    }
  }
  return n;
}

function deliverToAdmins(data) {
  const text = JSON.stringify(data);
  for (const ws of adminSockets) {
    if (ws.readyState === ws.OPEN) ws.send(text);
  }
}

function isOnline(userId) {
  return userSockets.has(userId);
}

function onlineUserIds() {
  return [...userSockets.keys()];
}

function setupChat(server) {
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    let pathname = '/';
    try {
      pathname = new URL(req.url, 'http://local').pathname;
    } catch {
      socket.destroy();
      return;
    }
    if (pathname !== '/ws') {
      socket.destroy();
      return;
    }
    const cookies = parseCookies(req);
    const user = userFromSession(cookies[COOKIE]);
    if (!user) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.user = user;
      wss.emit('connection', ws);
    });
  });

  wss.on('connection', (ws) => {
    const user = ws.user;
    const isAdmin = user.role === 'admin';
    addSocket(userSockets, user.id, ws);
    if (isAdmin) adminSockets.add(ws);
    ws.msgTimes = [];

    ws.send(
      JSON.stringify({
        type: 'hello',
        userId: user.id,
        role: user.role,
        name: user.name,
      }),
    );

    if (isAdmin) {
      deliverToAdmins({ type: 'presence', userId: user.id, online: true });
    } else {
      deliverToAdmins({ type: 'presence', userId: user.id, online: true, name: user.name });
    }

    ws.on('message', (raw) => {
      let data;
      try {
        data = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (!data || typeof data.type !== 'string') return;

      const now = Date.now();
      ws.msgTimes = ws.msgTimes.filter((t) => now - t < 30_000);
      if (ws.msgTimes.length > 25) {
        ws.send(JSON.stringify({ type: 'error', error: 'Calma aí! Muitas mensagens seguidas.' }));
        return;
      }
      ws.msgTimes.push(now);

      if (data.type === 'message') {
        const body = String(data.body || '').trim().slice(0, 2000);
        if (!body) return;

        let targetId = user.id;
        let sender = 'user';
        if (isAdmin) {
          targetId = String(data.userId || '');
          sender = 'admin';
          if (!get('SELECT id FROM users WHERE id = ?', targetId)) return;
        }

        const id = uid('msg_');
        run(
          'INSERT INTO messages (id, user_id, sender, body, created_at) VALUES (?, ?, ?, ?, ?)',
          id,
          targetId,
          sender,
          body,
          nowIso(),
        );
        sync.syncMessage(id).catch(() => {});
        const message = toMessage(
          get('SELECT * FROM messages WHERE id = ?', id),
        );

        if (sender === 'user') {
          deliverToUser(targetId, { type: 'message', message });
          deliverToAdmins({
            type: 'admin:new',
            userId: targetId,
            userName: user.name,
            message,
          });
          // Admin também recebe push quando o assinante manda mensagem.
          try {
            const push = require('./push');
            push
              .sendToUser(config.adminUserId, {
                title: `Nova mensagem de ${user.name || 'assinante'}`,
                body: body.length > 90 ? body.slice(0, 90) + '…' : body,
                url: '/admin',
                tag: 'admin-chat',
              })
              .catch(() => {});
          } catch {}
        } else {
          deliverToUser(targetId, { type: 'message', message });
          deliverToAdmins({ type: 'admin:sent', userId: targetId, message });
          try {
            const push = require('./push');
            push
              .sendToUser(targetId, {
                title: 'Henry VIP',
                body: body.length > 90 ? body.slice(0, 90) + '…' : body,
                url: '/chat',
                tag: 'chat',
              })
              .catch(() => {});
          } catch {
            // push opcional
          }
        }
      }

      if (data.type === 'typing') {
        if (isAdmin) {
          const targetId = String(data.userId || '');
          deliverToUser(targetId, { type: 'typing', from: 'admin' });
        } else {
          deliverToAdmins({ type: 'typing', userId: user.id, from: 'user', name: user.name });
        }
      }

      if (data.type === 'read') {
        if (isAdmin) {
          const targetId = String(data.userId || '');
          const unreadIds = all(
            "SELECT id FROM messages WHERE user_id = ? AND sender = 'user' AND read_at IS NULL",
            targetId,
          ).map((r) => r.id);
          run(
            "UPDATE messages SET read_at = ? WHERE user_id = ? AND sender = 'user' AND read_at IS NULL",
            nowIso(),
            targetId,
          );
          for (const id of unreadIds) sync.syncMessage(id).catch(() => {});
          deliverToUser(targetId, { type: 'read', by: 'admin' });
        } else {
          run(
            "UPDATE messages SET read_at = ? WHERE user_id = ? AND sender = 'admin' AND read_at IS NULL",
            nowIso(),
            user.id,
          );
          deliverToAdmins({ type: 'read', userId: user.id, by: 'user' });
        }
      }
    });

    ws.on('close', () => {
      removeSocket(userSockets, user.id, ws);
      if (isAdmin) adminSockets.delete(ws);
      if (!userSockets.has(user.id)) {
        deliverToAdmins({ type: 'presence', userId: user.id, online: false });
      }
    });
  });

  return wss;
}

module.exports = {
  setupChat,
  deliverToUser,
  deliverToAdmins,
  isOnline,
  onlineUserIds,
  toMessage,
};
