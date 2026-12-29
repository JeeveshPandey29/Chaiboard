import {
  ROOM_EMOJIS,
  AVATAR_EMOJIS,
  AVATAR_COLORS,
  escapeHtml,
  getIdentity,
  saveIdentity,
  getRoomToken,
  setRoomToken,
  addRecentRoom,
  showToast,
  copyToClipboard,
  userAuthHeaders,
} from './common.js';
import { createTodosModule } from './todos.js';
import { createPlacesModule } from './places.js';
import { createWhiteboardModule } from './whiteboard.js';
import { createNotesModule } from './notes.js';

const match = window.location.pathname.match(/\/room\/([a-zA-Z0-9-]+)/);
const roomId = match ? match[1].toLowerCase() : '';

const loadingView = document.getElementById('loading-view');
const notFoundView = document.getElementById('not-found-view');
const deletedView = document.getElementById('deleted-view');
const pinGateView = document.getElementById('pin-gate-view');
const roomShell = document.getElementById('room-shell');
const modalRoot = document.getElementById('modal-root');

const connDot = document.getElementById('conn-dot');
const roomEmojiBtn = document.getElementById('room-emoji-btn');
const roomTitleInput = document.getElementById('room-title-input');
const lockBadge = document.getElementById('room-lock-badge');
const presenceAvatars = document.getElementById('presence-avatars');
const presenceCount = document.getElementById('presence-count');
const identityBtn = document.getElementById('identity-btn');
const myAvatarDot = document.getElementById('my-avatar-dot');
const myNameLabel = document.getElementById('my-name-label');
const countdownStrip = document.getElementById('countdown-strip');
const workspaceGrid = document.getElementById('workspace-grid');
const splitToggleBtn = document.getElementById('split-toggle-btn');

const panels = {
  todos: document.getElementById('panel-todos'),
  places: document.getElementById('panel-places'),
  board: document.getElementById('panel-board'),
  notes: document.getElementById('panel-notes'),
};

let identity = getIdentity();
let currentRoomMeta = null;
let currentCountdown = null;
let currentPlaces = [];
let countdownTimer = null;
let activeTab = 'todos';
let splitMode = false;

const FALLBACK_DATE_IDEAS = [
  { emoji: '☕', title: 'Late-night chai or iced coffee run', sub: 'No phones, just gossip & music!' },
  { emoji: '🍦', title: 'Ice cream walk & sunset spotting', sub: 'Rate every flavor out of 10' },
  { emoji: '🎬', title: 'Blanket-fort movie marathon', sub: 'Popcorn + your comfort film' },
  { emoji: '📸', title: 'Golden-hour photo walk', sub: 'Pick a street & capture cute angles' },
  { emoji: '🍜', title: 'Try a brand-new street food spot', sub: 'Each picks one surprise dish!' },
  { emoji: '🛍️', title: 'Thrift or bookstore date', sub: 'Pick a cute ₹200 gift for each other' },
  { emoji: '🎧', title: 'Playlist swap hangout', sub: '5 songs each while chilling' },
  { emoji: '🧺', title: 'Park picnic with snacks & UNO', sub: 'Loser buys the next coffee!' },
];

const DOODLE_PROMPTS = [
  { emoji: '👯', title: 'Draw your bestie from memory in 60 seconds!', sub: 'No peeking at photos allowed' },
  { emoji: '☕', title: 'Sketch our dream café corner', sub: 'Add snacks, plants & cozy chairs' },
  { emoji: '🍰', title: 'Draw your current mood as a dessert', sub: 'Label all the secret ingredients' },
  { emoji: '✈️', title: 'Design our ultimate trip postcard', sub: 'Pick a destination & doodle it' },
  { emoji: '🐾', title: 'Invent our shared pet mascot', sub: 'Give it a ridiculous cute name' },
  { emoji: '👗', title: 'Draw the outfit you’d wear on our next hangout', sub: 'Extra points for accessories' },
  { emoji: '🏠', title: 'Map out our dream hangout room', sub: 'Beanbags, fairy lights, snack bar' },
  { emoji: '🌈', title: 'Collaborate: draw a monster together!', sub: 'You do the head, bestie does the body' },
  { emoji: '🍕', title: 'Sketch your 3 all-time favorite foods', sub: 'Bestie has to guess the order' },
  { emoji: '🌙', title: 'Doodle your favorite memory with us', sub: 'Add stickers around it!' },
];

// ---- Floating Reactions & Confetti ----
const reactionLayer = document.getElementById('reaction-layer');

