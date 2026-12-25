import http from 'http';
import { WebSocketServer } from 'ws';
import crypto from 'crypto';

const PORT = Number(process.env.PORT) || 3000;
const COLORS = ['#d97706', '#2563eb', '#16a34a', '#dc2626'];
const rooms = new Map();
const clients = new Map();

function createParts() {
  return [
    { id: 'battery', status: 'world', holderId: null, x: -2.35, y: 0.92, z: 1.55 },
    { id: 'radiator', status: 'world', holderId: null, x: 2.55, y: 0.28, z: 3.1 },
    { id: 'carburetor', status: 'world', holderId: null, x: -3.55, y: 0.92, z: 1.55 },
    { id: 'alternator', status: 'world', holderId: null, x: -1.55, y: 0.24, z: 5.55 },
    { id: 'wheel_fl', status: 'world', holderId: null, x: -2.35, y: 0.38, z: 4.5 },
    { id: 'wheel_rr', status: 'world', holderId: null, x: 2.85, y: 0.38, z: 5.2 },
  ];
}
function hashPw(pw) { return crypto.createHash('sha256').update(pw).digest('hex'); }
function send(ws, data) { if (ws.readyState === 1) ws.send(JSON.stringify(data)); }
function roomsSummary() {
  return Array.from(rooms.values()).map((r) => ({
    id: r.id, name: r.name, hostName: r.hostName, playerCount: r.players.size, maxPlayers: r.maxPlayers,
    isPrivate: Boolean(r.passwordHash),
    partsInstalled: Array.from(r.parts.values()).filter((p) => p.status === 'installed').length,
  }));
}
function broadcastRooms() {
  const payload = JSON.stringify({ type: 'rooms:list', rooms: roomsSummary() });
  for (const c of clients.values()) if (c.ws.readyState === 1) c.ws.send(payload);
}
function broadcastRoom(roomId, data, excludeId) {
  const payload = JSON.stringify(data);
  for (const c of clients.values()) if (c.roomId === roomId && c.id !== excludeId && c.ws.readyState === 1) c.ws.send(payload);
}
function leaveRoom(c) {
  if (!c.roomId) return;
  const r = rooms.get(c.roomId);
  const rid = c.roomId;
  c.roomId = null;
  if (!r) return;
  r.players.delete(c.id);
  broadcastRoom(rid, { type: 'player:left', playerId: c.id });
  if (r.players.size === 0) rooms.delete(rid);
  broadcastRooms();
}

const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.url === '/api/rooms') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ rooms: roomsSummary() }));
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('OK - Servidor WebSocket Picape de Verao 3D');
});

