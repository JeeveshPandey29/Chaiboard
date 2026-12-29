import {
  ROOM_EMOJIS,
  AVATAR_EMOJIS,
  AVATAR_COLORS,
  escapeHtml,
  getRecentRooms,
  addRecentRoom,
  setRoomToken,
  extractRoomId,
  getUserToken,
  setUserToken,
  getCachedUser,
  setCachedUser,
  userAuthHeaders,
  showToast,
  timeAgo,
} from './common.js';

let selectedEmoji = ROOM_EMOJIS[0];
let selectedTheme = 'cream';
let currentUser = getCachedUser();
let accountRooms = [];

const modalRoot = document.getElementById('modal-root');
const authBtn = document.getElementById('auth-btn');
const myRoomsSection = document.getElementById('my-rooms-section');
const myRoomsHeading = document.getElementById('my-rooms-heading');
const myRoomsGrid = document.getElementById('my-rooms-grid');
const importRecentBtn = document.getElementById('import-recent-btn');
const logoutBtn = document.getElementById('logout-btn');

// ---- Modal Helpers ----
function openModal(html, onMount) {
  modalRoot.innerHTML = `<div class="modal-card">${html}</div>`;
  modalRoot.classList.remove('hidden');
  modalRoot.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', closeModal));
  onMount?.(modalRoot.querySelector('.modal-card'));
}
function closeModal() {
  modalRoot.classList.add('hidden');
  modalRoot.innerHTML = '';
}
modalRoot.addEventListener('click', (e) => { if (e.target === modalRoot) closeModal(); });
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !modalRoot.classList.contains('hidden')) closeModal();
});

// ---- Auth UI ----
function renderAuthState() {
  if (currentUser && getUserToken()) {
    authBtn.classList.add('signed-in');
    authBtn.textContent = `${currentUser.emoji || '🧸'} ${currentUser.displayName || currentUser.username}`;
    myRoomsSection.classList.remove('hidden');
    myRoomsHeading.textContent = `${currentUser.emoji || '🧸'} ${currentUser.displayName || currentUser.username}'s Rooms`;
    renderAccountRooms();
  } else {
    authBtn.classList.remove('signed-in');
    authBtn.textContent = '👤 Sign In / Join';
    myRoomsSection.classList.add('hidden');
  }
}

function renderAccountRooms() {
  const localRecent = getRecentRooms();
  const savedIds = new Set(accountRooms.map((r) => r.id));
  const missingLocal = localRecent.filter((r) => !savedIds.has(r.id));
  importRecentBtn.classList.toggle('hidden', missingLocal.length === 0);

  myRoomsGrid.innerHTML = '';
  if (!accountRooms.length) {
    myRoomsGrid.innerHTML = `
      <div class="empty-state" style="grid-column: 1 / -1; padding:22px 10px;">
        <div class="es-emoji">🪴</div>
        <p>No saved rooms yet! Create a room below or join a friend's link and it'll show up here automatically.</p>
      </div>
    `;
    return;
  }

  accountRooms.forEach((r) => {
    const tile = document.createElement('div');
    tile.className = 'my-room-tile';
    tile.innerHTML = `
      <div class="my-room-top">
        <a href="/room/${encodeURIComponent(r.id)}" class="my-room-link">
          <span style="font-size:1.55rem;">${escapeHtml(r.emoji || '☕')}</span>
          <div style="min-width:0;">
            <div class="my-room-title">${escapeHtml(r.title)}</div>
            <div class="hint">/room/${escapeHtml(r.id)}</div>
          </div>
        </a>
        <button type="button" class="icon-action remove-saved" title="Remove from My Rooms (does not delete room)">✕</button>
      </div>
      <div class="my-room-chips">
        <span class="tag">✅ ${r.todosDone}/${r.todosTotal}</span>
        <span class="tag">📍 ${r.placesCount}</span>
        ${r.onlineCount > 0 ? `<span class="tag" style="background:var(--sage-soft); color:#2f6c41;">● ${r.onlineCount} online</span>` : ''}
        ${r.locked ? `<span class="tag" style="background:var(--lavender-soft); color:#62489a;">🔒 PIN</span>` : ''}
        ${r.role === 'owner' ? `<span class="tag" style="background:var(--butter-soft); color:#7d5e10;">👑 Owner</span>` : ''}
      </div>
      <div class="hint" style="margin-top:auto;">Updated ${timeAgo(r.updatedAt)}</div>
    `;

    tile.querySelector('.remove-saved').addEventListener('click', async () => {
      const res = await fetch(`/api/auth/rooms/${encodeURIComponent(r.id)}`, {
        method: 'DELETE',
        headers: userAuthHeaders(),
      });
      if (res.ok) {
        const data = await res.json();
        accountRooms = data.rooms || [];
        renderAccountRooms();
        showToast('Removed from your list', '📌');
      }
    });

    myRoomsGrid.appendChild(tile);
  });
}

