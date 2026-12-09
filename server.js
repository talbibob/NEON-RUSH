// Serveur Voie 9 — aucune dépendance (Node 18+).
// - fichiers statiques (dossier public/)
// - API classement : GET /api/leaderboard, POST /api/score
// - WebSocket maison pour le duel (matchmaking, salons privés, relais d'état)

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(HERE, '..', 'public');
const DATA_DIR = path.resolve(HERE, '..', 'data');
const LB_FILE = path.join(DATA_DIR, 'leaderboard.json');
const PORT = Number(process.env.PORT) || 3000;

const MODES = ['normal', 'nocoin'];
const MAX_SCORE = 250000;
const KEEP = 100;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

/* ------------------------------------------------------------------ */
/* Classement                                                          */
/* ------------------------------------------------------------------ */

let board = { normal: [], nocoin: [] };
try {
  const raw = JSON.parse(fs.readFileSync(LB_FILE, 'utf8'));
  for (const m of MODES) if (Array.isArray(raw[m])) board[m] = raw[m];
} catch { /* premier lancement */ }

let saveTimer = null;
function saveBoard() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      const tmp = LB_FILE + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(board));
      fs.renameSync(tmp, LB_FILE);
    } catch (e) { console.error('Sauvegarde du classement impossible :', e.message); }
  }, 400);
}

function cleanName(v) {
  if (typeof v !== 'string') return '';
  return v.replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 16);
}

function submit(mode, name, score) {
  const list = board[mode];
  const key = name.toLowerCase();
  const i = list.findIndex((e) => e.name.toLowerCase() === key);
  let isBest = false;
  if (i === -1) { list.push({ name, score, at: Date.now() }); isBest = true; }
  else if (score > list[i].score) { list[i] = { name, score, at: Date.now() }; isBest = true; }
  list.sort((a, b) => b.score - a.score || a.at - b.at);
  if (list.length > KEEP) list.length = KEEP;
  if (isBest) saveBoard();
  const rank = list.findIndex((e) => e.name.toLowerCase() === key) + 1;
  const best = rank ? list[rank - 1].score : score;
  return { rank, best, isBest };
}

const lastPost = new Map(); // ip -> timestamp
function rateOk(ip) {
  const now = Date.now();
  const last = lastPost.get(ip) || 0;
  if (now - last < 1500) return false;
  lastPost.set(ip, now);
  if (lastPost.size > 5000) for (const [k, t] of lastPost) if (now - t > 60000) lastPost.delete(k);
  return true;
}

function json(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

function readBody(req, limit = 2048) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/* ------------------------------------------------------------------ */
/* HTTP                                                                */
/* ------------------------------------------------------------------ */

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const ip = req.socket.remoteAddress || '';

  if (url.pathname === '/api/leaderboard' && req.method === 'GET') {
    const mode = url.searchParams.get('mode');
    if (!MODES.includes(mode)) return json(res, 400, { error: 'mode inconnu' });
    return json(res, 200, { mode, rows: board[mode].slice(0, 20).map(({ name, score }) => ({ name, score })) });
  }

  if (url.pathname === '/api/score' && req.method === 'POST') {
    try {
      if (!rateOk(ip)) return json(res, 429, { error: 'trop rapide' });
      const body = JSON.parse(await readBody(req));
      const name = cleanName(body.name);
      const score = Math.floor(Number(body.score));
      if (!MODES.includes(body.mode) || !name || !Number.isFinite(score) || score < 1 || score > MAX_SCORE) {
        return json(res, 400, { error: 'score invalide' });
      }
      return json(res, 200, submit(body.mode, name, score));
    } catch {
      return json(res, 400, { error: 'requête invalide' });
    }
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }

  let rel = decodeURIComponent(url.pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep) && file !== PUBLIC_DIR) { res.writeHead(403); return res.end(); }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Introuvable'); }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': 'no-cache',
    });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  });
});