function spawnFloatingReaction(emoji) {
  if (!reactionLayer) return;
  const count = 9;
  for (let i = 0; i < count; i++) {
    const el = document.createElement('span');
    el.className = 'floating-emoji';
    el.textContent = emoji;
    el.style.left = `${10 + Math.random() * 80}vw`;
    el.style.fontSize = `${1.5 + Math.random() * 1.45}rem`;
    const dur = 2.1 + Math.random() * 1.3;
    el.style.animationDuration = `${dur}s`;
    el.style.animationDelay = `${i * 0.07}s`;
    el.style.setProperty('--drift-a', `${(Math.random() - 0.5) * 70}px`);
    el.style.setProperty('--drift-b', `${(Math.random() - 0.5) * 90}px`);
    reactionLayer.appendChild(el);
    setTimeout(() => el.remove(), (dur + 0.8) * 1000);
  }
}

function launchConfetti() {
  if (!reactionLayer) return;
  const colors = ['#e07a5f', '#f6d57a', '#6b9e78', '#f2a7b8', '#88b8d6', '#b3a1d8'];
  for (let i = 0; i < 24; i++) {
    const piece = document.createElement('span');
    piece.className = 'confetti-piece';
    piece.style.left = `${15 + Math.random() * 70}vw`;
    piece.style.background = colors[i % colors.length];
    const dur = 1.6 + Math.random() * 1.2;
    piece.style.animationDuration = `${dur}s`;
    piece.style.animationDelay = `${Math.random() * 0.25}s`;
    piece.style.setProperty('--cx', `${(Math.random() - 0.5) * 140}px`);
    reactionLayer.appendChild(piece);
    setTimeout(() => piece.remove(), (dur + 0.5) * 1000);
  }
}

// ---- Modal Helpers ----
function openModal(html, onMount) {
  modalRoot.innerHTML = `<div class="modal-card">${html}</div>`;
  modalRoot.classList.remove('hidden');
  modalRoot.querySelectorAll('[data-close]').forEach((btn) => btn.addEventListener('click', closeModal));
  onMount?.(modalRoot.querySelector('.modal-card'));
}
function closeModal() {
  modalRoot.classList.add('hidden');
  modalRoot.innerHTML = '';
}
modalRoot.addEventListener('click', (e) => {
  if (e.target === modalRoot) closeModal();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !modalRoot.classList.contains('hidden')) closeModal();
});

// ---- Identity UI ----
function renderMyIdentity() {
  myAvatarDot.textContent = identity.emoji;
  myAvatarDot.style.background = identity.color + '33';
  myNameLabel.textContent = identity.name;
}
renderMyIdentity();

function openIdentityModal() {
  let chosenEmoji = identity.emoji;
  let chosenColor = identity.color;
  openModal(`
    <div class="modal-head">
      <h3>Your Room Badge ✨</h3>
      <button type="button" class="icon-action" data-close>✕</button>
    </div>
    <p class="card-sub">No login needed — just pick how your bestie sees you on cursors, tasks &amp; stickies!</p>
    <form id="identity-form" class="form-stack">
      <div class="field">
        <label>Nickname</label>
        <input id="id-name" class="input" type="text" maxlength="28" required value="${escapeHtml(identity.name)}" />
      </div>
      <div class="field">
        <label>Emoji</label>
        <div class="emoji-picker-row" id="id-emojis">
          ${AVATAR_EMOJIS.map((em) => `<button type="button" class="emoji-opt ${em === chosenEmoji ? 'active' : ''}" data-em="${em}">${em}</button>`).join('')}
        </div>
      </div>
      <div class="field">
        <label>Cursor &amp; badge color</label>
        <div style="display:flex; gap:8px; flex-wrap:wrap;" id="id-colors">
          ${AVATAR_COLORS.map((c) => `<button type="button" class="color-swatch ${c === chosenColor ? 'active' : ''}" data-c="${c}" style="background:${c}; width:28px; height:28px;"></button>`).join('')}
        </div>
      </div>
      <div class="modal-actions">
        <button type="button" class="btn btn-outline btn-sm" data-close>Cancel</button>
        <button type="submit" class="btn btn-primary btn-sm">Save Badge</button>
      </div>
    </form>
  `, (card) => {
    card.querySelectorAll('#id-emojis .emoji-opt').forEach((b) => {
      b.addEventListener('click', () => {
        chosenEmoji = b.dataset.em;
        card.querySelectorAll('#id-emojis .emoji-opt').forEach((x) => x.classList.toggle('active', x === b));
      });
    });
    card.querySelectorAll('#id-colors .color-swatch').forEach((b) => {
      b.addEventListener('click', () => {
        chosenColor = b.dataset.c;
        card.querySelectorAll('#id-colors .color-swatch').forEach((x) => x.classList.toggle('active', x === b));
      });
    });
    card.querySelector('#identity-form').addEventListener('submit', (e) => {
      e.preventDefault();
      identity = saveIdentity({
        name: card.querySelector('#id-name').value,
        emoji: chosenEmoji,
        color: chosenColor,
      });
      renderMyIdentity();
      socket.emit('identity:update', { identity });
      closeModal();
      showToast(`Updated badge to ${identity.emoji} ${identity.name}`, '✨');
    });
  });
}
identityBtn.addEventListener('click', openIdentityModal);

