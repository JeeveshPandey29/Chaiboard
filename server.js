const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const QRCode = require('qrcode');
const { Pool } = require('pg');

// Lightweight .env loader (no extra dependency)
(function loadDotEnv() {
  const envPath = path.join(__dirname, '.env');
  if (!fs.existsSync(envPath)) return;
  try {
    const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
    for (const raw of lines) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq === -1) continue;
      const key = line.slice(0, eq).trim();
      const val = line.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
      if (key && process.env[key] === undefined) {
        process.env[key] = val;
      }
    }
  } catch (_) {}
})();

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const ROOMS_DIR = path.join(DATA_DIR, 'rooms');
const USERS_DIR = path.join(DATA_DIR, 'users');
const SECRET_FILE = path.join(DATA_DIR, '.secret');
const ADMIN_PASS_FILE = path.join(DATA_DIR, '.admin-password');
const PUBLIC_URL = (process.env.PUBLIC_URL || '').trim().replace(/\/+$/, '');
const DATABASE_URL = (process.env.DATABASE_URL || '').trim();

let pgPool = null;
let storageMode = 'local-json'; // 'postgres' | 'local-json'
let storageNote = '';
const pendingDbWrites = new Set();

const BOARD_W = 1600;
const BOARD_H = 900;
const MAX_STROKES = 1200;
const MAX_POINTS_PER_STROKE = 2000;
const MAX_STICKIES = 120;
const MAX_STICKERS = 150;
const MAX_TODOS = 400;
const MAX_PLACES = 300;
const MAX_NOTES_LENGTH = 40000;

fs.mkdirSync(ROOMS_DIR, { recursive: true });
fs.mkdirSync(USERS_DIR, { recursive: true });

// Load or create persistent HMAC secret for signed room-unlock tokens
function loadSecret() {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16) {
    return process.env.SESSION_SECRET;
  }
  try {
    if (fs.existsSync(SECRET_FILE)) {
      const existing = fs.readFileSync(SECRET_FILE, 'utf8').trim();
      if (existing.length >= 32) return existing;
    }
  } catch (_) {}
  const generated = crypto.randomBytes(32).toString('hex');
  try {
    fs.writeFileSync(SECRET_FILE, generated, { mode: 0o600 });
  } catch (_) {}
  return generated;
}

const SESSION_SECRET = loadSecret();

function loadAdminPassword() {
  if (process.env.ADMIN_PASSWORD && process.env.ADMIN_PASSWORD.trim().length > 0) {
    return { password: process.env.ADMIN_PASSWORD.trim(), generated: false };
  }
  try {
    if (fs.existsSync(ADMIN_PASS_FILE)) {
      const existing = fs.readFileSync(ADMIN_PASS_FILE, 'utf8').trim();
      if (existing.length >= 6) return { password: existing, generated: false };
    }
  } catch (_) {}
  const generated = 'nook-' + crypto.randomBytes(6).toString('hex');
  try {
    fs.writeFileSync(ADMIN_PASS_FILE, generated, { mode: 0o600 });
  } catch (_) {}
  return { password: generated, generated: true };
}

const ADMIN_CRED = loadAdminPassword();

function safeCompareStrings(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function signAdminToken() {
  const payload = {
    role: 'admin',
    exp: Date.now() + 1000 * 60 * 60 * 24 * 7, // 7 days
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update('admin:' + encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyAdminToken(token) {
  if (typeof token !== 'string' || !token.includes('.')) return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [encoded, sig] = parts;
  try {
    const expected = crypto
      .createHmac('sha256', SESSION_SECRET)
      .update('admin:' + encoded)
      .digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    return payload.role === 'admin' && typeof payload.exp === 'number' && payload.exp > Date.now();
  } catch (_) {
    return false;
  }
}

function requireAdmin(req, res, next) {
  const token = req.get('x-admin-token') || req.query.adminToken || '';
  if (!verifyAdminToken(token)) {
    return res.status(401).json({ error: 'Admin sign-in required.' });
  }
  next();
}

function getLanUrls() {
  const urls = [];
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        urls.push(`http://${net.address}:${PORT}`);
      }
    }
  }
  return urls;
}

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '1mb' }));

// Security headers
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

const server = http.createServer(app);
const io = new Server(server, {
  maxHttpBufferSize: 1e6,
  cors: {
    origin: true,
    methods: ['GET', 'POST'],
  },
});

// ---------------------------------------------------------------------------
// Helpers & Validation
// ---------------------------------------------------------------------------
const ADJECTIVES = [
  'sunny', 'cozy', 'honey', 'peach', 'berry', 'minty', 'cloud', 'fuzzy',
  'dreamy', 'golden', 'rosy', 'breezy', 'sparkly', 'velvet', 'mellow', 'warm',
  'happy', 'starry', 'matcha', 'butter', 'maple', 'lilac', 'coral', 'daisy',
];
const NOUNS = [
  'mango', 'nook', 'cabin', 'tea', 'waffle', 'picnic', 'cottage', 'latte',
  'mochi', 'cookie', 'meadow', 'sunset', 'pebble', 'canvas', 'journal', 'bloom',
  'cloud', 'garden', 'polaroid', 'spark', 'muffin', 'breeze', 'biscuit', 'kite',
];
const VALID_THEMES = new Set(['cream', 'peach', 'sage', 'lavender', 'sky']);
const VALID_PRIORITIES = new Set(['chill', 'soon', 'must']);
const VALID_CATEGORIES = new Set(['general', 'packing', 'food', 'plans', 'errands']);
const VALID_PLACE_CATEGORIES = new Set(['cafe', 'travel', 'food', 'activity', 'movie', 'shopping']);
const VALID_PLACE_STATUSES = new Set(['dreaming', 'planned', 'visited']);
const VALID_STICKY_COLORS = new Set(['butter', 'blush', 'mint', 'sky', 'lavender', 'peach']);
const VALID_TOOLS = new Set(['pen', 'highlighter', 'eraser']);

function randId(len = 10) {
  return crypto.randomBytes(len).toString('base64url').slice(0, len);
}

function generateRoomSlug() {
  const a = ADJECTIVES[crypto.randomInt(ADJECTIVES.length)];
  const n = NOUNS[crypto.randomInt(NOUNS.length)];
  const num = crypto.randomInt(10, 99);
  return `${a}-${n}-${num}`;
}

function sanitizeRoomId(raw) {
  if (typeof raw !== 'string') return null;
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
  if (cleaned.length < 3) return null;
  return cleaned;
}

function cleanText(val, maxLen = 200) {
  if (typeof val !== 'string') return '';
  return val.replace(/\r\n/g, '\n').trim().slice(0, maxLen);
}

function cleanInline(val, maxLen = 120) {
  if (typeof val !== 'string') return '';
  return val.replace(/[\r\n\t]+/g, ' ').trim().slice(0, maxLen);
}

function safeUrl(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim().slice(0, 500);
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.href;
    }
  } catch (_) {}
  return '';
}

function cleanColor(val, fallback = '#3d312a') {
  if (typeof val !== 'string') return fallback;
  const trimmed = val.trim();
  if (/^#[0-9a-fA-F]{3,8}$/.test(trimmed)) return trimmed;
  return fallback;
}

function clamp(num, min, max, fallback) {
  const n = Number(num);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function sanitizeAuthor(raw) {
  if (!raw || typeof raw !== 'object') {
    return { clientId: 'anon', name: 'Friend', emoji: '🧸', color: '#e8956f' };
  }
  return {
    clientId: cleanInline(raw.clientId || 'anon', 40) || 'anon',
    name: cleanInline(raw.name || 'Friend', 28) || 'Friend',
    emoji: cleanInline(raw.emoji || '🧸', 8) || '🧸',
    color: cleanColor(raw.color, '#e8956f'),
  };
}

// ---------------------------------------------------------------------------
// PIN Hashing & Signed Room Tokens
// ---------------------------------------------------------------------------
function hashPin(pin) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(pin), salt, 64).toString('hex');
  return { salt, hash };
}

function verifyPin(pin, room) {
  if (!room.pinHash || !room.pinSalt) return true;
  if (typeof pin !== 'string' || !pin.length) return false;
  try {
    const candidate = crypto.scryptSync(pin, room.pinSalt, 64);
    const stored = Buffer.from(room.pinHash, 'hex');
    if (candidate.length !== stored.length) return false;
    return crypto.timingSafeEqual(candidate, stored);
  } catch (_) {
    return false;
  }
}

function isRoomLocked(room) {
  return Boolean(room && room.pinHash && room.pinSalt);
}

function signRoomToken(room) {
  const payload = {
    r: room.id,
    v: room.pinVersion || 0,
    exp: Date.now() + 1000 * 60 * 60 * 24 * 30, // 30 days
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyRoomToken(token, room) {
  if (!isRoomLocked(room)) return true;
  if (typeof token !== 'string' || !token.includes('.')) return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [encoded, sig] = parts;
  try {
    const expected = crypto
      .createHmac('sha256', SESSION_SECRET)
      .update(encoded)
      .digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (payload.r !== room.id) return false;
    if ((payload.v || 0) !== (room.pinVersion || 0)) return false;
    if (typeof payload.exp !== 'number' || payload.exp < Date.now()) return false;
    return true;
  } catch (_) {
    return false;
  }
}

// Simple rate limiter for PIN unlock attempts
const pinAttempts = new Map();
function checkPinRateLimit(key) {
  const now = Date.now();
  const entry = pinAttempts.get(key) || { count: 0, resetAt: now + 60_000 };
  if (now > entry.resetAt) {
    entry.count = 0;
    entry.resetAt = now + 60_000;
  }
  entry.count += 1;
  pinAttempts.set(key, entry);
  return entry.count <= 12;
}
function clearPinRateLimit(key) {
  pinAttempts.delete(key);
}
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of pinAttempts) {
    if (now > v.resetAt) pinAttempts.delete(k);
  }
}, 5 * 60_000).unref();