/* ------------------------------------------------------------------ */
/* WebSocket (RFC 6455, texte uniquement)                              */
/* ------------------------------------------------------------------ */

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_FRAME = 4096;

function encodeFrame(opcode, payload) {
  const len = payload.length;
  let head;
  if (len < 126) head = Buffer.from([0x80 | opcode, len]);
  else if (len < 65536) { head = Buffer.alloc(4); head[0] = 0x80 | opcode; head[1] = 126; head.writeUInt16BE(len, 2); }
  else { head = Buffer.alloc(10); head[0] = 0x80 | opcode; head[1] = 127; head.writeBigUInt64BE(BigInt(len), 2); }
  return Buffer.concat([head, payload]);
}

function parseFrame(buf) {
  if (buf.length < 2) return null;
  const fin = !!(buf[0] & 0x80);
  const opcode = buf[0] & 0x0f;
  const masked = !!(buf[1] & 0x80);
  let len = buf[1] & 0x7f;
  let off = 2;
  if (len === 126) { if (buf.length < 4) return null; len = buf.readUInt16BE(2); off = 4; }
  else if (len === 127) { if (buf.length < 10) return null; len = Number(buf.readBigUInt64BE(2)); off = 10; }
  if (len > MAX_FRAME) return { error: true };
  const total = off + (masked ? 4 : 0) + len;
  if (buf.length < total) return null;
  let payload = buf.subarray(off + (masked ? 4 : 0), total);
  if (masked) {
    const mask = buf.subarray(off, off + 4);
    const out = Buffer.alloc(len);
    for (let i = 0; i < len; i++) out[i] = payload[i] ^ mask[i & 3];
    payload = out;
  }
  return { fin, opcode, payload, used: total };
}

const clients = new Set();
const queue = [];            // joueurs en file pour une partie rapide
const rooms = new Map();     // code -> room
let nextId = 1;

function send(c, obj) {
  if (c.dead || c.socket.destroyed) return;
  try { c.socket.write(encodeFrame(0x1, Buffer.from(JSON.stringify(obj)))); } catch { /* socket fermé */ }
}

function num(v, lo, hi) {
  v = Number(v);
  return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : 0;
}

function makeCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  for (;;) {
    let c = '';
    for (let i = 0; i < 4; i++) c += alphabet[crypto.randomInt(alphabet.length)];
    if (!rooms.has(c)) return c;
  }
}

function startRoom(room) {
  room.seed = crypto.randomInt(1, 2 ** 31);
  room.ready = new Set();
  room.started = false;
  room.players.forEach((p, i) => {
    p.room = room;
    send(p, { t: 'match', seed: room.seed, opp: room.players[1 - i].name, code: room.code || null });
  });
}

function leaveRoom(c, notify = true) {
  const room = c.room;
  c.room = null;
  const qi = queue.indexOf(c);
  if (qi !== -1) queue.splice(qi, 1);
  if (!room) return;
  const other = room.players.find((p) => p !== c);
  room.players = room.players.filter((p) => p !== c);
  if (room.code && !other) rooms.delete(room.code);
  if (other) {
    if (notify) send(other, { t: 'oppleft' });
    other.room = null;
    if (room.code) rooms.delete(room.code);
  }
}