// ---- Socket Setup ----
const socket = io({ autoConnect: false });

const todosMod = createTodosModule(panels.todos, socket, {
  onCountChange: (count) => {
    document.getElementById('badge-todos').textContent = String(count);
  },
  openModal,
  closeModal,
});

const placesMod = createPlacesModule(panels.places, socket, {
  getIdentity: () => identity,
  onCountChange: (count) => {
    document.getElementById('badge-places').textContent = String(count);
  },
  openModal,
  closeModal,
  onOpenRoulette: (mode) => openRouletteModal(mode),
});

const boardMod = createWhiteboardModule(panels.board, socket, {
  getIdentity: () => identity,
  showToast,
  openModal,
  closeModal,
  onOpenRoulette: (mode) => openRouletteModal(mode),
});

const notesMod = createNotesModule(panels.notes, socket);

// ---- View Switching ----
function showOnly(view) {
  [loadingView, notFoundView, deletedView, pinGateView, roomShell].forEach((el) => el.classList.add('hidden'));
  view.classList.remove('hidden');
}

function applyRoomMeta(meta) {
  currentRoomMeta = meta;
  document.body.dataset.theme = meta.theme || 'cream';
  document.title = `${meta.emoji || '☕'} ${meta.title} — ChaiBoard`;
  roomEmojiBtn.textContent = meta.emoji || '🏡';
  if (document.activeElement !== roomTitleInput) {
    roomTitleInput.value = meta.title || 'Our Cozy Room';
  }
  lockBadge.classList.toggle('hidden', !meta.locked);
  addRecentRoom({
    id: meta.id,
    title: meta.title,
    emoji: meta.emoji,
    locked: meta.locked,
  });
}

// ---- Tabs & Split View ----
function applyLayout() {
  document.querySelectorAll('.tab-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === activeTab);
  });
  workspaceGrid.classList.toggle('split', splitMode);
  splitToggleBtn.classList.toggle('btn-soft', splitMode);
  splitToggleBtn.textContent = splitMode ? '🪟 Split On' : '🪟 Split View';

  Object.entries(panels).forEach(([key, el]) => {
    if (splitMode) {
      if (key === 'board') el.classList.remove('hidden');
      else el.classList.toggle('hidden', key !== (activeTab === 'board' ? 'todos' : activeTab));
    } else {
      el.classList.toggle('hidden', key !== activeTab);
    }
  });
  if (activeTab === 'board' || splitMode) {
    boardMod.redraw();
  }
}

document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    activeTab = btn.dataset.tab;
    applyLayout();
    socket.emit('presence:tab', { tab: activeTab });
  });
});

splitToggleBtn.addEventListener('click', () => {
  splitMode = !splitMode;
  applyLayout();
});

// ---- Countdown Banner ----
function openCountdownModal() {
  const c = currentCountdown || { title: '', emoji: '✈️', targetIso: '', note: '' };
  let localVal = '';
  if (c.targetIso) {
    const d = new Date(c.targetIso);
    const pad = (n) => String(n).padStart(2, '0');
    localVal = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  openModal(`
    <div class="modal-head">
      <h3>Trip / Hangout Countdown ⏳</h3>
      <button type="button" class="icon-action" data-close>✕</button>
    </div>
    <form id="cd-form" class="form-stack">
      <div class="form-row-2" style="grid-template-columns: 74px 1fr;">
        <div class="field">
          <label>Emoji</label>
          <input name="emoji" class="input" type="text" maxlength="6" value="${escapeHtml(c.emoji || '✈️')}" style="text-align:center; font-size:1.25rem;" />
        </div>
        <div class="field">
          <label>What are we counting down to?</label>
          <input name="title" class="input" type="text" maxlength="60" required placeholder="e.g. Goa Trip, Coffee Date, Concert..." value="${escapeHtml(c.title || '')}" />
        </div>
      </div>
      <div class="field">
        <label>Date &amp; time</label>
        <input name="when" class="input" type="datetime-local" required value="${localVal}" />
      </div>
      <div class="field">
        <label>Little note (optional)</label>
        <input name="note" class="input" type="text" maxlength="120" placeholder="e.g. Don't forget sunscreen & film camera!" value="${escapeHtml(c.note || '')}" />
      </div>
      <div class="modal-actions" style="justify-content:space-between;">
        ${currentCountdown ? `<button type="button" class="btn btn-danger btn-sm" id="cd-remove">Remove</button>` : `<span></span>`}
        <div style="display:flex; gap:8px;">
          <button type="button" class="btn btn-outline btn-sm" data-close>Cancel</button>
          <button type="submit" class="btn btn-primary btn-sm">Save Countdown</button>
        </div>
      </div>
    </form>
  `, (card) => {
    card.querySelector('#cd-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const parsed = new Date(fd.get('when'));
      if (isNaN(parsed.getTime())) return;
      socket.emit('countdown:update', {
        title: fd.get('title'),
        emoji: fd.get('emoji') || '✈️',
        targetIso: parsed.toISOString(),
        note: fd.get('note'),
      });
      closeModal();
    });
    card.querySelector('#cd-remove')?.addEventListener('click', () => {
      socket.emit('countdown:clear');
      closeModal();
    });
  });
}