async function refreshSession() {
  if (!getUserToken()) {
    currentUser = null;
    accountRooms = [];
    renderAuthState();
    return;
  }
  try {
    const res = await fetch('/api/auth/me', { headers: userAuthHeaders() });
    if (!res.ok) {
      setUserToken('');
      setCachedUser(null);
      currentUser = null;
      accountRooms = [];
      renderAuthState();
      return;
    }
    const data = await res.json();
    currentUser = data.user;
    setCachedUser(data.user);
    accountRooms = Array.isArray(data.rooms) ? data.rooms : [];
    renderAuthState();
  } catch (_) {
    renderAuthState();
  }
}

function openAuthModal(initialMode = 'login') {
  let mode = initialMode;
  let chosenEmoji = AVATAR_EMOJIS[0];
  let chosenColor = AVATAR_COLORS[0];

  function renderModalContent(card) {
    card.innerHTML = `
      <div class="modal-head">
        <h3>${mode === 'signup' ? 'Create Your Account ✨' : 'Welcome Back ☕'}</h3>
        <button type="button" class="icon-action" data-close>✕</button>
      </div>
      <div class="auth-tabs">
        <button type="button" class="btn btn-sm ${mode === 'login' ? 'btn-primary' : 'btn-outline'}" data-mode="login">Log In</button>
        <button type="button" class="btn btn-sm ${mode === 'signup' ? 'btn-primary' : 'btn-outline'}" data-mode="signup">Sign Up</button>
      </div>
      <p class="card-sub" style="margin-bottom:12px;">
        ${mode === 'signup'
          ? 'Just a name &amp; password — keep all your rooms synced across every device!'
          : 'Log in to open all your saved &amp; joined rooms from anywhere.'}
      </p>
      <form id="auth-form" class="form-stack">
        <div class="field">
          <label for="auth-name">Name / Username</label>
          <input id="auth-name" class="input" type="text" maxlength="28" placeholder="e.g. maya, sam_29" required autocomplete="username" />
        </div>
        <div class="field">
          <label for="auth-pass">Password</label>
          <input id="auth-pass" class="input" type="password" maxlength="64" placeholder="4+ characters" required autocomplete="${mode === 'signup' ? 'new-password' : 'current-password'}" />
        </div>
        ${mode === 'signup' ? `
          <div class="field">
            <label>Pick your avatar emoji</label>
            <div class="emoji-picker-row" id="signup-emojis">
              ${AVATAR_EMOJIS.map((em) => `<button type="button" class="emoji-opt ${em === chosenEmoji ? 'active' : ''}" data-em="${em}">${em}</button>`).join('')}
            </div>
          </div>
          <div class="field">
            <label>Cursor color</label>
            <div style="display:flex; gap:7px; flex-wrap:wrap;" id="signup-colors">
              ${AVATAR_COLORS.map((c) => `<button type="button" class="color-swatch ${c === chosenColor ? 'active' : ''}" data-c="${c}" style="background:${c}; width:26px; height:26px;"></button>`).join('')}
            </div>
          </div>
        ` : ''}
        <div id="auth-err" class="error-msg hidden"></div>
        <button id="auth-submit" type="submit" class="btn btn-primary" style="width:100%;">
          ${mode === 'signup' ? 'Create Account & Save Rooms' : 'Log In'}
        </button>
      </form>
    `;

    card.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', closeModal));
    card.querySelectorAll('[data-mode]').forEach((b) => {
      b.addEventListener('click', () => {
        mode = b.dataset.mode;
        renderModalContent(card);
      });
    });

    card.querySelectorAll('#signup-emojis .emoji-opt').forEach((b) => {
      b.addEventListener('click', () => {
        chosenEmoji = b.dataset.em;
        card.querySelectorAll('#signup-emojis .emoji-opt').forEach((x) => x.classList.toggle('active', x === b));
      });
    });
    card.querySelectorAll('#signup-colors .color-swatch').forEach((b) => {
      b.addEventListener('click', () => {
        chosenColor = b.dataset.c;
        card.querySelectorAll('#signup-colors .color-swatch').forEach((x) => x.classList.toggle('active', x === b));
      });
    });

    card.querySelector('#auth-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = card.querySelector('#auth-err');
      const submitBtn = card.querySelector('#auth-submit');
      errEl.classList.add('hidden');
      const name = card.querySelector('#auth-name').value.trim();
      const password = card.querySelector('#auth-pass').value;

      submitBtn.disabled = true;
      try {
        const endpoint = mode === 'signup' ? '/api/auth/signup' : '/api/auth/login';
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, password, emoji: chosenEmoji, color: chosenColor }),
        });
        const data = await res.json();
        if (!res.ok) {
          errEl.textContent = data.error || 'Something went wrong.';
          errEl.classList.remove('hidden');
          submitBtn.disabled = false;
          return;
        }
        setUserToken(data.token);
        setCachedUser(data.user);
        currentUser = data.user;
        accountRooms = Array.isArray(data.rooms) ? data.rooms : [];
        closeModal();
        renderAuthState();
        showToast(mode === 'signup' ? `Welcome, ${currentUser.displayName}!` : `Welcome back, ${currentUser.displayName}!`, currentUser.emoji || '☕');
      } catch (_) {
        errEl.textContent = 'Network error — please try again.';
        errEl.classList.remove('hidden');
        submitBtn.disabled = false;
      }
    });
  }

  openModal('', (card) => renderModalContent(card));
}

