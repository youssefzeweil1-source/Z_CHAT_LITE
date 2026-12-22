import { DurableObject } from 'cloudflare:workers';

const ALLOWED_ORIGINS = new Set([
  'https://zeweil-chat.vercel.app',
  'https://youssefzeweil1-source.github.io',
  'http://localhost:5500',
  'http://127.0.0.1:5500'
]);
const MAX_PLAYERS = 8;
const ROUND_MS = 180_000;
const ROOM_TTL_MS = 60 * 60_000;
const WEAPONS = {
  pulse: { damage: 15, delay: 110 },
  ump: { damage: 10, delay: 75 },
  deagle: { damage: 42, delay: 380 }
};

function json(data, status = 200, origin = '') {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'access-control-allow-origin': origin || '*',
      'access-control-allow-methods': 'GET,POST,OPTIONS',
      'access-control-allow-headers': 'content-type',
      'vary': 'Origin'
    }
  });
}
function safeName(value) {
  const name = String(value || 'لاعب').replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, 20);
  return name || 'لاعب';
}
function safeColor(value, fallback) {
  return /^#[0-9a-f]{6}$/i.test(String(value || '')) ? value : fallback;
}
function randomToken(bytes = 24) {
  const data = new Uint8Array(bytes);
  crypto.getRandomValues(data);
  return Array.from(data, n => n.toString(16).padStart(2, '0')).join('');
}
function newCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, n => alphabet[n % alphabet.length]).join('');
}
function roomView(room) {
  const players = Object.values(room.players || {}).map(p => ({
    id: p.id, name: p.name, coat: p.coat, hair: p.hair, skin: p.skin,
    x: p.x || 0, y: p.y || 0.03, z: p.z || 0, yaw: p.yaw || 0,
    health: p.health, score: p.score, kills: p.kills, seq: p.seq || 0, online: !!p.online
  }));
  return { code: room.code, title: room.title, phase: room.phase, maxPlayers: room.maxPlayers, players, endsAt: room.endsAt || 0, hostId: room.hostId };
}
function allowedOrigin(request) {
  const origin = request.headers.get('Origin') || '';
  return !origin || ALLOWED_ORIGINS.has(origin) ? origin : null;
}