function renderCountdown() {
  if (countdownTimer) {
    clearInterval(countdownTimer);
    countdownTimer = null;
  }

  if (!currentCountdown || !currentCountdown.targetIso) {
    countdownStrip.classList.add('empty');
    countdownStrip.innerHTML = `
      <div style="display:flex; align-items:center; gap:9px; color:var(--ink-soft); font-size:0.9rem; font-weight:700;">
        <span>⏳</span>
        <span>Got a trip, concert, or hangout coming up? Add a shared countdown!</span>
      </div>
      <button type="button" class="btn btn-soft btn-xs" id="add-cd-btn">+ Set Countdown</button>
    `;
    countdownStrip.querySelector('#add-cd-btn').addEventListener('click', openCountdownModal);
    return;
  }

  countdownStrip.classList.remove('empty');
  countdownStrip.innerHTML = `
    <div class="countdown-info">
      <div class="countdown-emoji">${escapeHtml(currentCountdown.emoji || '✈️')}</div>
      <div style="min-width:0;">
        <h3 class="countdown-title">${escapeHtml(currentCountdown.title)}</h3>
        ${currentCountdown.note ? `<p class="countdown-note">${escapeHtml(currentCountdown.note)}</p>` : ''}
      </div>
    </div>
    <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
      <div id="cd-clock" class="countdown-clock"></div>
      <button type="button" class="btn btn-outline btn-xs" id="edit-cd-btn">Edit</button>
    </div>
  `;
  countdownStrip.querySelector('#edit-cd-btn').addEventListener('click', openCountdownModal);

  const clockEl = countdownStrip.querySelector('#cd-clock');
  const tick = () => {
    const diff = Date.parse(currentCountdown.targetIso) - Date.now();
    if (diff <= 0) {
      clockEl.innerHTML = `<span class="cd-arrived">🎉 It's time!!</span>`;
      return;
    }
    const d = Math.floor(diff / 86400000);
    const h = Math.floor((diff % 86400000) / 3600000);
    const m = Math.floor((diff % 3600000) / 60000);
    const s = Math.floor((diff % 60000) / 1000);
    clockEl.innerHTML = `
      <div class="cd-box"><span class="cd-num">${d}</span><span class="cd-lbl">Days</span></div>
      <div class="cd-box"><span class="cd-num">${String(h).padStart(2, '0')}</span><span class="cd-lbl">Hrs</span></div>
      <div class="cd-box"><span class="cd-num">${String(m).padStart(2, '0')}</span><span class="cd-lbl">Min</span></div>
      <div class="cd-box"><span class="cd-num">${String(s).padStart(2, '0')}</span><span class="cd-lbl">Sec</span></div>
    `;
  };
  tick();
  countdownTimer = setInterval(tick, 1000);
}

// ---- Header Actions ----
let titleTimer = null;
roomTitleInput.addEventListener('input', () => {
  if (titleTimer) clearTimeout(titleTimer);
  titleTimer = setTimeout(() => {
    const val = roomTitleInput.value.trim();
    if (val) socket.emit('room:update-meta', { title: val });
  }, 350);
});

roomEmojiBtn.addEventListener('click', () => {
  openModal(`
    <div class="modal-head">
      <h3>Pick Room Icon</h3>
      <button type="button" class="icon-action" data-close>✕</button>
    </div>
    <div class="emoji-picker-row">
      ${ROOM_EMOJIS.map((em) => `<button type="button" class="emoji-opt ${em === currentRoomMeta?.emoji ? 'active' : ''}" data-em="${em}">${em}</button>`).join('')}
    </div>
  `, (card) => {
    card.querySelectorAll('.emoji-opt').forEach((b) => {
      b.addEventListener('click', () => {
        socket.emit('room:update-meta', { emoji: b.dataset.em });
        closeModal();
      });
    });
  });
});

