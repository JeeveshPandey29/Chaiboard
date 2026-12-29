import {
  ROOM_EMOJIS,
  escapeHtml,
  getRecentRooms,
  addRecentRoom,
  setRoomToken,
  extractRoomId,
} from './common.js';

let selectedEmoji = ROOM_EMOJIS[0];
let selectedTheme = 'cream';

// Render emoji choices
const emojiPicker = document.getElementById('emoji-picker');
ROOM_EMOJIS.forEach((em) => {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'emoji-opt' + (em === selectedEmoji ? ' active' : '');
  btn.textContent = em;
  btn.addEventListener('click', () => {
    selectedEmoji = em;
    emojiPicker.querySelectorAll('.emoji-opt').forEach((b) => b.classList.toggle('active', b === btn));
  });
  emojiPicker.appendChild(btn);
});

// Render theme preview switching
const themePicker = document.getElementById('theme-picker');
themePicker.querySelectorAll('.theme-dot').forEach((dot) => {
  dot.addEventListener('click', () => {
    selectedTheme = dot.dataset.theme;
    document.body.dataset.theme = selectedTheme;
    themePicker.querySelectorAll('.theme-dot').forEach((d) => d.classList.toggle('active', d === dot));
  });
});

// Render recent rooms
function renderRecent() {
  const listEl = document.getElementById('recent-list');
  const rooms = getRecentRooms();
  if (!rooms.length) return;
  listEl.innerHTML = '';
  rooms.forEach((r) => {
    const a = document.createElement('a');
    a.className = 'recent-item';
    a.href = `/room/${encodeURIComponent(r.id)}`;
    a.innerHTML = `
      <div class="recent-item-left">
        <span style="font-size:1.3rem;">${escapeHtml(r.emoji || '🏡')}</span>
        <div style="min-width:0;">
          <div class="recent-item-title">${escapeHtml(r.title)}</div>
          <div class="recent-item-slug">/room/${escapeHtml(r.id)}</div>
        </div>
      </div>
      <span style="font-size:0.82rem; color:var(--ink-muted);">${r.locked ? '🔒 ' : ''}→</span>
    `;
    listEl.appendChild(a);
  });
}
renderRecent();

// Create Room
const createForm = document.getElementById('create-room-form');
const createError = document.getElementById('create-error');
const createBtn = document.getElementById('create-btn');

createForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  createError.classList.add('hidden');
  const title = document.getElementById('room-title').value.trim();
  const slug = document.getElementById('room-slug').value.trim();
  const pin = document.getElementById('room-pin').value.trim();

  if (pin && (pin.length < 4 || pin.length > 12)) {
    createError.textContent = 'PIN must be between 4 and 12 characters.';
    createError.classList.remove('hidden');
    return;
  }

  createBtn.disabled = true;
  createBtn.textContent = 'Creating your cozy room…';

  try {
    const res = await fetch('/api/rooms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, emoji: selectedEmoji, theme: selectedTheme, slug, pin }),
    });
    const data = await res.json();
    if (!res.ok) {
      createError.textContent = data.error || 'Could not create room.';
      createError.classList.remove('hidden');
      createBtn.disabled = false;
      createBtn.textContent = 'Create Our Room & Get Link →';
      return;
    }

    if (data.token) setRoomToken(data.room.id, data.token);
    addRecentRoom({
      id: data.room.id,
      title: data.room.title,
      emoji: data.room.emoji,
      locked: data.room.locked,
    });
    window.location.href = `${data.sharePath}?new=1`;
  } catch (_) {
    createError.textContent = 'Network error — make sure the server is running.';
    createError.classList.remove('hidden');
    createBtn.disabled = false;
    createBtn.textContent = 'Create Our Room & Get Link →';
  }
});

// Join Room
const joinForm = document.getElementById('join-room-form');
const joinError = document.getElementById('join-error');

joinForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  joinError.classList.add('hidden');
  const raw = document.getElementById('join-input').value;
  const id = extractRoomId(raw);
  if (!id || id.length < 3) {
    joinError.textContent = 'Paste a valid room link or code (at least 3 characters).';
    joinError.classList.remove('hidden');
    return;
  }
  try {
    const res = await fetch(`/api/rooms/${encodeURIComponent(id)}`);
    if (!res.ok) {
      joinError.textContent = `No room found for "${id}". Double-check the link!`;
      joinError.classList.remove('hidden');
      return;
    }
    window.location.href = `/room/${encodeURIComponent(id)}`;
  } catch (_) {
    joinError.textContent = 'Could not reach server.';
    joinError.classList.remove('hidden');
  }
});