// ---------------------------------------------------------------------------
// Room Storage (Atomic JSON files + in-memory cache + debounced flush)
// ---------------------------------------------------------------------------
const roomCache = new Map();
const dirtyTimers = new Map();
const redoStacks = new Map();
const presenceMap = new Map(); // roomId -> Map(socketId -> member)

function roomFilePath(roomId) {
  return path.join(ROOMS_DIR, `${roomId}.json`);
}

function createEmptyRoom({ id, title, emoji, theme, pin }) {
  const now = Date.now();
  const room = {
    id,
    title: cleanInline(title || 'Our Cozy Room', 60) || 'Our Cozy Room',
    emoji: cleanInline(emoji || '🏡', 8) || '🏡',
    theme: VALID_THEMES.has(theme) ? theme : 'cream',
    pinHash: null,
    pinSalt: null,
    pinVersion: 0,
    createdAt: now,
    updatedAt: now,
    countdown: null,
    todos: [
      {
        id: randId(8),
        text: 'Share this room link with your bestie 💌',
        done: false,
        category: 'plans',
        priority: 'must',
        assignee: '',
        dueNote: '',
        createdBy: { name: 'ChaiBoard', emoji: '✨', color: '#e8956f' },
        doneBy: null,
        createdAt: now,
        doneAt: null,
      },
      {
        id: randId(8),
        text: 'Add places you wanna visit in the Places tab ☕',
        done: false,
        category: 'general',
        priority: 'chill',
        assignee: '',
        dueNote: '',
        createdBy: { name: 'ChaiBoard', emoji: '✨', color: '#e8956f' },
        doneBy: null,
        createdAt: now + 1,
        doneAt: null,
      },
    ],
    places: [
      {
        id: randId(8),
        name: 'Cozy Corner Café',
        location: 'Somewhere with iced coffee & good playlists',
        category: 'cafe',
        status: 'dreaming',
        note: 'Replace this with a real spot on your bucket list!',
        url: '',
        votes: [],
        addedBy: { name: 'ChaiBoard', emoji: '✨', color: '#e8956f' },
        createdAt: now,
      },
    ],
    notes: {
      text: 'Welcome to your shared scrapbook room!\n\n- Use To-Do for errands, packing, or hangout tasks\n- Pin cafés, trips & movies in Places to Visit\n- Doodle & drop sticky notes on the live Whiteboard together\n- Set a Countdown banner for your next big plan',
      updatedBy: { name: 'ChaiBoard', emoji: '✨' },
      updatedAt: now,
    },
    board: {
      strokes: [],
      stickies: [
        {
          id: randId(8),
          x: 110,
          y: 120,
          text: 'Hey bestie!\nDoodle here or pin our next hangout plan ✨',
          color: 'butter',
          rotation: -2.2,
          width: 240,
          author: { name: 'ChaiBoard', emoji: '✨', color: '#e8956f' },
          updatedAt: now,
        },
        {
          id: randId(8),
          x: 1220,
          y: 150,
          text: 'Things to pack:\n- sunglasses\n- chargers\n- snacks!',
          color: 'blush',
          rotation: 2.5,
          width: 230,
          author: { name: 'ChaiBoard', emoji: '✨', color: '#e8956f' },
          updatedAt: now,
        },
      ],
      stickers: [
        {
          id: randId(8),
          x: 820,
          y: 440,
          emoji: '💖',
          scale: 1.2,
          rotation: -6,
          author: { name: 'ChaiBoard', emoji: '✨' },
        },
      ],
    },
  };

  if (typeof pin === 'string' && pin.trim().length > 0) {
    const cleanPin = pin.trim().slice(0, 12);
    const { salt, hash } = hashPin(cleanPin);
    room.pinSalt = salt;
    room.pinHash = hash;
    room.pinVersion = 1;
  }
  return room;
}

function normalizeRoom(parsed) {
  if (!parsed || typeof parsed !== 'object') return null;
  parsed.todos = Array.isArray(parsed.todos) ? parsed.todos : [];
  parsed.places = Array.isArray(parsed.places) ? parsed.places : [];
  parsed.notes = parsed.notes && typeof parsed.notes === 'object'
    ? parsed.notes
    : { text: '', updatedBy: null, updatedAt: Date.now() };
  parsed.board = parsed.board && typeof parsed.board === 'object'
    ? {
        strokes: Array.isArray(parsed.board.strokes) ? parsed.board.strokes : [],
        stickies: Array.isArray(parsed.board.stickies) ? parsed.board.stickies : [],
        stickers: Array.isArray(parsed.board.stickers) ? parsed.board.stickers : [],
      }
    : { strokes: [], stickies: [], stickers: [] };
  parsed.theme = VALID_THEMES.has(parsed.theme) ? parsed.theme : 'cream';
  parsed.pinVersion = Number(parsed.pinVersion) || 0;
  return parsed;
}

function getRoom(roomId) {
  const id = sanitizeRoomId(roomId);
  if (!id) return null;
  if (roomCache.has(id)) return roomCache.get(id);
  if (pgPool) return null; // All rooms are preloaded into roomCache from Postgres
  const fp = roomFilePath(id);
  if (!fs.existsSync(fp)) return null;
  try {
    const parsed = normalizeRoom(JSON.parse(fs.readFileSync(fp, 'utf8')));
    if (parsed) roomCache.set(id, parsed);
    return parsed;
  } catch (err) {
    console.error('Failed to read room', id, err);
    return null;
  }
}

function writeRoomNow(room) {
  if (pgPool) {
    const payload = JSON.stringify(room);
    const updatedAt = Number(room.updatedAt) || Date.now();
    const createdAt = Number(room.createdAt) || updatedAt;
    const p = pgPool
      .query(
        `INSERT INTO rooms (id, data, updated_at, created_at)
         VALUES ($1, $2::jsonb, $3, $4)
         ON CONFLICT (id) DO UPDATE
           SET data = EXCLUDED.data,
               updated_at = EXCLUDED.updated_at`,
        [room.id, payload, updatedAt, createdAt]
      )
      .catch((err) => {
        console.error('Postgres save failed for room', room.id, err.message);
      })
      .finally(() => {
        pendingDbWrites.delete(p);
      });
    pendingDbWrites.add(p);
    return p;
  }
  const fp = roomFilePath(room.id);
  const tmp = `${fp}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(room), 'utf8');
  fs.renameSync(tmp, fp);
  return null;
}

function scheduleSave(room, immediate = false) {
  room.updatedAt = Date.now();
  roomCache.set(room.id, room);
  const prev = dirtyTimers.get(room.id);
  if (prev) clearTimeout(prev);

  if (immediate) {
    dirtyTimers.delete(room.id);
    try {
      writeRoomNow(room);
    } catch (err) {
      console.error('Failed to save room', room.id, err);
    }
    return;
  }

  const timer = setTimeout(() => {
    dirtyTimers.delete(room.id);
    try {
      writeRoomNow(room);
    } catch (err) {
      console.error('Failed to save room', room.id, err);
    }
  }, 220);
  dirtyTimers.set(room.id, timer);
}

async function flushAllRooms() {
  for (const [roomId, timer] of dirtyTimers) {
    clearTimeout(timer);
    dirtyTimers.delete(roomId);
    const room = roomCache.get(roomId);
    if (room) {
      try {
        await writeRoomNow(room);
      } catch (err) {
        console.error('Flush failed for', roomId, err);
      }
    }
  }
  if (pendingDbWrites.size > 0) {
    await Promise.allSettled(Array.from(pendingDbWrites));
  }
}

process.on('SIGINT', async () => { await flushAllRooms(); process.exit(0); });
process.on('SIGTERM', async () => { await flushAllRooms(); process.exit(0); });

async function initDatabase() {
  if (!DATABASE_URL) {
    storageMode = 'local-json';
    storageNote = 'Using local JSON files (ephemeral on Render free tier unless DATABASE_URL or a persistent disk is set).';
    return;
  }
  try {
    const isLocalDb = /@(localhost|127\.0\.0\.1|\[::1\])(:|\/)/i.test(DATABASE_URL);
    const pool = new Pool({
      connectionString: DATABASE_URL,
      ssl: isLocalDb ? false : { rejectUnauthorized: false },
      max: 8,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 12000,
    });
    await pool.query(`
      CREATE TABLE IF NOT EXISTS rooms (
        id TEXT PRIMARY KEY,
        data JSONB NOT NULL,
        updated_at BIGINT NOT NULL,
        created_at BIGINT NOT NULL
      );
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        username TEXT PRIMARY KEY,
        data JSONB NOT NULL,
        created_at BIGINT NOT NULL
      );
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS app_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);
    // Lock tables down from Supabase's public Data API (backend connects as postgres)
    for (const tbl of ['rooms', 'users', 'app_meta']) {
      await pool.query(`ALTER TABLE ${tbl} ENABLE ROW LEVEL SECURITY;`).catch(() => {});
    }
    // Load all existing rooms into cache for instant access
    const res = await pool.query('SELECT id, data FROM rooms');
    for (const row of res.rows) {
      const normalized = normalizeRoom(row.data);
      if (normalized && normalized.id) {
        roomCache.set(normalized.id, normalized);
      }
    }
    // Load all existing users into cache
    const uRes = await pool.query('SELECT username, data FROM users');
    for (const row of uRes.rows) {
      const u = normalizeUser(row.data);
      if (u && u.username) {
        userCache.set(u.username, u);
      }
    }
    pgPool = pool;
    storageMode = 'postgres';
    storageNote = `PostgreSQL connected (${res.rows.length} room(s), ${uRes.rows.length} user(s) loaded).`;
  } catch (err) {
    storageMode = 'local-json';
    storageNote = `PostgreSQL connection failed (${err.message}). Falling back to local JSON.`;
    console.error('⚠️ Failed to connect to DATABASE_URL:', err.message);
  }
}