async function openShareModal(isJustCreated = false) {
  let shareBase = window.location.origin;
  let localNoticeHtml = '';
  try {
    const info = await fetch('/api/info').then((r) => r.json());
    if (info?.publicUrl) shareBase = info.publicUrl;
    if (info?.isLocal) {
      const wifiUrl = info.lanUrls?.[0] ? `${info.lanUrls[0]}/room/${roomId}` : '';
      localNoticeHtml = `
        <div class="info-banner" style="margin-top:12px; font-size:0.8rem;">
          <div>
            <strong>Heads up — running on your PC!</strong>
            ${wifiUrl ? `<br/>Same Wi-Fi friend? Send: <code>${escapeHtml(wifiUrl)}</code>` : ''}
            <br/>Want it online everywhere? Deploy free to Render/Railway (see <code>README.md</code>).
          </div>
        </div>
      `;
    }
  } catch (_) {}

  const url = `${shareBase}/room/${roomId}`;
  openModal(`
    <div class="modal-head">
      <h3>${isJustCreated ? 'Your room is ready! 🎉' : 'Share this room 💌'}</h3>
      <button type="button" class="icon-action" data-close>✕</button>
    </div>
    <p class="card-sub">
      Send this link to your bestie — no login needed, and everything stays saved here forever.
      ${currentRoomMeta?.locked ? '<br/><strong>🔒 Remember to share the room PIN with them too!</strong>' : ''}
    </p>
    <div class="share-link-box">
      <input id="share-url-input" type="text" readonly value="${escapeHtml(url)}" />
      <button id="copy-share-btn" type="button" class="btn btn-primary btn-sm">Copy</button>
    </div>
    ${localNoticeHtml}
    <div class="qr-box">
      <img src="/api/rooms/${encodeURIComponent(roomId)}/qr" alt="QR code for room link" />
      <span class="hint">Scan with a phone camera to open instantly</span>
    </div>
    <div style="margin-top:12px; display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px;">
      <span class="hint">Room code: <strong>${escapeHtml(roomId)}</strong></span>
      <button type="button" class="btn btn-outline btn-sm" data-close>Done</button>
    </div>
  `, (card) => {
    const inp = card.querySelector('#share-url-input');
    inp.addEventListener('click', () => inp.select());
    card.querySelector('#copy-share-btn').addEventListener('click', async () => {
      const ok = await copyToClipboard(url);
      showToast(ok ? 'Link copied! Send it to your bestie' : 'Copy failed — select link manually', '🔗');
      if (ok) card.querySelector('#copy-share-btn').textContent = 'Copied ✓';
    });
  });
}
document.getElementById('share-btn').addEventListener('click', () => openShareModal(false));

