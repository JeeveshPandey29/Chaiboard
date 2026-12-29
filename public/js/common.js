// Shared helpers for ChaiBoard (XSS-safe DOM utils, identity, tokens, recent rooms)

export const ROOM_EMOJIS = ['🏡', '✈️', '☕', '🌸', '🎀', '🍕', '🌙', '🎧', '📸', '🧺', '🎨', '⭐'];
export const AVATAR_EMOJIS = ['🧸', '🐰', '🦊', '🐱', '🐼', '🐸', '🦋', '🍓', '🍑', '🌻', '🌙', '✨', '🎧', '🧋'];
export const AVATAR_COLORS = ['#e07a5f', '#6b9e78', '#8c72be', '#5893b8', '#d97a96', '#d69e3a', '#4f9a94', '#b07b5c'];

const GUEST_ADJS = ['Cozy', 'Sunny', 'Sweet', 'Sleepy', 'Happy', 'Golden', 'Matcha', 'Berry', 'Cloudy', 'Sparkly'];
const GUEST_NOUNS = ['Fox', 'Bunny', 'Bear', 'Cat', 'Panda', 'Peach', 'Latte', 'Mochi', 'Daisy', 'Star'];

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function safeHttpUrl(raw) {
  if (!raw || typeof raw !== 'string') return '';
  try {
    const u = new URL(raw.trim());
    if (u.protocol === 'http:' || u.protocol === 'https:') return u.href;
  } catch (_) {}
  return '';
}

export function getOrCreateClientId() {
  let id = localStorage.getItem('bn_client_id');
  if (!id) {
    id = 'u_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
    localStorage.setItem('bn_client_id', id);
  }
  return id;
}

export function getIdentity() {
  try {
    const raw = localStorage.getItem('bn_identity');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.name) {
        return {
          clientId: getOrCreateClientId(),
          name: String(parsed.name).slice(0, 28),
          emoji: String(parsed.emoji || '🧸').slice(0, 8),
          color: String(parsed.color || '#e07a5f'),
        };
      }
    }
  } catch (_) {}

  const adj = GUEST_ADJS[Math.floor(Math.random() * GUEST_ADJS.length)];
  const noun = GUEST_NOUNS[Math.floor(Math.random() * GUEST_NOUNS.length)];
  const identity = {
    clientId: getOrCreateClientId(),
    name: `${adj} ${noun}`,
    emoji: AVATAR_EMOJIS[Math.floor(Math.random() * AVATAR_EMOJIS.length)],
    color: AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)],
  };
  saveIdentity(identity);
  return identity;
}

export function saveIdentity(identity) {
  const clean = {
    clientId: getOrCreateClientId(),
    name: String(identity.name || 'Friend').trim().slice(0, 28) || 'Friend',
    emoji: String(identity.emoji || '🧸').slice(0, 8),
    color: String(identity.color || '#e07a5f'),
  };
  localStorage.setItem('bn_identity', JSON.stringify(clean));
  return clean;
}

export function getRoomToken(roomId) {
  try {
    return localStorage.getItem(`bn_token_${roomId}`) || '';
  } catch (_) {
    return '';
  }
}

export function setRoomToken(roomId, token) {
  try {
    if (token) localStorage.setItem(`bn_token_${roomId}`, token);
    else localStorage.removeItem(`bn_token_${roomId}`);
  } catch (_) {}
}

// ---- Optional User Account Session ----
export function getUserToken() {
  try {
    return localStorage.getItem('bn_user_token') || '';
  } catch (_) {
    return '';
  }
}

export function setUserToken(token) {
  try {
    if (token) localStorage.setItem('bn_user_token', token);
    else localStorage.removeItem('bn_user_token');
  } catch (_) {}
}

export function getCachedUser() {
  try {
    const raw = localStorage.getItem('bn_user');
    return raw ? JSON.parse(raw) : null;
  } catch (_) {
    return null;
  }
}

export function setCachedUser(user) {
  try {
    if (user) {
      localStorage.setItem('bn_user', JSON.stringify(user));
      saveIdentity({
        name: user.displayName || user.username,
        emoji: user.emoji || '🧸',
        color: user.color || '#e07a5f',
      });
    } else {
      localStorage.removeItem('bn_user');
    }
  } catch (_) {}
}

export function userAuthHeaders(extra = {}) {
  const token = getUserToken();
  return token ? { ...extra, 'x-user-token': token } : { ...extra };
}

export function getRecentRooms() {
  try {
    const arr = JSON.parse(localStorage.getItem('bn_recent_rooms') || '[]');
    return Array.isArray(arr) ? arr : [];
  } catch (_) {
    return [];
  }
}

export function addRecentRoom(meta) {
  if (!meta || !meta.id) return;
  const list = getRecentRooms().filter((r) => r.id !== meta.id);
  list.unshift({
    id: meta.id,
    title: meta.title || 'Our Cozy Room',
    emoji: meta.emoji || '🏡',
    locked: Boolean(meta.locked),
    visitedAt: Date.now(),
  });
  try {
    localStorage.setItem('bn_recent_rooms', JSON.stringify(list.slice(0, 8)));
  } catch (_) {}
}

export function showToast(text, emoji = '✨', duration = 2800) {
  const root = document.getElementById('toast-container');
  if (!root) return;
  const el = document.createElement('div');
  el.className = 'toast';
  const icon = document.createElement('span');
  icon.textContent = emoji;
  const msg = document.createElement('span');
  msg.textContent = text;
  el.append(icon, msg);
  root.appendChild(el);
  setTimeout(() => {
    el.style.transition = 'opacity 0.25s ease, transform 0.25s ease';
    el.style.opacity = '0';
    el.style.transform = 'translateY(8px)';
    setTimeout(() => el.remove(), 260);
  }, duration);
}

export async function copyToClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (_) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (_) {}
    ta.remove();
    return ok;
  }
}

export function extractRoomId(raw) {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  const match = trimmed.match(/\/room\/([a-zA-Z0-9-]+)/);
  if (match) return match[1].toLowerCase();
  return trimmed.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '');
}

export function timeAgo(ts) {
  if (!ts) return '';
  const diff = Math.max(0, Date.now() - Number(ts));
  const sec = Math.floor(diff / 1000);
  if (sec < 10) return 'just now';
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const d = Math.floor(hr / 24);
  return `${d}d ago`;
}