function publicMeta(room) {
  return {
    exists: true,
    id: room.id,
    title: room.title,
    emoji: room.emoji,
    theme: room.theme,
    locked: isRoomLocked(room),
    pinVersion: room.pinVersion || 0,
    updatedAt: room.updatedAt,
  };
}

function fullRoomPayload(room) {
  return {
    id: room.id,
    title: room.title,
    emoji: room.emoji,
    theme: room.theme,
    locked: isRoomLocked(room),
    pinVersion: room.pinVersion || 0,
    createdAt: room.createdAt,
    updatedAt: room.updatedAt,
    countdown: room.countdown || null,
    todos: room.todos,
    places: room.places,
    notes: room.notes,
    board: room.board,
    boardSize: { width: BOARD_W, height: BOARD_H },
    canUndo: room.board.strokes.length > 0,
    canRedo: (redoStacks.get(room.id) || []).length > 0,
  };
}

function getRoomPresenceList(roomId) {
  const m = presenceMap.get(roomId);
  if (!m) return [];
  return Array.from(m.entries()).map(([socketId, info]) => ({
    socketId,
    clientId: info.clientId,
    name: info.name,
    emoji: info.emoji,
    color: info.color,
    tab: info.tab || 'todos',
  }));
}

function broadcastPresence(roomId) {
  io.to(roomId).emit('room:presence', getRoomPresenceList(roomId));
}

function listAllRoomIds() {
  if (pgPool) {
    return Array.from(roomCache.keys());
  }
  try {
    return fs.readdirSync(ROOMS_DIR)
      .filter((f) => f.endsWith('.json') && !f.endsWith('.tmp'))
      .map((f) => sanitizeRoomId(f.slice(0, -5)))
      .filter(Boolean);
  } catch (_) {
    return [];
  }
}

function getRoomSummary(room) {
  const online = getRoomPresenceList(room.id);
  let sizeBytes = 0;
  if (pgPool) {
    try {
      sizeBytes = Buffer.byteLength(JSON.stringify(room), 'utf8');
    } catch (_) {}
  } else {
    try {
      sizeBytes = fs.statSync(roomFilePath(room.id)).size;
    } catch (_) {}
  }
  return {
    id: room.id,
    title: room.title,
    emoji: room.emoji,
    theme: room.theme,
    locked: isRoomLocked(room),
    createdAt: room.createdAt,
    updatedAt: room.updatedAt,
    todosTotal: room.todos.length,
    todosDone: room.todos.filter((t) => t.done).length,
    placesCount: room.places.length,
    strokesCount: room.board.strokes.length,
    stickiesCount: room.board.stickies.length,
    stickersCount: room.board.stickers.length,
    hasCountdown: Boolean(room.countdown && room.countdown.targetIso),
    onlineCount: online.length,
    onlineMembers: online.map((m) => ({ name: m.name, emoji: m.emoji })),
    sizeBytes,
  };
}

function deleteRoomById(roomId) {
  const id = sanitizeRoomId(roomId);
  if (!id) return false;
  const fp = roomFilePath(id);
  const exists = roomCache.has(id) || (!pgPool && fs.existsSync(fp));
  if (!exists) return false;

  const timer = dirtyTimers.get(id);
  if (timer) {
    clearTimeout(timer);
    dirtyTimers.delete(id);
  }
  roomCache.delete(id);
  redoStacks.delete(id);
  presenceMap.delete(id);

  if (pgPool) {
    pgPool.query('DELETE FROM rooms WHERE id = $1', [id]).catch((err) => {
      console.error('Postgres delete failed for room', id, err.message);
    });
  } else {
    try {
      if (fs.existsSync(fp)) fs.unlinkSync(fp);
    } catch (err) {
      console.error('Failed to delete room file', id, err);
      return false;
    }
  }

  io.to(id).emit('room:deleted', { id });
  const roomSockets = io.sockets.adapter.rooms.get(id);
  if (roomSockets) {
    for (const sid of Array.from(roomSockets)) {
      const s = io.sockets.sockets.get(sid);
      if (s) s.leave(id);
    }
  }
  return true;
}

function cloneRoom(sourceRoom, newTitle, newSlug) {
  let id = newSlug ? sanitizeRoomId(newSlug) : null;
  if (id && getRoom(id)) return { error: 'That room code is already taken!' };
  if (!id) {
    for (let i = 0; i < 12; i++) {
      const candidate = generateRoomSlug();
      if (!getRoom(candidate)) {
        id = candidate;
        break;
      }
    }
    if (!id) id = `room-${randId(8).toLowerCase()}`;
  }
  const now = Date.now();
  const cloned = JSON.parse(JSON.stringify({
    id,
    title: cleanInline(newTitle || `${sourceRoom.title} (Copy)`, 60) || 'Cloned Room',
    emoji: sourceRoom.emoji || '🏡',
    theme: VALID_THEMES.has(sourceRoom.theme) ? sourceRoom.theme : 'cream',
    pinHash: null,
    pinSalt: null,
    pinVersion: 0,
    createdAt: now,
    updatedAt: now,
    countdown: null,
    todos: sourceRoom.todos.map((t) => ({ ...t, id: randId(8), createdAt: now })),
    places: sourceRoom.places.map((p) => ({ ...p, id: randId(8), createdAt: now })),
    notes: {
      text: sourceRoom.notes?.text || '',
      updatedBy: { name: 'Cloned', emoji: '📋' },
      updatedAt: now,
    },
    board: {
      strokes: sourceRoom.board?.strokes || [],
      stickies: (sourceRoom.board?.stickies || []).map((s) => ({ ...s, id: randId(8), updatedAt: now })),
      stickers: (sourceRoom.board?.stickers || []).map((st) => ({ ...st, id: randId(8) })),
    },
  }));
  scheduleSave(cloned, true);
  return { room: cloned };
}

// ---------------------------------------------------------------------------
// User Accounts (Optional Name + Password login -> "My Rooms" synced everywhere)
// ---------------------------------------------------------------------------
const userCache = new Map();

function sanitizeUsername(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '')
    .slice(0, 24);
}

function userFilePath(username) {
  return path.join(USERS_DIR, `${username}.json`);
}

function normalizeUser(u) {
  if (!u || typeof u !== 'object' || !u.username) return null;
  return {
    username: sanitizeUsername(u.username),
    displayName: cleanInline(u.displayName || u.username, 28) || u.username,
    emoji: cleanInline(u.emoji || '🧸', 8) || '🧸',
    color: cleanColor(u.color, '#e07a5f'),
    passwordHash: u.passwordHash || '',
    passwordSalt: u.passwordSalt || '',
    createdAt: Number(u.createdAt) || Date.now(),
    rooms: Array.isArray(u.rooms) ? u.rooms : [],
  };
}

function getUser(username) {
  const key = sanitizeUsername(username);
  if (!key) return null;
  if (userCache.has(key)) return userCache.get(key);
  if (pgPool) return null;
  const fp = userFilePath(key);
  if (!fs.existsSync(fp)) return null;
  try {
    const parsed = normalizeUser(JSON.parse(fs.readFileSync(fp, 'utf8')));
    if (parsed) userCache.set(key, parsed);
    return parsed;
  } catch (_) {
    return null;
  }
}