authBtn.addEventListener('click', () => {
  if (currentUser && getUserToken()) {
    myRoomsSection.scrollIntoView({ behavior: 'smooth', block: 'center' });
  } else {
    openAuthModal('login');
  }
});

logoutBtn.addEventListener('click', () => {
  setUserToken('');
  setCachedUser(null);
  currentUser = null;
  accountRooms = [];
  renderAuthState();
  showToast('Logged out — links still work anytime!', '👋');
});

importRecentBtn.addEventListener('click', async () => {
  const ids = getRecentRooms().map((r) => r.id);
  if (!ids.length) return;
  const res = await fetch('/api/auth/rooms', {
    method: 'POST',
    headers: userAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ roomIds: ids }),
  });
  if (res.ok) {
    const data = await res.json();
    accountRooms = data.rooms || [];
    renderAccountRooms();
    showToast(`Saved ${data.added} room(s) to your account!`, '✨');
  }
});

// ---- Render emoji choices ----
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

// Render recent rooms (browser localStorage)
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
        <span style="font-size:1.3rem;">${escapeHtml(r.emoji || '☕')}</span>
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
refreshSession();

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
      headers: userAuthHeaders({ 'Content-Type': 'application/json' }),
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
    const res = await fetch(`/api/rooms/${encodeURIComponent(id)}`, {
      headers: userAuthHeaders(),
    });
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
