import { DurableObject } from 'cloudflare:workers';

const MAX_STATE = 32768;
const MAX_REQUEST = 6000;
const REQUESTS_PER_MINUTE = 24;
const MAX_PENDING = 128;
const MAX_REQUESTS = 4000;
const ROOM_LIFETIME = 12 * 60 * 60 * 1000;

export default {
  async fetch(request, env) {
    const match = new URL(request.url).pathname.match(/^\/booth\/(booth_[a-z0-9]{24})$/);
    if (!match || request.method !== 'GET') return new Response('Unknown room path', {status: 404});
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('WebSocket required', {status: 426});
    }
    const origin = request.headers.get('Origin');
    if (!origin || !env.BOOTH_ORIGINS.split(',').map(s => s.trim()).includes(origin)) {
      return new Response('Origin denied', {status: 403});
    }
    return env.ROOMS.getByName(match[1]).fetch(request);
  }
};

function send(socket, frame) {
  try { socket.send(JSON.stringify(frame)); }
  catch { socket.close(1011, 'Reconnect'); }
}

// Give the host a short guest ID. Keep the full session digest in the relay.
function actorOf(key) {
  return Array.from(atob(key).slice(0, 8), c => c.charCodeAt(0).toString(16).padStart(2, '0')).join('');
}