function saveUserNow(user) {
  userCache.set(user.username, user);
  if (pgPool) {
    const p = pgPool
      .query(
        `INSERT INTO users (username, data, created_at)
         VALUES ($1, $2::jsonb, $3)
         ON CONFLICT (username) DO UPDATE SET data = EXCLUDED.data`,
        [user.username, JSON.stringify(user), Number(user.createdAt) || Date.now()]
      )
      .catch((err) => console.error('Postgres user save failed', user.username, err.message))
      .finally(() => pendingDbWrites.delete(p));
    pendingDbWrites.add(p);
    return p;
  }
  const fp = userFilePath(user.username);
  const tmp = `${fp}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(user), 'utf8');
  fs.renameSync(tmp, fp);
  return null;
}

function listAllUsernames() {
  if (pgPool) return Array.from(userCache.keys());
  try {
    return fs.readdirSync(USERS_DIR)
      .filter((f) => f.endsWith('.json') && !f.endsWith('.tmp'))
      .map((f) => sanitizeUsername(f.slice(0, -5)))
      .filter(Boolean);
  } catch (_) {
    return [];
  }
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return { salt, hash };
}

function verifyPassword(password, user) {
  if (!user?.passwordHash || !user?.passwordSalt) return false;
  try {
    const cand = crypto.scryptSync(String(password), user.passwordSalt, 64);
    const stored = Buffer.from(user.passwordHash, 'hex');
    if (cand.length !== stored.length) return false;
    return crypto.timingSafeEqual(cand, stored);
  } catch (_) {
    return false;
  }
}

function signUserToken(user) {
  const payload = {
    u: user.username,
    role: 'user',
    exp: Date.now() + 1000 * 60 * 60 * 24 * 30, // 30 days
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update('user:' + encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyUserToken(token) {
  if (typeof token !== 'string' || !token.includes('.')) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  try {
    const expected = crypto
      .createHmac('sha256', SESSION_SECRET)
      .update('user:' + encoded)
      .digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (payload.role !== 'user' || typeof payload.exp !== 'number' || payload.exp < Date.now()) return null;
    return getUser(payload.u);
  } catch (_) {
    return null;
  }
}

function getRequestUser(req) {
  const token = req.get('x-user-token') || '';
  return verifyUserToken(token);
}

function publicUser(user) {
  return {
    username: user.username,
    displayName: user.displayName,
    emoji: user.emoji,
    color: user.color,
    createdAt: user.createdAt,
  };
}

function linkRoomToUser(user, roomId, role = 'member') {
  if (!user || !roomId) return;
  const id = sanitizeRoomId(roomId);
  if (!id) return;
  const existing = user.rooms.find((r) => r.id === id);
  const nextRole = existing?.role === 'owner' || role === 'owner' ? 'owner' : 'member';
  const filtered = user.rooms.filter((r) => r.id !== id);
  filtered.unshift({ id, role: nextRole, lastVisitedAt: Date.now() });
  user.rooms = filtered.slice(0, 60);
  saveUserNow(user);
}

function getUserRoomsDetailed(user) {
  if (!user) return [];
  const results = [];
  for (const entry of user.rooms) {
    const room = getRoom(entry.id);
    if (!room) continue;
    const summary = getRoomSummary(room);
    results.push({
      id: summary.id,
      title: summary.title,
      emoji: summary.emoji,
      theme: summary.theme,
      locked: summary.locked,
      role: entry.role || (room.ownerUsername === user.username ? 'owner' : 'member'),
      todosTotal: summary.todosTotal,
      todosDone: summary.todosDone,
      placesCount: summary.placesCount,
      onlineCount: summary.onlineCount,
      updatedAt: summary.updatedAt,
      lastVisitedAt: entry.lastVisitedAt || summary.updatedAt,
    });
  }
  return results;
}

// ---------------------------------------------------------------------------
// REST API
// ---------------------------------------------------------------------------
app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    storage: storageMode,
    roomsLoaded: roomCache.size,
    usersCount: listAllUsernames().length,
    uptime: Math.round(process.uptime()),
  });
});

// ---- User Auth Routes ----
app.post('/api/auth/signup', (req, res) => {
  const rateKey = `signup:${req.ip}`;
  if (!checkPinRateLimit(rateKey)) {
    return res.status(429).json({ error: 'Too many attempts — wait a minute and try again!' });
  }
  const rawName = cleanInline(req.body?.name || req.body?.username || '', 28);
  const username = sanitizeUsername(rawName);
  const password = typeof req.body?.password === 'string' ? req.body.password : '';

  if (username.length < 3) {
    return res.status(400).json({ error: 'Username must be at least 3 letters or numbers.' });
  }
  if (password.length < 4 || password.length > 64) {
    return res.status(400).json({ error: 'Password must be between 4 and 64 characters.' });
  }
  if (getUser(username)) {
    return res.status(409).json({ error: `Username "${username}" is already taken! Try logging in or pick another name.` });
  }

  const { salt, hash } = hashPassword(password);
  const user = {
    username,
    displayName: rawName || username,
    emoji: cleanInline(req.body?.emoji || '🧸', 8) || '🧸',
    color: cleanColor(req.body?.color, '#e07a5f'),
    passwordHash: hash,
    passwordSalt: salt,
    createdAt: Date.now(),
    rooms: [],
  };
  saveUserNow(user);
  clearPinRateLimit(rateKey);
  res.status(201).json({
    ok: true,
    token: signUserToken(user),
    user: publicUser(user),
    rooms: [],
  });
});

app.post('/api/auth/login', (req, res) => {
  const rateKey = `login:${req.ip}`;
  if (!checkPinRateLimit(rateKey)) {
    return res.status(429).json({ error: 'Too many login attempts — wait a minute and try again!' });
  }
  const rawName = cleanInline(req.body?.name || req.body?.username || '', 28);
  const username = sanitizeUsername(rawName);
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const user = getUser(username);
  if (!user || !verifyPassword(password, user)) {
    return res.status(401).json({ error: 'Wrong username or password.' });
  }
  clearPinRateLimit(rateKey);
  res.json({
    ok: true,
    token: signUserToken(user),
    user: publicUser(user),
    rooms: getUserRoomsDetailed(user),
  });
});

app.get('/api/auth/me', (req, res) => {
  const user = getRequestUser(req);
  if (!user) return res.status(401).json({ error: 'Not signed in.' });
  res.json({ ok: true, user: publicUser(user), rooms: getUserRoomsDetailed(user) });
});

app.patch('/api/auth/profile', (req, res) => {
  const user = getRequestUser(req);
  if (!user) return res.status(401).json({ error: 'Not signed in.' });
  if (typeof req.body?.displayName === 'string') {
    const n = cleanInline(req.body.displayName, 28);
    if (n) user.displayName = n;
  }
  if (typeof req.body?.emoji === 'string') {
    const e = cleanInline(req.body.emoji, 8);
    if (e) user.emoji = e;
  }
  if (typeof req.body?.color === 'string') {
    user.color = cleanColor(req.body.color, user.color);
  }
  saveUserNow(user);
  res.json({ ok: true, user: publicUser(user) });
});

app.post('/api/auth/rooms', (req, res) => {
  const user = getRequestUser(req);
  if (!user) return res.status(401).json({ error: 'Not signed in.' });

  // Allow syncing a single roomId or array of roomIds (for importing browser recent rooms)
  const list = Array.isArray(req.body?.roomIds)
    ? req.body.roomIds
    : (req.body?.roomId ? [req.body.roomId] : []);

  let added = 0;
  for (const rawId of list.slice(0, 20)) {
    const id = sanitizeRoomId(rawId);
    const room = id ? getRoom(id) : null;
    if (!room) continue;
    const role = room.ownerUsername === user.username ? 'owner' : 'member';
    linkRoomToUser(user, room.id, role);
    added += 1;
  }
  res.json({ ok: true, added, rooms: getUserRoomsDetailed(user) });
});

app.delete('/api/auth/rooms/:roomId', (req, res) => {
  const user = getRequestUser(req);
  if (!user) return res.status(401).json({ error: 'Not signed in.' });
  const id = sanitizeRoomId(req.params.roomId);
  user.rooms = user.rooms.filter((r) => r.id !== id);
  saveUserNow(user);
  res.json({ ok: true, rooms: getUserRoomsDetailed(user) });
});

app.get('/api/info', (req, res) => {
  const host = req.get('host') || `localhost:${PORT}`;
  const isLocal = /^(localhost|127\.0\.0\.1|\[::1\])(:|$)/i.test(host);
  const proto = req.protocol || 'http';
  res.json({
    publicUrl: PUBLIC_URL || `${proto}://${host}`,
    configuredPublicUrl: PUBLIC_URL || null,
    isLocal,
    lanUrls: isLocal ? getLanUrls() : [],
  });
});

app.post('/api/rooms', (req, res) => {
  const body = req.body || {};
  const title = cleanInline(body.title, 60) || 'Our Cozy Room';
  const emoji = cleanInline(body.emoji, 8) || '🏡';
  const theme = VALID_THEMES.has(body.theme) ? body.theme : 'cream';
  const pin = typeof body.pin === 'string' ? body.pin.trim() : '';

  if (pin && (pin.length < 4 || pin.length > 12)) {
    return res.status(400).json({ error: 'PIN must be between 4 and 12 characters.' });
  }

  let id = body.slug ? sanitizeRoomId(body.slug) : null;
  if (body.slug && !id) {
    return res.status(400).json({ error: 'Room code must use at least 3 letters, numbers, or hyphens.' });
  }
  if (id && getRoom(id)) {
    return res.status(409).json({ error: 'That room code is already taken! Try another or leave it blank.' });
  }
  if (!id) {
    for (let i = 0; i < 12; i++) {
      const candidate = generateRoomSlug();
      if (!getRoom(candidate)) {
        id = candidate;
        break;
      }
    }
    if (!id) id = `room-${randId(8).toLowerCase()}`;
  }

  const user = getRequestUser(req);
  const room = createEmptyRoom({ id, title, emoji, theme, pin });
  if (user) {
    room.ownerUsername = user.username;
    linkRoomToUser(user, room.id, 'owner');
  }
  scheduleSave(room, true);

  const token = isRoomLocked(room) ? signRoomToken(room) : null;
  res.status(201).json({
    room: fullRoomPayload(room),
    token,
    sharePath: `/room/${room.id}`,
  });
});