document.getElementById('settings-btn').addEventListener('click', () => {
  const token = getRoomToken(roomId);
  const exportUrl = `/api/rooms/${encodeURIComponent(roomId)}/export${token ? `?token=${encodeURIComponent(token)}` : ''}`;
  openModal(`
    <div class="modal-head">
      <h3>Room Settings ⚙️</h3>
      <button type="button" class="icon-action" data-close>✕</button>
    </div>
    <div class="form-stack" style="gap:18px;">
      <div class="field">
        <label>Paper theme</label>
        <div class="theme-dots" id="settings-themes">
          ${['cream', 'peach', 'sage', 'lavender', 'sky'].map((t) => {
            const colors = { cream: '#f5e6cf', peach: '#f5cab5', sage: '#bfd9c3', lavender: '#d6c8ef', sky: '#bed9eb' };
            return `<button type="button" class="theme-dot ${currentRoomMeta?.theme === t ? 'active' : ''}" data-theme="${t}"><span class="swatch" style="background:${colors[t]}"></span>${t[0].toUpperCase() + t.slice(1)}</button>`;
          }).join('')}
        </div>
      </div>

      <div style="border-top:1px dashed var(--border); padding-top:14px;">
        <div class="field">
          <label>🔒 Optional PIN Lock (${currentRoomMeta?.locked ? 'Currently ON' : 'Currently OFF'})</label>
          <p class="hint" style="margin:0 0 6px;">Protect this room so only friends with the PIN can view or edit.</p>
          <form id="pin-settings-form" style="display:flex; gap:8px;">
            <input id="new-pin-input" class="input" type="password" maxlength="12" placeholder="${currentRoomMeta?.locked ? 'Enter new PIN…' : 'Set a 4–12 char PIN…'}" autocomplete="new-password" />
            <button type="submit" class="btn btn-primary btn-sm">${currentRoomMeta?.locked ? 'Change' : 'Lock'}</button>
          </form>
          <div id="pin-settings-err" class="error-msg hidden" style="margin-top:6px;"></div>
          ${currentRoomMeta?.locked ? `<button id="remove-pin-btn" type="button" class="btn btn-danger btn-xs" style="margin-top:8px; align-self:flex-start;">🔓 Remove PIN Lock</button>` : ''}
        </div>
      </div>

      <div style="border-top:1px dashed var(--border); padding-top:14px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <a href="${escapeHtml(exportUrl)}" class="btn btn-outline btn-sm">📥 Backup JSON</a>
          <button id="clone-room-btn" type="button" class="btn btn-outline btn-sm">📋 Duplicate Room</button>
        </div>
        <button id="delete-room-btn" type="button" class="btn btn-danger btn-sm">🗑️ Delete Room</button>
      </div>
    </div>
  `, (card) => {
    card.querySelectorAll('#settings-themes .theme-dot').forEach((btn) => {
      btn.addEventListener('click', () => {
        socket.emit('room:update-meta', { theme: btn.dataset.theme });
        card.querySelectorAll('#settings-themes .theme-dot').forEach((b) => b.classList.toggle('active', b === btn));
      });
    });

    const errEl = card.querySelector('#pin-settings-err');
    card.querySelector('#pin-settings-form').addEventListener('submit', (e) => {
      e.preventDefault();
      errEl.classList.add('hidden');
      const pin = card.querySelector('#new-pin-input').value.trim();
      if (pin.length < 4 || pin.length > 12) {
        errEl.textContent = 'PIN must be between 4 and 12 characters.';
        errEl.classList.remove('hidden');
        return;
      }
      socket.emit('room:update-pin', { action: 'set', pin }, (resp) => {
        if (!resp?.ok) {
          errEl.textContent = resp?.error || 'Could not update PIN.';
          errEl.classList.remove('hidden');
          return;
        }
        setRoomToken(roomId, resp.token);
        showToast('Room PIN updated!', '🔒');
        closeModal();
      });
    });

    card.querySelector('#remove-pin-btn')?.addEventListener('click', () => {
      socket.emit('room:update-pin', { action: 'remove' }, (resp) => {
        if (resp?.ok) {
          setRoomToken(roomId, null);
          showToast('Room PIN removed — link is open now', '🔓');
          closeModal();
        }
      });
    });

    card.querySelector('#clone-room-btn')?.addEventListener('click', async () => {
      try {
        const freshToken = getRoomToken(roomId);
        const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/duplicate`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(freshToken ? { 'x-room-token': freshToken } : {}),
          },
          body: JSON.stringify({ title: `${currentRoomMeta?.title || 'Room'} (Copy)` }),
        });
        const data = await res.json();
        if (!res.ok) {
          const msg = res.status === 404 && data.error === 'Endpoint not found'
            ? 'Server needs restart (Ctrl+C, then npm start)!'
            : (data.error || 'Could not duplicate room');
          showToast(msg, '⚠️');
          return;
        }
        window.location.href = `${data.sharePath}?new=1`;
      } catch (_) {
        showToast('Network error', '⚠️');
      }
    });

    card.querySelector('#delete-room-btn')?.addEventListener('click', () => {
      openModal(`
        <div class="modal-head">
          <h3>Delete this room forever?</h3>
          <button type="button" class="icon-action" data-close>✕</button>
        </div>
        <p class="card-sub">
          This permanently deletes <strong>${escapeHtml(currentRoomMeta?.title || roomId)}</strong> — all tasks, places, notes, and whiteboard doodles will be gone.
        </p>
        <div class="modal-actions">
          <button type="button" class="btn btn-outline btn-sm" data-close>Cancel</button>
          <button type="button" class="btn btn-danger btn-sm" id="confirm-self-delete">Yes, Delete Forever</button>
        </div>
      `, (confirmCard) => {
        confirmCard.querySelector('#confirm-self-delete').addEventListener('click', async () => {
          const freshToken = getRoomToken(roomId);
          const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}`, {
            method: 'DELETE',
            headers: freshToken ? { 'x-room-token': freshToken } : {},
          });
          closeModal();
          if (!res.ok) {
            const d = await res.json().catch(() => ({}));
            const msg = res.status === 404 && d.error === 'Endpoint not found'
              ? 'Restart your server (Ctrl+C, then npm start) to enable delete!'
              : (d.error || 'Could not delete room');
            showToast(msg, '⚠️');
            return;
          }
          setRoomToken(roomId, null);
          showOnly(deletedView);
        });
      });
    });
  });
});

// ---- Cute Date-Idea & Doodle Prompt Roulette ----
function getDateIdeaPool() {
  const unvisited = currentPlaces.filter((p) => p.status !== 'visited');
  if (unvisited.length > 0) {
    const catEmoji = { cafe: '☕', travel: '✈️', food: '🍜', activity: '🎡', movie: '🎬', shopping: '🛍️' };
    return unvisited.map((p) => ({
      emoji: catEmoji[p.category] || '📍',
      title: p.name,
      sub: p.location || p.note || 'From your Places to Visit list!',
      fromList: true,
    }));
  }
  return FALLBACK_DATE_IDEAS;
}