function handle(c, m) {
  switch (m.t) {
    case 'hello':
      c.name = cleanName(m.name) || 'Voyageur';
      break;

    case 'queue': {
      leaveRoom(c, false);
      c.name = cleanName(m.name) || c.name;
      const other = queue.find((q) => q !== c && !q.dead);
      if (other) {
        queue.splice(queue.indexOf(other), 1);
        startRoom({ code: null, players: [other, c] });
      } else {
        queue.push(c);
        send(c, { t: 'waiting', code: null });
      }
      break;
    }

    case 'create': {
      leaveRoom(c, false);
      c.name = cleanName(m.name) || c.name;
      const code = makeCode();
      rooms.set(code, { code, players: [c] });
      c.room = rooms.get(code);
      send(c, { t: 'waiting', code });
      break;
    }

    case 'join': {
      leaveRoom(c, false);
      c.name = cleanName(m.name) || c.name;
      const code = String(m.code || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
      const room = rooms.get(code);
      if (!room || room.players.length !== 1) { send(c, { t: 'error', msg: 'Salon introuvable ou déjà complet.' }); break; }
      room.players.push(c);
      startRoom(room);
      break;
    }

    case 'cancel':
      leaveRoom(c, false);
      break;

    case 'ready': {
      const room = c.room;
      if (!room || room.players.length !== 2 || room.started) break;
      room.ready.add(c);
      if (room.ready.size === 2) {
        room.started = true;
        room.players.forEach((p) => send(p, { t: 'go' }));
      }
      break;
    }

    case 'state': {
      const room = c.room;
      if (!room || !room.started) break;
      const other = room.players.find((p) => p !== c);
      if (other) send(other, { t: 'opp', x: num(m.x, -10, 10), y: num(m.y, -5, 10), z: num(m.z, -1e7, 10), s: num(m.s, 0, 5) | 0, sc: num(m.sc, 0, MAX_SCORE) | 0 });
      break;
    }

    case 'dead': {
      const room = c.room;
      if (!room || !room.started) break;
      const other = room.players.find((p) => p !== c);
      if (other) send(other, { t: 'oppdead', sc: num(m.sc, 0, MAX_SCORE) | 0 });
      break;
    }

    case 'leave':
      leaveRoom(c, true);
      break;
  }
}

server.on('upgrade', (req, socket) => {
  const url = new URL(req.url, 'http://localhost');
  const key = req.headers['sec-websocket-key'];
  if (url.pathname !== '/ws' || !key || String(req.headers.upgrade).toLowerCase() !== 'websocket') {
    socket.destroy();
    return;
  }
  if (clients.size > 500) { socket.destroy(); return; }
  const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
  );
  socket.setNoDelay(true);

  const c = { id: nextId++, socket, name: 'Voyageur', room: null, dead: false, alive: true, msgs: 0, windowStart: Date.now() };
  clients.add(c);
  let buf = Buffer.alloc(0);
  let frag = [];

  const close = () => {
    if (c.dead) return;
    c.dead = true;
    clients.delete(c);
    leaveRoom(c, true);
    socket.destroy();
  };

  socket.on('data', (d) => {
    buf = Buffer.concat([buf, d]);
    for (;;) {
      const f = parseFrame(buf);
      if (!f) break;
      if (f.error) return close();
      buf = buf.subarray(f.used);
      if (f.opcode === 0x8) { try { socket.write(encodeFrame(0x8, Buffer.alloc(0))); } catch {} return close(); }
      if (f.opcode === 0x9) { try { socket.write(encodeFrame(0xa, f.payload)); } catch {} continue; }
      if (f.opcode === 0xa) { c.alive = true; continue; }
      if (f.opcode === 0x1 || f.opcode === 0x0) {
        frag.push(f.payload);
        if (!f.fin) continue;
        const text = Buffer.concat(frag).toString('utf8');
        frag = [];
        const now = Date.now();
        if (now - c.windowStart > 1000) { c.windowStart = now; c.msgs = 0; }
        if (++c.msgs > 60) continue; // anti-flood
        try { const m = JSON.parse(text); if (m && typeof m.t === 'string') handle(c, m); } catch { /* message ignoré */ }
      }
    }
  });
  socket.on('close', close);
  socket.on('error', close);
});

setInterval(() => {
  for (const c of clients) {
    if (!c.alive) { c.socket.destroy(); continue; }
    c.alive = false;
    try { c.socket.write(encodeFrame(0x9, Buffer.alloc(0))); } catch {}
  }
}, 20000).unref();

server.listen(PORT, () => {
  console.log(`Voie 9 en ligne sur http://localhost:${PORT}`);
});