app.get('/api/rooms/:id', (req, res) => {
  const id = sanitizeRoomId(req.params.id);
  if (!id) return res.status(404).json({ error: 'Invalid room link.' });
  const room = getRoom(id);
  if (!room) return res.status(404).json({ error: 'Room not found.' });

  const token = req.get('x-room-token') || req.query.token || '';
  if (isRoomLocked(room) && !verifyRoomToken(token, room)) {
    return res.json({ meta: publicMeta(room), locked: true });
  }
  const user = getRequestUser(req);
  if (user) {
    const role = room.ownerUsername === user.username ? 'owner' : 'member';
    linkRoomToUser(user, room.id, role);
  }
  res.json({ meta: publicMeta(room), locked: false, room: fullRoomPayload(room) });
});

app.post('/api/rooms/:id/unlock', (req, res) => {
  const id = sanitizeRoomId(req.params.id);
  const room = id ? getRoom(id) : null;
  if (!room) return res.status(404).json({ error: 'Room not found.' });

  const rateKey = `${req.ip}:${id}`;
  if (!checkPinRateLimit(rateKey)) {
    return res.status(429).json({ error: 'Too many tries — wait a minute and try again!' });
  }

  if (!isRoomLocked(room)) {
    return res.json({ ok: true, token: null, room: fullRoomPayload(room) });
  }

  const pin = typeof req.body?.pin === 'string' ? req.body.pin.trim() : '';
  if (!verifyPin(pin, room)) {
    return res.status(401).json({ error: 'Wrong PIN! Double-check with your bestie.' });
  }

  clearPinRateLimit(rateKey);
  const user = getRequestUser(req);
  if (user) {
    const role = room.ownerUsername === user.username ? 'owner' : 'member';
    linkRoomToUser(user, room.id, role);
  }
  const token = signRoomToken(room);
  res.json({ ok: true, token, room: fullRoomPayload(room) });
});

app.get('/api/rooms/:id/export', (req, res) => {
  const id = sanitizeRoomId(req.params.id);
  const room = id ? getRoom(id) : null;
  if (!room) return res.status(404).json({ error: 'Room not found.' });

  const token = req.get('x-room-token') || req.query.token || '';
  if (isRoomLocked(room) && !verifyRoomToken(token, room)) {
    return res.status(401).json({ error: 'Room is PIN locked.' });
  }

  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', `attachment; filename="chaiboard-${room.id}.json"`);
  res.send(JSON.stringify(fullRoomPayload(room), null, 2));
});

app.get('/api/rooms/:id/qr', async (req, res) => {
  const id = sanitizeRoomId(req.params.id);
  const room = id ? getRoom(id) : null;
  if (!room) return res.status(404).json({ error: 'Room not found.' });

  const host = req.get('host') || `localhost:${PORT}`;
  const proto = req.protocol || 'http';
  const base = PUBLIC_URL || `${proto}://${host}`;
  const targetUrl = `${base}/room/${room.id}`;

  try {
    const svg = await QRCode.toString(targetUrl, {
      type: 'svg',
      margin: 1,
      width: 220,
      color: { dark: '#382c24', light: '#fffdf9' },
    });
    res.setHeader('Content-Type', 'image/svg+xml');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.send(svg);
  } catch (err) {
    res.status(500).json({ error: 'Could not generate QR code.' });
  }
});

app.post('/api/rooms/:id/duplicate', (req, res) => {
  const id = sanitizeRoomId(req.params.id);
  const room = id ? getRoom(id) : null;
  if (!room) return res.status(404).json({ error: 'Room not found.' });

  const token = req.get('x-room-token') || '';
  if (isRoomLocked(room) && !verifyRoomToken(token, room)) {
    return res.status(401).json({ error: 'Room is PIN locked.' });
  }

  const result = cloneRoom(room, req.body?.title, req.body?.slug);
  if (result.error) return res.status(409).json({ error: result.error });
  res.status(201).json({ room: fullRoomPayload(result.room), sharePath: `/room/${result.room.id}` });
});

app.delete('/api/rooms/:id', (req, res) => {
  const id = sanitizeRoomId(req.params.id);
  const room = id ? getRoom(id) : null;
  if (!room) return res.status(404).json({ error: 'Room not found.' });

  const token = req.get('x-room-token') || '';
  if (isRoomLocked(room) && !verifyRoomToken(token, room)) {
    return res.status(401).json({ error: 'Unlock the room with its PIN before deleting.' });
  }

  const ok = deleteRoomById(id);
  if (!ok) return res.status(500).json({ error: 'Could not delete room.' });
  res.json({ ok: true, id });
});

// ---------------------------------------------------------------------------
// Admin API (/admin)
// ---------------------------------------------------------------------------
app.post('/api/admin/login', (req, res) => {
  const rateKey = `admin:${req.ip}`;
  if (!checkPinRateLimit(rateKey)) {
    return res.status(429).json({ error: 'Too many login attempts — wait a minute and try again.' });
  }
  const password = typeof req.body?.password === 'string' ? req.body.password.trim() : '';
  if (!password || !safeCompareStrings(password, ADMIN_CRED.password)) {
    return res.status(401).json({ error: 'Wrong admin password.' });
  }
  clearPinRateLimit(rateKey);
  res.json({ ok: true, token: signAdminToken() });
});

app.get('/api/admin/me', requireAdmin, (_req, res) => {
  res.json({ ok: true, uptime: Math.round(process.uptime()) });
});

app.get('/api/admin/overview', requireAdmin, (req, res) => {
  const ids = listAllRoomIds();
  const rooms = [];
  let totalTodos = 0;
  let totalPlaces = 0;
  let totalStickies = 0;
  let totalStrokes = 0;
  let totalOnline = 0;
  let totalBytes = 0;
  let lockedCount = 0;

  for (const id of ids) {
    const room = getRoom(id);
    if (!room) continue;
    const summary = getRoomSummary(room);
    rooms.push(summary);
    totalTodos += summary.todosTotal;
    totalPlaces += summary.placesCount;
    totalStickies += summary.stickiesCount;
    totalStrokes += summary.strokesCount;
    totalOnline += summary.onlineCount;
    totalBytes += summary.sizeBytes;
    if (summary.locked) lockedCount += 1;
  }

  rooms.sort((a, b) => (b.onlineCount - a.onlineCount) || (b.updatedAt - a.updatedAt));

  const host = req.get('host') || `localhost:${PORT}`;
  const isLocal = /^(localhost|127\.0\.0\.1|\[::1\])(:|$)/i.test(host);

  res.json({
    stats: {
      totalRooms: rooms.length,
      totalUsers: listAllUsernames().length,
      lockedRooms: lockedCount,
      totalOnline,
      totalTodos,
      totalPlaces,
      totalStickies,
      totalStrokes,
      totalBytes,
      uptime: Math.round(process.uptime()),
      storageMode,
      storageNote,
      dataDir: pgPool ? 'PostgreSQL (DATABASE_URL)' : DATA_DIR,
      isLocal,
      publicUrl: PUBLIC_URL || `${req.protocol}://${host}`,
      lanUrls: isLocal ? getLanUrls() : [],
    },
    rooms,
  });
});

app.patch('/api/admin/rooms/:id', requireAdmin, (req, res) => {
  const id = sanitizeRoomId(req.params.id);
  const room = id ? getRoom(id) : null;
  if (!room) return res.status(404).json({ error: 'Room not found.' });

  if (typeof req.body?.title === 'string') {
    const t = cleanInline(req.body.title, 60);
    if (t) room.title = t;
  }
  if (typeof req.body?.emoji === 'string') {
    const e = cleanInline(req.body.emoji, 8);
    if (e) room.emoji = e;
  }
  if (typeof req.body?.theme === 'string' && VALID_THEMES.has(req.body.theme)) {
    room.theme = req.body.theme;
  }
  scheduleSave(room, true);
  io.to(room.id).emit('room:meta-updated', publicMeta(room));
  res.json({ ok: true, room: getRoomSummary(room) });
});

app.post('/api/admin/rooms/:id/reset-pin', requireAdmin, (req, res) => {
  const id = sanitizeRoomId(req.params.id);
  const room = id ? getRoom(id) : null;
  if (!room) return res.status(404).json({ error: 'Room not found.' });

  room.pinHash = null;
  room.pinSalt = null;
  room.pinVersion = (room.pinVersion || 0) + 1;
  scheduleSave(room, true);
  io.to(room.id).emit('room:meta-updated', publicMeta(room));
  res.json({ ok: true, room: getRoomSummary(room) });
});

app.post('/api/admin/rooms/:id/clear-board', requireAdmin, (req, res) => {
  const id = sanitizeRoomId(req.params.id);
  const room = id ? getRoom(id) : null;
  if (!room) return res.status(404).json({ error: 'Room not found.' });

  room.board.strokes = [];
  if (req.body?.includeStickies) room.board.stickies = [];
  if (req.body?.includeStickers) room.board.stickers = [];
  redoStacks.set(room.id, []);
  scheduleSave(room, true);
  io.to(room.id).emit('board:sync', { board: room.board, canUndo: false, canRedo: false });
  res.json({ ok: true, room: getRoomSummary(room) });
});