function openRouletteModal(initialMode = 'date') {
  let mode = initialMode === 'doodle' ? 'doodle' : 'date';
  let spinTimer = null;
  let lastWinner = null;

  openModal(`
    <div class="modal-head">
      <h3>Spin an Idea! 🎰</h3>
      <button type="button" class="icon-action" data-close>✕</button>
    </div>
    <div class="roulette-tabs">
      <button type="button" class="btn btn-sm ${mode === 'date' ? 'btn-primary' : 'btn-outline'}" data-mode="date">📍 Date / Hangout</button>
      <button type="button" class="btn btn-sm ${mode === 'doodle' ? 'btn-primary' : 'btn-outline'}" data-mode="doodle">🎨 Doodle Prompt</button>
    </div>
    <div id="roulette-stage" class="roulette-stage">
      <div id="roulette-emoji" class="roulette-emoji">${mode === 'date' ? '📍' : '🎨'}</div>
      <p id="roulette-result" class="roulette-result">Ready to spin?</p>
      <p id="roulette-sub" class="roulette-sub">${mode === 'date' ? 'We’ll pick a spot from your Places list (or cute cozy ideas)!' : 'Get a fun drawing challenge for your whiteboard!'}</p>
    </div>
    <div class="modal-actions" style="justify-content:space-between; flex-wrap:wrap;">
      <button type="button" id="pin-prompt-btn" class="btn btn-soft btn-sm hidden">📝 Pin to Whiteboard</button>
      <div style="display:flex; gap:8px; margin-left:auto;">
        <button type="button" class="btn btn-outline btn-sm" data-close>Close</button>
        <button type="button" id="do-spin-btn" class="btn btn-primary btn-sm">🎲 Spin!</button>
      </div>
    </div>
  `, (card) => {
    const stageEl = card.querySelector('#roulette-stage');
    const emojiEl = card.querySelector('#roulette-emoji');
    const resEl = card.querySelector('#roulette-result');
    const subEl = card.querySelector('#roulette-sub');
    const spinBtn = card.querySelector('#do-spin-btn');
    const pinBtn = card.querySelector('#pin-prompt-btn');

    function setMode(nextMode) {
      mode = nextMode;
      lastWinner = null;
      if (spinTimer) { clearInterval(spinTimer); spinTimer = null; }
      stageEl.classList.remove('spinning', 'winner');
      pinBtn.classList.add('hidden');
      card.querySelectorAll('[data-mode]').forEach((b) => {
        const active = b.dataset.mode === mode;
        b.classList.toggle('btn-primary', active);
        b.classList.toggle('btn-outline', !active);
      });
      emojiEl.textContent = mode === 'date' ? '📍' : '🎨';
      resEl.textContent = 'Ready to spin?';
      subEl.textContent = mode === 'date'
        ? (currentPlaces.some((p) => p.status !== 'visited')
            ? `Picking from your ${currentPlaces.filter((p) => p.status !== 'visited').length} unvisited place(s)!`
            : 'Using cozy built-in hangout ideas (add Places anytime!)')
        : 'Get a fun drawing challenge for your whiteboard!';
    }

    card.querySelectorAll('[data-mode]').forEach((b) => {
      b.addEventListener('click', () => setMode(b.dataset.mode));
    });

    spinBtn.addEventListener('click', () => {
      const pool = mode === 'date' ? getDateIdeaPool() : DOODLE_PROMPTS;
      if (!pool.length) return;
      if (spinTimer) clearInterval(spinTimer);

      spinBtn.disabled = true;
      pinBtn.classList.add('hidden');
      stageEl.classList.remove('winner');
      stageEl.classList.add('spinning');

      let ticks = 0;
      const totalTicks = 14;
      spinTimer = setInterval(() => {
        const pick = pool[Math.floor(Math.random() * pool.length)];
        emojiEl.textContent = pick.emoji;
        resEl.textContent = pick.title;
        subEl.textContent = 'shuffling…';
        ticks += 1;
        if (ticks >= totalTicks) {
          clearInterval(spinTimer);
          spinTimer = null;
          lastWinner = pick;
          stageEl.classList.remove('spinning');
          stageEl.classList.add('winner');
          subEl.textContent = pick.sub || '';
          spinBtn.disabled = false;
          spinBtn.textContent = '🎲 Spin Again';
          pinBtn.classList.remove('hidden');
          launchConfetti();
          socket.emit('roulette:announce', { mode, result: pick.title });
        }
      }, 85);
    });

    pinBtn.addEventListener('click', () => {
      if (!lastWinner) return;
      socket.emit('sticky:add', {
        x: Math.round(280 + Math.random() * 720),
        y: Math.round(160 + Math.random() * 340),
        text: `${lastWinner.emoji} ${mode === 'doodle' ? 'Doodle Prompt:' : 'Next Plan:'}\n${lastWinner.title}`,
        color: mode === 'doodle' ? 'lavender' : 'peach',
      });
      closeModal();
      activeTab = 'board';
      applyLayout();
      showToast('Pinned to your whiteboard!', '📝');
    });
  });
}

document.getElementById('roulette-btn')?.addEventListener('click', () => {
  openRouletteModal(activeTab === 'board' ? 'doodle' : 'date');
});

document.getElementById('reaction-bar')?.addEventListener('click', (e) => {
  const btn = e.target.closest('.react-btn');
  if (!btn) return;
  socket.emit('reaction:send', { emoji: btn.dataset.emoji });
});