export default {
  async fetch(request, env) {
    const origin = allowedOrigin(request);
    if (origin === null) return json({ error: 'المصدر غير مسموح له بالاتصال.' }, 403);
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: {
      'access-control-allow-origin': origin || '*', 'access-control-allow-methods': 'GET,POST,OPTIONS',
      'access-control-allow-headers': 'content-type', 'access-control-max-age': '86400', 'vary': 'Origin'
    }});
    if (url.pathname === '/health' && request.method === 'GET') return json({ ok: true, service: 'z-world-rooms', protocol: 'z-world-v1' }, 200, origin);

    const createMatch = url.pathname.match(/^\/api\/rooms\/?$/);
    if (createMatch && request.method === 'POST') {
      let input;
      try { input = await request.json(); } catch { return json({ error: 'بيانات الغرفة غير صالحة.' }, 400, origin); }
      const appearance = input.appearance || {};
      for (let attempt = 0; attempt < 8; attempt++) {
        const code = newCode();
        const stub = env.ROOMS.getByName(code);
        const response = await stub.fetch('https://room.internal/init', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ code, title: safeName(input.title || 'غرفة Z World'), maxPlayers: Math.max(2, Math.min(MAX_PLAYERS, Number(input.maxPlayers) || MAX_PLAYERS)), name: safeName(input.name), appearance })
        });
        if (response.status === 409) continue;
        return new Response(await response.text(), { status: response.status, headers: { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': origin || '*', 'access-control-allow-headers': 'content-type', 'vary': 'Origin' } });
      }
      return json({ error: 'تعذر إنشاء كود غرفة دلوقتي. جرّب تاني.' }, 503, origin);
    }

    const joinMatch = url.pathname.match(/^\/api\/rooms\/([A-Z0-9]{6})\/join$/i);
    if (joinMatch && request.method === 'POST') {
      let input;
      try { input = await request.json(); } catch { return json({ error: 'بيانات اللاعب غير صالحة.' }, 400, origin); }
      const code = joinMatch[1].toUpperCase();
      const response = await env.ROOMS.getByName(code).fetch('https://room.internal/join', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: safeName(input.name), appearance: input.appearance || {} })
      });
      return new Response(await response.text(), { status: response.status, headers: { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': origin || '*', 'access-control-allow-headers': 'content-type', 'vary': 'Origin' } });
    }

    const roomMatch = url.pathname.match(/^\/api\/rooms\/([A-Z0-9]{6})$/i);
    if (roomMatch && request.method === 'GET') {
      const code = roomMatch[1].toUpperCase();
      const response = await env.ROOMS.getByName(code).fetch('https://room.internal/info');
      return new Response(await response.text(), { status: response.status, headers: { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': origin || '*', 'vary': 'Origin' } });
    }

    const startMatch = url.pathname.match(/^\/api\/rooms\/([A-Z0-9]{6})\/start$/i);
    if (startMatch && request.method === 'POST') {
      let input;
      try { input = await request.json(); } catch { return json({ error: 'تعذر بدء المباراة.' }, 400, origin); }
      const code = startMatch[1].toUpperCase();
      const response = await env.ROOMS.getByName(code).fetch('https://room.internal/start', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input)
      });
      return new Response(await response.text(), { status: response.status, headers: { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': origin || '*', 'access-control-allow-headers': 'content-type', 'vary': 'Origin' } });
    }

    const wsMatch = url.pathname.match(/^\/ws\/([A-Z0-9]{6})$/i);
    if (wsMatch && request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
      const code = wsMatch[1].toUpperCase();
      return env.ROOMS.getByName(code).fetch(request);
    }
    return json({ error: 'المسار غير موجود.' }, 404, origin);
  }
};

export class GameRoom extends DurableObject {
  async getRoom() { return await this.ctx.storage.get('room') || null; }
  async sendAll(message) {
    const encoded = JSON.stringify(message);
    for (const ws of this.ctx.getWebSockets()) {
      try { ws.send(encoded); } catch { /* socket is closing */ }
    }
  }
  async snapshot(room, type = 'snapshot') {
    await this.sendAll({ type, room: roomView(room) });
  }
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/init' && request.method === 'POST') {
      const old = await this.getRoom();
      if (old && old.expiresAt > Date.now()) return json({ error: 'الكود مستخدم بالفعل.' }, 409);
      const input = await request.json();
      const playerId = randomToken(8), token = randomToken();
      const a = input.appearance || {};
      const room = {
        code: input.code, title: safeName(input.title), maxPlayers: Math.max(2, Math.min(MAX_PLAYERS, Number(input.maxPlayers) || MAX_PLAYERS)),
        phase: 'waiting', hostId: playerId, createdAt: Date.now(), expiresAt: Date.now() + ROOM_TTL_MS,
        players: { [playerId]: { id: playerId, token, name: safeName(input.name), coat: safeColor(a.coat, '#56624f'), hair: safeColor(a.hair, '#31213b'), skin: safeColor(a.skin, '#dfaa81'), x: 0, y: 0.03, z: 0, yaw: 0, health: 100, score: 0, kills: 0, online: false, seq: 0, lastPoseAt: 0, lastShotAt: 0 } }
      };
      await this.ctx.storage.put('room', room);
      await this.ctx.storage.setAlarm(room.expiresAt);
      return json({ room: roomView(room), playerId, token });
    }
    if (url.pathname === '/info' && request.method === 'GET') {
      const room = await this.getRoom();
      if (!room || room.expiresAt <= Date.now()) return json({ error: 'الغرفة مش موجودة أو انتهت.' }, 404);
      return json({ room: roomView(room) });
    }
    if (url.pathname === '/join' && request.method === 'POST') {
      const room = await this.getRoom();
      if (!room || room.expiresAt <= Date.now()) return json({ error: 'الغرفة مش موجودة أو انتهت.' }, 404);
      if (room.phase !== 'waiting') return json({ error: 'المباراة بدأت بالفعل؛ استنى الجولة الجاية.' }, 409);
      if (Object.keys(room.players).length >= room.maxPlayers) return json({ error: 'الغرفة مكتملة.' }, 409);
      const input = await request.json(), playerId = randomToken(8), token = randomToken();
      const a = input.appearance || {};
      room.players[playerId] = { id: playerId, token, name: safeName(input.name), coat: safeColor(a.coat, '#465360'), hair: safeColor(a.hair, '#291c18'), skin: safeColor(a.skin, '#dfaa81'), x: (Math.random() - .5) * 4, y: .03, z: (Math.random() - .5) * 4, yaw: 0, health: 100, score: 0, kills: 0, online: false, seq: 0, lastPoseAt: 0, lastShotAt: 0 };
      room.expiresAt = Date.now() + ROOM_TTL_MS;
      await this.ctx.storage.put('room', room);
      await this.ctx.storage.setAlarm(room.expiresAt);
      return json({ room: roomView(room), playerId, token });
    }
    if (url.pathname === '/start' && request.method === 'POST') {
      const room = await this.getRoom(), input = await request.json();
      const p = room?.players?.[input.playerId];
      if (!room || room.expiresAt <= Date.now()) return json({ error: 'الغرفة مش موجودة أو انتهت.' }, 404);
      if (!p || p.token !== input.token || p.id !== room.hostId) return json({ error: 'قائد الغرفة فقط يقدر يبدأ المباراة.' }, 403);
      if (room.phase !== 'waiting') return json({ error: 'المباراة بدأت بالفعل.' }, 409);
      if (Object.values(room.players).filter(x => x.online).length < 2) return json({ error: 'لازم لاعب تاني يدخل الغرفة الأول.' }, 409);
      room.phase = 'playing'; room.startedAt = Date.now(); room.endsAt = room.startedAt + ROUND_MS; room.expiresAt = room.endsAt + ROOM_TTL_MS;
      await this.ctx.storage.put('room', room);
      await this.ctx.storage.setAlarm(room.endsAt);
      await this.snapshot(room, 'round_start');
      return json({ room: roomView(room) });
    }
    if ((url.pathname === '/ws' || url.pathname.startsWith('/ws/')) && request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
      const room = await this.getRoom(), playerId = url.searchParams.get('playerId'), token = url.searchParams.get('token');
      const player = room?.players?.[playerId];
      if (!room || room.expiresAt <= Date.now() || !player || player.token !== token) return new Response('Invalid room session', { status: 403 });
      for (const socket of this.ctx.getWebSockets()) if (socket.deserializeAttachment()?.playerId === playerId) { try { socket.close(4001, 'جلسة جديدة'); } catch {} }
      const pair = new WebSocketPair(), client = pair[0], server = pair[1];
      this.ctx.acceptWebSocket(server);
      server.serializeAttachment({ playerId });
      player.online = true; player.lastSeen = Date.now();
      await this.ctx.storage.put('room', room);
      server.send(JSON.stringify({ type: 'welcome', room: roomView(room), playerId }));
      await this.snapshot(room);
      return new Response(null, { status: 101, webSocket: client });
    }
    return json({ error: 'المسار غير موجود.' }, 404);
  }
  async webSocketMessage(ws, message) {
    if (typeof message !== 'string' || message.length > 2048) return;
    let msg;
    try { msg = JSON.parse(message); } catch { return; }
    const playerId = ws.deserializeAttachment()?.playerId;
    const room = await this.getRoom(), player = room?.players?.[playerId];
    if (!room || !player || !player.online) return;
    const now = Date.now();
    if (msg.type === 'ping') { try { ws.send(JSON.stringify({ type: 'pong', at: now })); } catch {} return; }
    if (msg.type === 'pose') {
      if (room.phase !== 'playing' || now - player.lastPoseAt < 30 || !Number.isSafeInteger(msg.seq) || msg.seq <= player.seq) return;
      const values = [msg.x, msg.y, msg.z, msg.yaw, msg.pitch];
      if (!values.every(Number.isFinite) || Math.abs(msg.x) > 17.2 || Math.abs(msg.z) > 17.2 || msg.y < 0 || msg.y > 4.5 || Math.abs(msg.yaw) > 100 || Math.abs(msg.pitch) > 1.5) return;
      player.x = msg.x; player.y = msg.y; player.z = msg.z; player.yaw = msg.yaw; player.pitch = msg.pitch;
      player.seq = msg.seq; player.lastPoseAt = now; player.lastSeen = now;
      if (player.health <= 0 && player.respawnAt && now >= player.respawnAt) { player.health = 100; player.respawnAt = 0; player.x = (Math.random() - .5) * 8; player.z = (Math.random() - .5) * 8; }
      await this.ctx.storage.put('room', room);
      await this.snapshot(room);
      return;
    }
    if (msg.type === 'shoot') {
      if (room.phase !== 'playing') return;
      const weapon = WEAPONS[msg.weapon];
      if (!weapon || now - player.lastShotAt < weapon.delay) return;
      const o = msg.origin || {}, d = msg.direction || {};
      if (![o.x, o.y, o.z, d.x, d.y, d.z].every(Number.isFinite)) return;
      const length = Math.hypot(d.x, d.y, d.z);
      if (length < .85 || length > 1.15 || Math.hypot(o.x - player.x, o.z - player.z) > 9 || o.y < 0 || o.y > 10) return;
      player.lastShotAt = now;
      const dx = d.x / length, dy = d.y / length, dz = d.z / length;
      let victim = null, best = 55, hitPoint = null;
      for (const target of Object.values(room.players)) {
        if (target.id === playerId || !target.online || target.health <= 0) continue;
        const cx = target.x, cy = target.y + 1.05, cz = target.z;
        const vx = cx - o.x, vy = cy - o.y, vz = cz - o.z;
        const along = vx * dx + vy * dy + vz * dz;
        if (along <= 0 || along >= best) continue;
        const px = o.x + dx * along, py = o.y + dy * along, pz = o.z + dz * along;
        if (Math.hypot(px - cx, py - cy, pz - cz) <= .68) { victim = target; best = along; hitPoint = { x: px, y: py, z: pz }; }
      }
      let killed = false, damage = 0;
      if (victim) {
        damage = weapon.damage; victim.health = Math.max(0, victim.health - damage); player.score += 10;
        if (victim.health === 0) { player.kills++; player.score += 100; victim.respawnAt = now + 1800; killed = true; }
        await this.ctx.storage.put('room', room);
      }
      await this.sendAll({ type: 'shot', from: playerId, to: victim?.id || null, damage, killed, point: hitPoint, origin: { x: o.x, y: o.y, z: o.z }, weapon: msg.weapon, at: now });
      if (victim) await this.snapshot(room);
    }
  }
  async webSocketClose(ws) { await this.disconnect(ws); }
  async webSocketError(ws) { await this.disconnect(ws); }
  async disconnect(ws) {
    const playerId = ws.deserializeAttachment()?.playerId, room = await this.getRoom(), player = room?.players?.[playerId];
    if (!player) return;
    if (this.ctx.getWebSockets().some(s => s !== ws && s.deserializeAttachment()?.playerId === playerId)) return;
    player.online = false; player.lastSeen = Date.now();
    await this.ctx.storage.put('room', room);
    await this.snapshot(room);
  }
  async alarm() {
    const room = await this.getRoom();
    if (!room) return;
    const now = Date.now();
    if (room.phase === 'playing' && room.endsAt <= now) {
      room.phase = 'finished'; room.expiresAt = now + ROOM_TTL_MS;
      const ordered = Object.values(room.players).sort((a, b) => b.kills - a.kills || b.score - a.score);
      room.winnerId = ordered[0]?.id || null;
      await this.ctx.storage.put('room', room);
      await this.ctx.storage.setAlarm(room.expiresAt);
      await this.snapshot(room, 'round_end');
      return;
    }
    if (room.expiresAt <= now) { await this.ctx.storage.delete('room'); return; }
    await this.ctx.storage.setAlarm(room.expiresAt);
  }
}