const wss = new WebSocketServer({ server, path: '/ws' });
wss.on('connection', (ws) => {
  const id = crypto.randomUUID().slice(0, 8);
  const c = { id, ws, roomId: null, name: 'Jogador', color: COLORS[clients.size % COLORS.length] };
  clients.set(id, c);
  send(ws, { type: 'connected', clientId: id, rooms: roomsSummary() });

  ws.on('message', (raw) => {
    let m; try { m = JSON.parse(raw.toString()); } catch { return; }
    if (m.type === 'rooms:request') send(ws, { type: 'rooms:list', rooms: roomsSummary() });
    if (m.type === 'room:create') {
      leaveRoom(c);
      c.name = String(m.playerName || 'Jogador').slice(0, 20);
      const rid = crypto.randomUUID().slice(0, 8);
      const pw = String(m.password || '').trim();
      const r = {
        id: rid, name: String(m.roomName || 'Garagem Aberta').slice(0, 32), hostName: c.name,
        maxPlayers: Math.max(2, Math.min(4, Math.round(Number(m.maxPlayers) || 4))),
        passwordHash: pw ? hashPw(pw) : null, players: new Map(),
        parts: new Map(createParts().map((p) => [p.id, p])),
        truck: { x: 0.5, y: 0, z: -1.5, yaw: 0, speed: 0, steer: 0, hoodOpen: true, engineOn: false, headlightsOn: false, fuel: 18, driverId: null },
        doorOpen: false, frontWinOpen: false, garageWinOpen: false, garageLightOn: false,
      };
      rooms.set(rid, r);
      const p = { id: c.id, name: c.name, color: c.color, x: 0.5, y: 0, z: 14, yaw: 0, driving: false };
      r.players.set(c.id, p); c.roomId = rid;
      send(ws, { type: 'room:joined', selfId: c.id, room: { ...r, players: Array.from(r.players.values()), parts: Array.from(r.parts.values()) } });
      broadcastRooms();
    }
    if (m.type === 'room:join') {
      const r = rooms.get(m.roomId);
      if (!r || r.players.size >= r.maxPlayers) return send(ws, { type: 'error', message: 'Sala indisponivel' });
      if (r.passwordHash && hashPw(String(m.password || '').trim()) !== r.passwordHash) return send(ws, { type: 'error', message: 'Senha incorreta' });
      leaveRoom(c);
      c.name = String(m.playerName || 'Jogador').slice(0, 20);
      const p = { id: c.id, name: c.name, color: c.color, x: -1.2, y: 0, z: 13.5, yaw: 0, driving: false };
      r.players.set(c.id, p); c.roomId = r.id;
      send(ws, { type: 'room:joined', selfId: c.id, room: { ...r, players: Array.from(r.players.values()), parts: Array.from(r.parts.values()) } });
      broadcastRoom(r.id, { type: 'player:joined', player: p }, c.id);
      broadcastRooms();
    }
    if (m.type === 'room:leave') { leaveRoom(c); send(ws, { type: 'room:left' }); }
    if (!c.roomId) return;
    const r = rooms.get(c.roomId); if (!r) return;
    if (m.type === 'player:move') {
      const p = r.players.get(c.id);
      if (p) { p.x = m.x; p.y = m.y; p.z = m.z; p.yaw = m.yaw; broadcastRoom(r.id, { type: 'player:moved', player: p }, c.id); }
    }
    if (m.type === 'part:pickup' || m.type === 'part:install' || m.type === 'part:drop') {
      const pt = r.parts.get(m.partId); if (!pt) return;
      pt.status = m.type === 'part:pickup' ? 'carried' : m.type === 'part:install' ? 'installed' : 'world';
      if (m.type === 'part:drop') { pt.x = m.x; pt.y = m.y; pt.z = m.z; }
      broadcastRoom(r.id, { type: 'part:updated', part: pt }); broadcastRooms();
    }
    if (m.type === 'truck:enter') { r.truck.driverId = c.id; const p = r.players.get(c.id); if (p) { p.driving = true; broadcastRoom(r.id, { type: 'player:moved', player: p }); } }
    if (m.type === 'truck:exit') { r.truck.driverId = null; r.truck.speed = 0; const p = r.players.get(c.id); if (p) { p.driving = false; broadcastRoom(r.id, { type: 'player:moved', player: p }); } }
    if (m.type === 'truck:update' && r.truck.driverId === c.id) { Object.assign(r.truck, { x: m.x, z: m.z, yaw: m.yaw, speed: m.speed, steer: m.steer, engineOn: m.engineOn, fuel: m.fuel }); broadcastRoom(r.id, { type: 'truck:updated', truck: r.truck }, c.id); }
    if (m.type === 'truck:toggleHood') { r.truck.hoodOpen = Boolean(m.open); broadcastRoom(r.id, { type: 'truck:updated', truck: r.truck }); }
    if (m.type === 'truck:toggleEngine') { r.truck.engineOn = Boolean(m.engineOn); broadcastRoom(r.id, { type: 'truck:updated', truck: r.truck }); }
    if (m.type === 'truck:toggleHeadlights') { r.truck.headlightsOn = Boolean(m.headlightsOn); broadcastRoom(r.id, { type: 'truck:updated', truck: r.truck }); }
    if (m.type === 'house:toggle') { broadcastRoom(r.id, { type: 'house:updated', kind: m.kind, open: Boolean(m.open) }); }
  });

  ws.on('close', () => { leaveRoom(c); clients.delete(id); });
});

server.listen(PORT, '0.0.0.0', () => console.log('Servidor online rodando na porta', PORT));