// ---- Presence ----
function renderPresence(list) {
  const members = Array.isArray(list) ? list : [];
  presenceAvatars.innerHTML = '';
  members.slice(0, 6).forEach((m) => {
    const chip = document.createElement('div');
    chip.className = 'presence-chip';
    chip.style.background = (m.color || '#e07a5f') + '38';
    chip.title = `${m.name} (online · viewing ${m.tab || 'todos'})`;
    chip.textContent = m.emoji || '🧸';
    presenceAvatars.appendChild(chip);
  });
  presenceCount.textContent = members.length ? `${members.length} online` : '';
}

// ---- Socket Listeners ----
socket.on('connect', () => {
  connDot.classList.remove('offline');
  connDot.textContent = 'Live';
  socket.emit('room:join', {
    roomId,
    token: getRoomToken(roomId),
    identity,
    tab: activeTab,
  });
});

socket.on('disconnect', () => {
  connDot.classList.add('offline');
  connDot.textContent = 'Reconnecting…';
});

socket.on('room:state', (room) => {
  applyRoomMeta(room);
  currentCountdown = room.countdown || null;
  currentPlaces = Array.isArray(room.places) ? room.places : [];
  renderCountdown();
  todosMod.setData(room.todos);
  placesMod.setData(currentPlaces);
  notesMod.setData(room.notes);
  boardMod.setData(room.board, { canUndo: room.canUndo, canRedo: room.canRedo });
  showOnly(roomShell);
  applyLayout();

  if (new URLSearchParams(window.location.search).get('new') === '1') {
    window.history.replaceState({}, '', `/room/${roomId}`);
    openShareModal(true);
  }
});

socket.on('room:meta-updated', (meta) => {
  applyRoomMeta(meta);
});

socket.on('room:locked', (meta) => {
  showPinGate(meta);
});

socket.on('room:pin-changed', ({ meta }) => {
  setRoomToken(roomId, null);
  showToast('Room PIN was changed by a friend — please re-enter it', '🔒');
  showPinGate(meta);
});

socket.on('room:not-found', () => showOnly(notFoundView));
socket.on('room:deleted', () => {
  setRoomToken(roomId, null);
  closeModal();
  showOnly(deletedView);
  showToast('This room was deleted', '🗑️');
});
socket.on('room:presence', renderPresence);
socket.on('room:toast', ({ text, emoji }) => showToast(text, emoji));
socket.on('countdown:updated', (cd) => {
  currentCountdown = cd;
  renderCountdown();
});
socket.on('todos:updated', (todos) => todosMod.setData(todos));
socket.on('places:updated', (places) => {
  currentPlaces = Array.isArray(places) ? places : [];
  placesMod.setData(currentPlaces);
});
socket.on('notes:updated', (notes) => notesMod.setData(notes));
socket.on('reaction:burst', ({ emoji, fromName, label }) => {
  spawnFloatingReaction(emoji || '💖');
  if (fromName) showToast(`${fromName} ${label || 'sent love'}!`, emoji || '💖', 2400);
});

// ---- PIN Gate Flow ----
function showPinGate(meta) {
  if (meta) {
    document.body.dataset.theme = meta.theme || 'cream';
    document.getElementById('pin-room-title').textContent = `${meta.emoji || '🔒'} ${meta.title || 'Private Room'}`;
  }
  showOnly(pinGateView);
  const input = document.getElementById('pin-unlock-input');
  input.value = '';
  setTimeout(() => input.focus(), 60);
}

document.getElementById('pin-unlock-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const errEl = document.getElementById('pin-unlock-error');
  errEl.classList.add('hidden');
  const pin = document.getElementById('pin-unlock-input').value.trim();

  try {
    const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/unlock`, {
      method: 'POST',
      headers: userAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ pin }),
    });
    const data = await res.json();
    if (!res.ok) {
      errEl.textContent = data.error || 'Incorrect PIN.';
      errEl.classList.remove('hidden');
      return;
    }
    setRoomToken(roomId, data.token);
    if (!socket.connected) socket.connect();
    else {
      socket.emit('room:join', {
        roomId,
        token: data.token,
        identity,
        tab: activeTab,
      });
    }
  } catch (_) {
    errEl.textContent = 'Network error — please try again.';
    errEl.classList.remove('hidden');
  }
});

// ---- Boot ----
async function init() {
  if (!roomId) {
    showOnly(notFoundView);
    return;
  }
  try {
    const token = getRoomToken(roomId);
    const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}`, {
      headers: userAuthHeaders(token ? { 'x-room-token': token } : {}),
    });
    if (res.status === 404) {
      showOnly(notFoundView);
      return;
    }
    const data = await res.json();
    if (data.locked) {
      showPinGate(data.meta);
      return;
    }
    socket.connect();
  } catch (_) {
    showOnly(notFoundView);
  }
}

init();