app.get('/api/admin/rooms/:id/export', requireAdmin, (req, res) => {
  const id = sanitizeRoomId(req.params.id);
  const room = id ? getRoom(id) : null;
  if (!room) return res.status(404).json({ error: 'Room not found.' });

  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', `attachment; filename="chaiboard-${room.id}.json"`);
  res.send(JSON.stringify(fullRoomPayload(room), null, 2));
});

app.delete('/api/admin/rooms/:id', requireAdmin, (req, res) => {
  const id = sanitizeRoomId(req.params.id);
  if (!id) return res.status(400).json({ error: 'Invalid room ID.' });
  const ok = deleteRoomById(id);
  if (!ok) return res.status(404).json({ error: 'Room not found.' });
  res.json({ ok: true, id });
});

app.post('/api/admin/cleanup', requireAdmin, (req, res) => {
  const days = clamp(req.body?.days, 1, 3650, 30);
  const dryRun = Boolean(req.body?.dryRun);
  const cutoff = Date.now() - days * 86400000;
  const targets = [];

  for (const id of listAllRoomIds()) {
    const room = getRoom(id);
    if (!room) continue;
    const online = getRoomPresenceList(room.id).length;
    if (online === 0 && (room.updatedAt || room.createdAt || 0) < cutoff) {
      targets.push({ id: room.id, title: room.title, updatedAt: room.updatedAt });
    }
  }

  if (!dryRun) {
    for (const t of targets) deleteRoomById(t.id);
  }
  res.json({ ok: true, dryRun, days, count: targets.length, rooms: targets });
});

// Static assets & page routes
app.use(express.static(path.join(__dirname, 'public')));

app.get('/admin', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

app.get('/room/:id', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'room.html'));
});