export class PartyRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    this.sql.exec(`CREATE TABLE IF NOT EXISTS room (
      singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
      owner TEXT NOT NULL, expires INTEGER NOT NULL,
      seq INTEGER DEFAULT 0, snapshot TEXT, closed INTEGER DEFAULT 0
    )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS requests (
      id TEXT UNIQUE NOT NULL, guest TEXT NOT NULL, created INTEGER NOT NULL, body TEXT
    )`);
  }

  fetch() {
    if (this.ctx.getWebSockets().length >= 64) return new Response('Room full', {status: 429});
    const [client, socket] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(socket);
    socket.serializeAttachment({});
    return new Response(null, {status: 101, webSocket: client});
  }

  async webSocketMessage(socket, raw) {
    const session = socket.deserializeAttachment();
    const budget = session.role === 'host' && session.key ? MAX_STATE : MAX_REQUEST;
    if (typeof raw !== 'string' || raw.length > budget + 1000) return socket.close(1009, 'Frame size');
    let m;
    try { m = JSON.parse(raw); } catch { return socket.close(1007, 'Invalid JSON'); }
    if (!m || typeof m !== 'object') return socket.close(1008, 'Invalid frame');
    if (!session.role) {
      if (m.type !== 'hello' || !['host', 'guest'].includes(m.role) ||
          typeof m.key !== 'string' || !/^[a-z0-9]{32}$/.test(m.key)) {
        return socket.close(1008, 'Invalid session');
      }
      const scoped = m.role === 'guest' ? this.ctx.id.toString() + ':' + m.key : m.key;
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(scoped));
      const key = btoa(String.fromCharCode(...new Uint8Array(digest)));
      if (socket.deserializeAttachment().role) return socket.close(1008, 'Already joined');
      return this.join(socket, m, key);
    }

    const room = this.sql.exec('SELECT * FROM room').toArray()[0];
    if (!room || room.closed || Date.now() >= room.expires) return socket.close(4004, 'Party ended');
    if (session.role === 'host' && session.key !== room.owner) return socket.close(1008, 'Host only');
    if (session.role === 'host' && m.type === 'received') return this.received(m.id);
    if (typeof m.id !== 'string' || !/^[a-z0-9]{24}$/.test(m.id) ||
        typeof m.body !== 'string' || m.body.length > budget || !/^[a-zA-Z0-9_-]{38,}$/.test(m.body)) {
      return socket.close(1008, 'Invalid envelope');
    }
    if (session.role === 'guest' && m.type === 'request') return this.request(socket, session.key, m);
    if (session.role !== 'host' || m.type !== 'state' || !Number.isSafeInteger(m.seq) || m.seq <= 0) {
      return socket.close(1008, 'Invalid operation');
    }
    if (m.seq > room.seq) {
      const closed = m.closed === true;
      this.sql.exec('UPDATE room SET snapshot = ?, seq = ?, closed = ?', m.body, m.seq, Number(closed));
      if (closed) this.sql.exec('DELETE FROM requests');
      for (const peer of this.ctx.getWebSockets()) {
        if (peer.deserializeAttachment()?.role === 'guest') {
          send(peer, {type: 'state', body: m.body});
          if (closed) peer.close(4004, 'Party ended');
        }
      }
    }
    send(socket, {type: 'stored', id: m.id});
  }

  async join(socket, m, key) {
    const room = this.sql.exec('SELECT * FROM room').toArray()[0];
    const now = Date.now();
    if (room && (room.closed || now >= room.expires)) return socket.close(4004, 'Party ended');
    if (!room) {
      if (m.role !== 'host' || m.create !== true) return socket.close(4004, 'Party unavailable');
      const expires = now + ROOM_LIFETIME;
      this.sql.exec('INSERT INTO room (singleton,owner,expires) VALUES (1,?,?)', key, expires);
      await this.ctx.storage.setAlarm(expires);
    } else if (m.role === 'host' && key !== room.owner) {
      return socket.close(4003, 'Invalid host credential');
    }
    if (m.role === 'host') {
      for (const peer of this.ctx.getWebSockets()) {
        if (peer.deserializeAttachment()?.role === 'host') {
          peer.serializeAttachment({role: 'retired'});
          peer.close(4009, 'Host moved');
        }
      }
    }
    socket.serializeAttachment({role: m.role, key});
    if (m.role === 'host') {
      send(socket, {type: 'ready'});
      for (const req of this.sql.exec('SELECT id, body, guest FROM requests WHERE body IS NOT NULL ORDER BY rowid')) {
        send(socket, {type: 'request', id: req.id, body: req.body, actor: actorOf(req.guest)});
      }
    } else {
      send(socket, {type: 'ready', actor: actorOf(key)});
      if (room.snapshot) send(socket, {type: 'state', body: room.snapshot});
      for (const req of this.sql.exec('SELECT id FROM requests WHERE guest=? AND body IS NULL ORDER BY rowid DESC LIMIT 20', key)) {
        send(socket, {type: 'received', id: req.id});
      }
    }
  }

  request(socket, guest, m) {
    const existing = this.sql.exec('SELECT guest, body FROM requests WHERE id=?', m.id).toArray()[0];
    if (existing) {
      if (existing.guest !== guest || (existing.body && existing.body !== m.body)) {
        return socket.close(1008, 'Conflicting request');
      }
      send(socket, {type: 'stored', id: m.id});
      if (!existing.body) send(socket, {type: 'received', id: m.id});
      return;
    }
    const now = Date.now();
    const counts = this.sql.exec(`SELECT count(*) AS total, count(body) AS pending,
      count(*) FILTER (WHERE guest=? AND created>?) AS recent FROM requests`, guest, now - 60000).one();
    if (counts.total >= MAX_REQUESTS || counts.pending >= MAX_PENDING || counts.recent >= REQUESTS_PER_MINUTE) {
      return send(socket, {type: 'limit', id: m.id});
    }
    this.sql.exec('INSERT INTO requests VALUES (?,?,?,?)', m.id, guest, now, m.body);
    send(socket, {type: 'stored', id: m.id});
    for (const peer of this.ctx.getWebSockets()) {
      if (peer.deserializeAttachment()?.role === 'host') send(peer, {type: 'request', id: m.id, body: m.body, actor: actorOf(guest)});
    }
  }

  received(id) {
    if (typeof id !== 'string') return;
    const req = this.sql.exec('UPDATE requests SET body=NULL WHERE id=? AND body IS NOT NULL RETURNING guest', id).toArray()[0];
    if (!req) return;
    for (const peer of this.ctx.getWebSockets()) {
      const session = peer.deserializeAttachment();
      if (session?.role === 'guest' && session.key === req.guest) send(peer, {type: 'received', id});
    }
  }

  async alarm() {
    for (const socket of this.ctx.getWebSockets()) socket.close(4004, 'Party expired');
    this.ctx.storage.transactionSync(() => {
      this.sql.exec('DELETE FROM requests');
      this.sql.exec('DELETE FROM room');
    });
  }
}