app.get('/', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.use((req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: 'Endpoint not found' });
  }
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ---------------------------------------------------------------------------
// Socket.IO Real-time Sync
// ---------------------------------------------------------------------------
io.on('connection', (socket) => {
  let currentRoomId = null;
  let authorizedPinVersion = -1;
  let currentIdentity = sanitizeAuthor(null);

  function getAuthorizedRoom() {
    if (!currentRoomId) return null;
    const room = getRoom(currentRoomId);
    if (!room) return null;
    if (isRoomLocked(room) && authorizedPinVersion !== (room.pinVersion || 0)) {
      socket.emit('room:locked', publicMeta(room));
      return null;
    }
    return room;
  }

  function leaveCurrentRoom() {
    if (!currentRoomId) return;
    const m = presenceMap.get(currentRoomId);
    if (m) {
      m.delete(socket.id);
      if (m.size === 0) presenceMap.delete(currentRoomId);
    }
    socket.to(currentRoomId).emit('cursor:remove', { socketId: socket.id });
    socket.leave(currentRoomId);
    broadcastPresence(currentRoomId);
    currentRoomId = null;
    authorizedPinVersion = -1;
  }

  function emitToast(roomId, text, emoji = '✨') {
    socket.to(roomId).emit('room:toast', { text, emoji });
  }

  socket.on('room:join', (payload = {}) => {
    leaveCurrentRoom();
    const id = sanitizeRoomId(payload.roomId);
    if (!id) {
      socket.emit('room:error', { error: 'Invalid room link.' });
      return;
    }
    const room = getRoom(id);
    if (!room) {
      socket.emit('room:not-found', { id });
      return;
    }
    if (isRoomLocked(room) && !verifyRoomToken(payload.token, room)) {
      socket.emit('room:locked', publicMeta(room));
      return;
    }

    currentRoomId = id;
    authorizedPinVersion = room.pinVersion || 0;
    currentIdentity = sanitizeAuthor(payload.identity);
    socket.join(id);

    if (!presenceMap.has(id)) presenceMap.set(id, new Map());
    presenceMap.get(id).set(socket.id, {
      ...currentIdentity,
      tab: cleanInline(payload.tab || 'todos', 20) || 'todos',
    });

    socket.emit('room:state', fullRoomPayload(room));
    broadcastPresence(id);
    emitToast(id, `${currentIdentity.name} joined the room`, currentIdentity.emoji);
  });

  socket.on('identity:update', (payload = {}) => {
    const room = getAuthorizedRoom();
    if (!room) return;
    currentIdentity = sanitizeAuthor(payload.identity || payload);
    const m = presenceMap.get(room.id);
    if (m && m.has(socket.id)) {
      const existing = m.get(socket.id);
      m.set(socket.id, { ...existing, ...currentIdentity });
      broadcastPresence(room.id);
    }
  });

  socket.on('presence:tab', (payload = {}) => {
    const room = getAuthorizedRoom();
    if (!room) return;
    const m = presenceMap.get(room.id);
    if (m && m.has(socket.id)) {
      m.get(socket.id).tab = cleanInline(payload.tab || 'todos', 20) || 'todos';
      broadcastPresence(room.id);
    }
  });

  // ---- Room Meta & PIN Settings ----
  socket.on('room:update-meta', (payload = {}) => {
    const room = getAuthorizedRoom();
    if (!room) return;
    if (typeof payload.title === 'string') {
      const t = cleanInline(payload.title, 60);
      if (t) room.title = t;
    }
    if (typeof payload.emoji === 'string') {
      const e = cleanInline(payload.emoji, 8);
      if (e) room.emoji = e;
    }
    if (typeof payload.theme === 'string' && VALID_THEMES.has(payload.theme)) {
      room.theme = payload.theme;
    }
    scheduleSave(room);
    io.to(room.id).emit('room:meta-updated', publicMeta(room));
  });

  socket.on('room:update-pin', (payload = {}, ack) => {
    const room = getAuthorizedRoom();
    if (!room) return ack?.({ ok: false, error: 'Room unavailable.' });

    const action = payload.action; // 'set' | 'remove'
    if (action === 'remove') {
      room.pinHash = null;
      room.pinSalt = null;
      room.pinVersion = (room.pinVersion || 0) + 1;
      authorizedPinVersion = room.pinVersion;
      scheduleSave(room, true);
      io.to(room.id).emit('room:meta-updated', publicMeta(room));
      emitToast(room.id, `${currentIdentity.name} removed the room PIN`, '🔓');
      return ack?.({ ok: true, locked: false, token: null });
    }

    if (action === 'set') {
      const newPin = typeof payload.pin === 'string' ? payload.pin.trim() : '';
      if (newPin.length < 4 || newPin.length > 12) {
        return ack?.({ ok: false, error: 'PIN must be 4–12 characters.' });
      }
      const { salt, hash } = hashPin(newPin);
      room.pinSalt = salt;
      room.pinHash = hash;
      room.pinVersion = (room.pinVersion || 0) + 1;
      authorizedPinVersion = room.pinVersion;
      scheduleSave(room, true);

      const newToken = signRoomToken(room);
      // Issue new token to already-unlocked sockets in the room so friends stay smoothly connected
      const meta = publicMeta(room);
      io.to(room.id).emit('room:meta-updated', meta);
      const roomSockets = io.sockets.adapter.rooms.get(room.id);
      if (roomSockets) {
        for (const sid of roomSockets) {
          if (sid !== socket.id) {
            io.to(sid).emit('room:pin-changed', { meta, needUnlock: true });
          }
        }
      }
      return ack?.({ ok: true, locked: true, token: newToken });
    }
    return ack?.({ ok: false, error: 'Unknown action.' });
  });

  // ---- Countdown ----
  socket.on('countdown:update', (payload = {}) => {
    const room = getAuthorizedRoom();
    if (!room) return;
    const title = cleanInline(payload.title, 60);
    const targetIso = typeof payload.targetIso === 'string' ? payload.targetIso : '';
    const dateMs = Date.parse(targetIso);
    if (!title || !Number.isFinite(dateMs)) return;

    room.countdown = {
      title,
      emoji: cleanInline(payload.emoji || '✈️', 8) || '✈️',
      targetIso: new Date(dateMs).toISOString(),
      note: cleanInline(payload.note || '', 120),
      updatedBy: currentIdentity.name,
    };
    scheduleSave(room);
    io.to(room.id).emit('countdown:updated', room.countdown);
    emitToast(room.id, `${currentIdentity.name} updated countdown: ${title}`, room.countdown.emoji);
  });

  socket.on('countdown:clear', () => {
    const room = getAuthorizedRoom();
    if (!room) return;
    room.countdown = null;
    scheduleSave(room);
    io.to(room.id).emit('countdown:updated', null);
  });

  // ---- To-Do List ----
  socket.on('todo:add', (payload = {}) => {
    const room = getAuthorizedRoom();
    if (!room || room.todos.length >= MAX_TODOS) return;
    const text = cleanInline(payload.text, 220);
    if (!text) return;

    const todo = {
      id: randId(8),
      text,
      done: false,
      category: VALID_CATEGORIES.has(payload.category) ? payload.category : 'general',
      priority: VALID_PRIORITIES.has(payload.priority) ? payload.priority : 'chill',
      assignee: cleanInline(payload.assignee || '', 28),
      dueNote: cleanInline(payload.dueNote || '', 40),
      createdBy: { name: currentIdentity.name, emoji: currentIdentity.emoji, color: currentIdentity.color },
      doneBy: null,
      createdAt: Date.now(),
      doneAt: null,
    };
    room.todos.unshift(todo);
    scheduleSave(room);
    io.to(room.id).emit('todos:updated', room.todos);
    emitToast(room.id, `${currentIdentity.name} added "${text.slice(0, 36)}"`, '✅');
  });

  socket.on('todo:toggle', (payload = {}) => {
    const room = getAuthorizedRoom();
    if (!room) return;
    const todo = room.todos.find((t) => t.id === payload.id);
    if (!todo) return;
    todo.done = !todo.done;
    todo.doneAt = todo.done ? Date.now() : null;
    todo.doneBy = todo.done ? { name: currentIdentity.name, emoji: currentIdentity.emoji } : null;
    scheduleSave(room);
    io.to(room.id).emit('todos:updated', room.todos);
    if (todo.done) {
      emitToast(room.id, `${currentIdentity.name} checked off "${todo.text.slice(0, 32)}"`, '🎉');
    }
  });

  socket.on('todo:update', (payload = {}) => {
    const room = getAuthorizedRoom();
    if (!room) return;
    const todo = room.todos.find((t) => t.id === payload.id);
    if (!todo) return;
    if (typeof payload.text === 'string') {
      const t = cleanInline(payload.text, 220);
      if (t) todo.text = t;
    }
    if (VALID_CATEGORIES.has(payload.category)) todo.category = payload.category;
    if (VALID_PRIORITIES.has(payload.priority)) todo.priority = payload.priority;
    if (typeof payload.assignee === 'string') todo.assignee = cleanInline(payload.assignee, 28);
    if (typeof payload.dueNote === 'string') todo.dueNote = cleanInline(payload.dueNote, 40);
    scheduleSave(room);
    io.to(room.id).emit('todos:updated', room.todos);
  });

  socket.on('todo:delete', (payload = {}) => {
    const room = getAuthorizedRoom();
    if (!room) return;
    const idx = room.todos.findIndex((t) => t.id === payload.id);
    if (idx === -1) return;
    room.todos.splice(idx, 1);
    scheduleSave(room);
    io.to(room.id).emit('todos:updated', room.todos);
  });

  socket.on('todo:reorder', (payload = {}) => {
    const room = getAuthorizedRoom();
    if (!room || !Array.isArray(payload.order)) return;
    const byId = new Map(room.todos.map((t) => [t.id, t]));
    const next = [];
    for (const id of payload.order) {
      if (byId.has(id)) {
        next.push(byId.get(id));
        byId.delete(id);
      }
    }
    for (const leftover of byId.values()) next.push(leftover);
    room.todos = next;
    scheduleSave(room);
    io.to(room.id).emit('todos:updated', room.todos);
  });

  socket.on('todo:clear-done', () => {
    const room = getAuthorizedRoom();
    if (!room) return;
    const before = room.todos.length;
    room.todos = room.todos.filter((t) => !t.done);
    if (room.todos.length !== before) {
      scheduleSave(room);
      io.to(room.id).emit('todos:updated', room.todos);
      emitToast(room.id, `${currentIdentity.name} cleared completed tasks`, '🧹');
    }
  });

  // ---- Places to Visit (Bucket List) ----
  socket.on('place:add', (payload = {}) => {
    const room = getAuthorizedRoom();
    if (!room || room.places.length >= MAX_PLACES) return;
    const name = cleanInline(payload.name, 90);
    if (!name) return;

    const place = {
      id: randId(8),
      name,
      location: cleanInline(payload.location || '', 120),
      category: VALID_PLACE_CATEGORIES.has(payload.category) ? payload.category : 'travel',
      status: VALID_PLACE_STATUSES.has(payload.status) ? payload.status : 'dreaming',
      note: cleanText(payload.note || '', 300),
      url: safeUrl(payload.url || ''),
      votes: [currentIdentity.clientId],
      addedBy: { name: currentIdentity.name, emoji: currentIdentity.emoji, color: currentIdentity.color },
      createdAt: Date.now(),
    };
    room.places.unshift(place);
    scheduleSave(room);
    io.to(room.id).emit('places:updated', room.places);
    emitToast(room.id, `${currentIdentity.name} pinned "${name.slice(0, 32)}"`, '📍');
  });

  socket.on('place:update', (payload = {}) => {
    const room = getAuthorizedRoom();
    if (!room) return;
    const place = room.places.find((p) => p.id === payload.id);
    if (!place) return;
    if (typeof payload.name === 'string') {
      const n = cleanInline(payload.name, 90);
      if (n) place.name = n;
    }
    if (typeof payload.location === 'string') place.location = cleanInline(payload.location, 120);
    if (VALID_PLACE_CATEGORIES.has(payload.category)) place.category = payload.category;
    if (VALID_PLACE_STATUSES.has(payload.status)) place.status = payload.status;
    if (typeof payload.note === 'string') place.note = cleanText(payload.note, 300);
    if (typeof payload.url === 'string') place.url = safeUrl(payload.url);
    scheduleSave(room);
    io.to(room.id).emit('places:updated', room.places);
  });

  socket.on('place:vote', (payload = {}) => {
    const room = getAuthorizedRoom();
    if (!room) return;
    const place = room.places.find((p) => p.id === payload.id);
    if (!place) return;
    place.votes = Array.isArray(place.votes) ? place.votes : [];
    const cid = currentIdentity.clientId;
    const idx = place.votes.indexOf(cid);
    if (idx === -1) place.votes.push(cid);
    else place.votes.splice(idx, 1);
    scheduleSave(room);
    io.to(room.id).emit('places:updated', room.places);
  });

  socket.on('place:delete', (payload = {}) => {
    const room = getAuthorizedRoom();
    if (!room) return;
    const idx = room.places.findIndex((p) => p.id === payload.id);
    if (idx === -1) return;
    room.places.splice(idx, 1);
    scheduleSave(room);
    io.to(room.id).emit('places:updated', room.places);
  });

  // ---- Shared Notes ----
  socket.on('notes:update', (payload = {}) => {
    const room = getAuthorizedRoom();
    if (!room) return;
    const text = typeof payload.text === 'string'
      ? payload.text.replace(/\r\n/g, '\n').slice(0, MAX_NOTES_LENGTH)
      : '';
    room.notes = {
      text,
      updatedBy: { name: currentIdentity.name, emoji: currentIdentity.emoji },
      updatedAt: Date.now(),
    };
    scheduleSave(room);
    socket.to(room.id).emit('notes:updated', room.notes);
  });

  // ---- Whiteboard: Live Strokes, Undo/Redo, Clear ----
  socket.on('board:stroke-stream', (payload = {}) => {
    const room = getAuthorizedRoom();
    if (!room) return;
    if (!VALID_TOOLS.has(payload.tool)) return;
    if (!Array.isArray(payload.points) || payload.points.length < 2) return;
    const points = payload.points.slice(0, 60).map((pt) => ({
      x: clamp(pt.x, 0, BOARD_W, 0),
      y: clamp(pt.y, 0, BOARD_H, 0),
    }));
    socket.to(room.id).emit('board:stroke-stream', {
      strokeId: cleanInline(payload.strokeId || '', 24),
      socketId: socket.id,
      tool: payload.tool,
      color: cleanColor(payload.color, '#3d312a'),
      size: clamp(payload.size, 1, 64, 5),
      points,
    });
  });

  socket.on('board:stroke-add', (payload = {}) => {
    const room = getAuthorizedRoom();
    if (!room) return;
    if (!VALID_TOOLS.has(payload.tool)) return;
    if (!Array.isArray(payload.points) || payload.points.length === 0) return;

    const points = payload.points.slice(0, MAX_POINTS_PER_STROKE).map((pt) => ({
      x: Math.round(clamp(pt.x, 0, BOARD_W, 0) * 10) / 10,
      y: Math.round(clamp(pt.y, 0, BOARD_H, 0) * 10) / 10,
    }));

    const stroke = {
      id: cleanInline(payload.id || randId(8), 24) || randId(8),
      tool: payload.tool,
      color: cleanColor(payload.color, '#3d312a'),
      size: clamp(payload.size, 1, 64, 5),
      points,
      createdBy: { name: currentIdentity.name, emoji: currentIdentity.emoji, color: currentIdentity.color },
      createdAt: Date.now(),
    };

    room.board.strokes.push(stroke);
    if (room.board.strokes.length > MAX_STROKES) {
      room.board.strokes.splice(0, room.board.strokes.length - MAX_STROKES);
    }
    redoStacks.set(room.id, []);
    scheduleSave(room);

    io.to(room.id).emit('board:stroke-added', {
      stroke,
      canUndo: room.board.strokes.length > 0,
      canRedo: false,
    });
  });

  socket.on('board:undo', () => {
    const room = getAuthorizedRoom();
    if (!room || room.board.strokes.length === 0) return;
    const popped = room.board.strokes.pop();
    const redo = redoStacks.get(room.id) || [];
    redo.push(popped);
    if (redo.length > 100) redo.shift();
    redoStacks.set(room.id, redo);
    scheduleSave(room);
    io.to(room.id).emit('board:sync', {
      board: room.board,
      canUndo: room.board.strokes.length > 0,
      canRedo: redo.length > 0,
    });
  });

  socket.on('board:redo', () => {
    const room = getAuthorizedRoom();
    if (!room) return;
    const redo = redoStacks.get(room.id) || [];
    if (redo.length === 0) return;
    const restored = redo.pop();
    room.board.strokes.push(restored);
    scheduleSave(room);
    io.to(room.id).emit('board:sync', {
      board: room.board,
      canUndo: room.board.strokes.length > 0,
      canRedo: redo.length > 0,
    });
  });

  socket.on('board:clear', (payload = {}) => {
    const room = getAuthorizedRoom();
    if (!room) return;
    room.board.strokes = [];
    if (payload.includeStickies) room.board.stickies = [];
    if (payload.includeStickers) room.board.stickers = [];
    redoStacks.set(room.id, []);
    scheduleSave(room, true);
    io.to(room.id).emit('board:sync', {
      board: room.board,
      canUndo: false,
      canRedo: false,
    });
    emitToast(room.id, `${currentIdentity.name} cleared the whiteboard`, '🧽');
  });

  // ---- Whiteboard: Sticky Notes ----
  socket.on('sticky:add', (payload = {}) => {
    const room = getAuthorizedRoom();
    if (!room || room.board.stickies.length >= MAX_STICKIES) return;
    const sticky = {
      id: randId(8),
      x: Math.round(clamp(payload.x, 12, BOARD_W - 210, 260)),
      y: Math.round(clamp(payload.y, 12, BOARD_H - 150, 200)),
      text: cleanText(payload.text || '', 400),
      color: VALID_STICKY_COLORS.has(payload.color) ? payload.color : 'butter',
      rotation: Math.round(((Math.random() - 0.5) * 6) * 10) / 10,
      width: clamp(payload.width, 170, 340, 230),
      author: { name: currentIdentity.name, emoji: currentIdentity.emoji, color: currentIdentity.color },
      updatedAt: Date.now(),
    };
    room.board.stickies.push(sticky);
    scheduleSave(room);
    io.to(room.id).emit('sticky:added', sticky);
    emitToast(room.id, `${currentIdentity.name} stuck a note on the board`, '📝');
  });

  socket.on('sticky:update', (payload = {}) => {
    const room = getAuthorizedRoom();
    if (!room) return;
    const s = room.board.stickies.find((n) => n.id === payload.id);
    if (!s) return;
    if (payload.x !== undefined) s.x = Math.round(clamp(payload.x, 0, BOARD_W - 80, s.x));
    if (payload.y !== undefined) s.y = Math.round(clamp(payload.y, 0, BOARD_H - 60, s.y));
    if (typeof payload.text === 'string') s.text = payload.text.replace(/\r\n/g, '\n').slice(0, 400);
    if (VALID_STICKY_COLORS.has(payload.color)) s.color = payload.color;
    s.updatedAt = Date.now();
    scheduleSave(room);
    socket.to(room.id).emit('sticky:updated', s);
  });

  socket.on('sticky:delete', (payload = {}) => {
    const room = getAuthorizedRoom();
    if (!room) return;
    const idx = room.board.stickies.findIndex((n) => n.id === payload.id);
    if (idx === -1) return;
    room.board.stickies.splice(idx, 1);
    scheduleSave(room);
    io.to(room.id).emit('sticky:deleted', { id: payload.id });
  });

  // ---- Whiteboard: Stickers ----
  socket.on('sticker:add', (payload = {}) => {
    const room = getAuthorizedRoom();
    if (!room || room.board.stickers.length >= MAX_STICKERS) return;
    const emoji = cleanInline(payload.emoji || '💖', 8);
    if (!emoji) return;
    const sticker = {
      id: randId(8),
      x: Math.round(clamp(payload.x, 20, BOARD_W - 40, BOARD_W / 2)),
      y: Math.round(clamp(payload.y, 20, BOARD_H - 40, BOARD_H / 2)),
      emoji,
      scale: clamp(payload.scale, 0.7, 2.5, 1.15),
      rotation: Math.round(((Math.random() - 0.5) * 18) * 10) / 10,
      author: { name: currentIdentity.name, emoji: currentIdentity.emoji },
    };
    room.board.stickers.push(sticker);
    scheduleSave(room);
    io.to(room.id).emit('sticker:added', sticker);
  });

  socket.on('sticker:update', (payload = {}) => {
    const room = getAuthorizedRoom();
    if (!room) return;
    const st = room.board.stickers.find((i) => i.id === payload.id);
    if (!st) return;
    if (payload.x !== undefined) st.x = Math.round(clamp(payload.x, 10, BOARD_W - 10, st.x));
    if (payload.y !== undefined) st.y = Math.round(clamp(payload.y, 10, BOARD_H - 10, st.y));
    if (payload.scale !== undefined) st.scale = clamp(payload.scale, 0.55, 2.8, st.scale);
    if (payload.rotation !== undefined) st.rotation = Math.round(clamp(payload.rotation, -360, 360, st.rotation) * 10) / 10;
    scheduleSave(room);
    socket.to(room.id).emit('sticker:updated', st);
  });

  // ---- Floating Reactions / Send a Hug ----
  let lastReactionAt = 0;
  const ALLOWED_REACTIONS = new Map([
    ['🤗', 'sent a warm hug'],
    ['💖', 'sent love'],
    ['✨', 'sent sparkles'],
    ['☕', 'said coffee time'],
    ['🫶', 'sent bestie heart'],
    ['😂', 'is laughing'],
    ['🎉', 'is celebrating'],
  ]);

  socket.on('reaction:send', (payload = {}) => {
    const room = getAuthorizedRoom();
    if (!room) return;
    const now = Date.now();
    if (now - lastReactionAt < 350) return; // gentle anti-spam throttle
    lastReactionAt = now;

    const emoji = ALLOWED_REACTIONS.has(payload.emoji) ? payload.emoji : '💖';
    const label = ALLOWED_REACTIONS.get(emoji) || 'sent a reaction';
    io.to(room.id).emit('reaction:burst', {
      emoji,
      fromName: currentIdentity.name,
      fromEmoji: currentIdentity.emoji,
      label,
      seed: Math.random(),
    });
  });

  // ---- Cute Roulette Announcement ----
  socket.on('roulette:announce', (payload = {}) => {
    const room = getAuthorizedRoom();
    if (!room) return;
    const mode = payload.mode === 'doodle' ? 'doodle' : 'date';
    const result = cleanInline(payload.result || '', 120);
    if (!result) return;
    const emoji = mode === 'doodle' ? '🎨' : '🎰';
    const verb = mode === 'doodle' ? 'spun a doodle prompt' : 'spun our next hangout';
    emitToast(room.id, `${currentIdentity.name} ${verb}: ${result}`, emoji);
  });

  socket.on('sticker:delete', (payload = {}) => {
    const room = getAuthorizedRoom();
    if (!room) return;
    const idx = room.board.stickers.findIndex((i) => i.id === payload.id);
    if (idx === -1) return;
    room.board.stickers.splice(idx, 1);
    scheduleSave(room);
    io.to(room.id).emit('sticker:deleted', { id: payload.id });
  });

  // ---- Live Whiteboard Cursors ----
  socket.on('cursor:move', (payload = {}) => {
    if (!currentRoomId) return;
    const room = getRoom(currentRoomId);
    if (!room || (isRoomLocked(room) && authorizedPinVersion !== (room.pinVersion || 0))) return;
    socket.volatile.to(currentRoomId).emit('cursor:move', {
      socketId: socket.id,
      x: clamp(payload.x, 0, BOARD_W, 0),
      y: clamp(payload.y, 0, BOARD_H, 0),
      name: currentIdentity.name,
      emoji: currentIdentity.emoji,
      color: currentIdentity.color,
      drawing: Boolean(payload.drawing),
    });
  });

  socket.on('cursor:leave', () => {
    if (!currentRoomId) return;
    socket.to(currentRoomId).emit('cursor:remove', { socketId: socket.id });
  });

  socket.on('disconnect', () => {
    leaveCurrentRoom();
  });
});

async function startServer() {
  await initDatabase();
  server.listen(PORT, () => {
    const lan = getLanUrls();
    console.log(`☕ ChaiBoard is running on http://localhost:${PORT}`);
    console.log(`🗄️ Storage: ${storageMode === 'postgres' ? 'PostgreSQL (permanent cloud DB!)' : 'Local JSON files (ephemeral on Render free tier)'}`);
    if (storageNote) console.log(`   ${storageNote}`);
    if (PUBLIC_URL) console.log(`🌐 Public share URL: ${PUBLIC_URL}`);
    else if (lan.length) console.log(`📶 Same Wi-Fi link: ${lan[0]}`);
    console.log(`🛡️ Admin dashboard: http://localhost:${PORT}/admin`);
    if (ADMIN_CRED.generated) {
      console.log(`🔑 Generated admin password (saved in ${ADMIN_PASS_FILE}): ${ADMIN_CRED.password}`);
    } else if (process.env.ADMIN_PASSWORD) {
      console.log('🔑 Admin password loaded from ADMIN_PASSWORD env var.');
    } else {
      console.log(`🔑 Admin password loaded from ${ADMIN_PASS_FILE}`);
    }
  });
}

startServer();
