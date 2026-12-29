import { escapeHtml, showToast, copyToClipboard, timeAgo, ROOM_EMOJIS } from './common.js';

const TOKEN_KEY = 'bn_admin_token';
const loginView = document.getElementById('admin-login-view');
const appView = document.getElementById('admin-app');
const modalRoot = document.getElementById('modal-root');

let adminToken = '';
try { adminToken = sessionStorage.getItem(TOKEN_KEY) || localStorage.getItem(TOKEN_KEY) || ''; } catch (_) {}

let allRooms = [];
let currentFilter = 'all';
let searchTerm = '';
let currentPublicUrl = window.location.origin;

function saveToken(token) {
  adminToken = token || '';
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else { localStorage.removeItem(TOKEN_KEY); sessionStorage.removeItem(TOKEN_KEY); }
  } catch (_) {}
}

function adminFetch(url, opts = {}) {
  return fetch(url, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      ...(opts.headers || {}),
      'x-admin-token': adminToken,
    },
  });
}

function formatBytes(b) {
  if (!b || b < 1024) return `${b || 0} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / (1024 * 1024)).toFixed(2)} MB`;
}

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

function showLogin() {
  appView.classList.add('hidden');
  loginView.classList.remove('hidden');
  setTimeout(() => document.getElementById('admin-pass-input')?.focus(), 50);
}

function showApp() {
  loginView.classList.add('hidden');
  appView.classList.remove('hidden');
}

async function loadOverview() {
  const res = await adminFetch('/api/admin/overview');
  if (res.status === 401) {
    saveToken('');
    showLogin();
    return;
  }
  const data = await res.json();
  const s = data.stats;
  currentPublicUrl = s.publicUrl || window.location.origin;

  document.getElementById('st-rooms').textContent = String(s.totalRooms);
  const usersEl = document.getElementById('st-users');
  if (usersEl) usersEl.textContent = String(s.totalUsers || 0);
  document.getElementById('st-online').textContent = String(s.totalOnline);
  document.getElementById('st-locked').textContent = String(s.lockedRooms);
  document.getElementById('st-todos').textContent = String(s.totalTodos);
  document.getElementById('st-places').textContent = String(s.totalPlaces);
  document.getElementById('st-size').textContent = formatBytes(s.totalBytes);

  const notice = document.getElementById('host-notice');
  const dbBadge = s.storageMode === 'postgres'
    ? '🗄️ <strong>PostgreSQL connected</strong> — rooms are saved permanently!'
    : '⚠️ <strong>Local JSON storage</strong> — on Render free tier, add <code>DATABASE_URL</code> (Supabase Postgres) so rooms never wipe on sleep/redeploy.';
  if (s.isLocal) {
    const wifiText = s.lanUrls?.length
      ? ` Same Wi-Fi link: <strong>${escapeHtml(s.lanUrls[0])}</strong>.`
      : '';
    notice.innerHTML = `
      <div>
        <strong>Running locally right now.</strong> Share links use <code>localhost</code> until deployed.${wifiText}
        <br/>${dbBadge}
      </div>
      <span class="hint">Storage: <code>${escapeHtml(s.dataDir)}</code></span>
    `;
    notice.classList.remove('hidden');
  } else {
    notice.innerHTML = `
      <div>
        <strong>🌐 Live online!</strong> Share base URL: <strong>${escapeHtml(s.publicUrl)}</strong>
        <br/>${dbBadge}
      </div>
      <span class="hint">Uptime: ${Math.floor(s.uptime / 60)}m</span>
    `;
    notice.classList.remove('hidden');
  }

  allRooms = data.rooms || [];
  renderRooms();
}

function renderRooms() {
  const tbody = document.getElementById('admin-rooms-body');
  const empty = document.getElementById('admin-empty');

  const visible = allRooms.filter((r) => {
    if (currentFilter === 'online' && r.onlineCount === 0) return false;
    if (currentFilter === 'locked' && !r.locked) return false;
    if (currentFilter === 'open' && r.locked) return false;
    if (searchTerm) {
      const hay = `${r.title} ${r.id}`.toLowerCase();
      if (!hay.includes(searchTerm)) return false;
    }
    return true;
  });

  tbody.innerHTML = '';
  empty.classList.toggle('hidden', visible.length > 0);

  visible.forEach((r) => {
    const tr = document.createElement('tr');
    const shareUrl = `${currentPublicUrl}/room/${r.id}`;
    tr.innerHTML = `
      <td>
        <div style="display:flex; align-items:center; gap:9px;">
          <span style="font-size:1.35rem;">${escapeHtml(r.emoji || '🏡')}</span>
          <div style="min-width:0;">
            <a href="/room/${encodeURIComponent(r.id)}" target="_blank" style="font-weight:800; color:var(--ink);">${escapeHtml(r.title)}</a>
            <div class="hint">/room/${escapeHtml(r.id)} · ${formatBytes(r.sizeBytes)}</div>
          </div>
        </div>
      </td>
      <td>
        <div style="display:flex; gap:5px; flex-wrap:wrap;">
          <span class="tag">✅ ${r.todosDone}/${r.todosTotal}</span>
          <span class="tag">📍 ${r.placesCount}</span>
          <span class="tag">🎨 ${r.strokesCount} · 📝 ${r.stickiesCount}</span>
          ${r.hasCountdown ? `<span class="tag" style="background:var(--butter-soft);">⏳</span>` : ''}
        </div>
      </td>
      <td>
        <div style="display:flex; gap:5px; flex-wrap:wrap; align-items:center;">
          ${r.onlineCount > 0
            ? `<span class="tag" style="background:var(--sage-soft); color:#2f6c41;">● ${r.onlineCount} online</span>`
            : `<span class="tag">Offline</span>`}
          ${r.locked ? `<span class="tag" style="background:var(--lavender-soft); color:#62489a;">🔒 PIN</span>` : ''}
        </div>
      </td>
      <td>
        <span class="hint" title="${escapeHtml(new Date(r.updatedAt).toLocaleString())}">${timeAgo(r.updatedAt)}</span>
      </td>
      <td>
        <div class="admin-row-actions">
          <button type="button" class="btn btn-outline btn-xs act-copy" title="Copy share link">🔗</button>
          <button type="button" class="btn btn-outline btn-xs act-edit" title="Edit room">✏️</button>
          ${r.locked ? `<button type="button" class="btn btn-outline btn-xs act-reset-pin" title="Remove forgotten PIN">🔓</button>` : ''}
          <button type="button" class="btn btn-outline btn-xs act-clear" title="Clear whiteboard">🧽</button>
          <a class="btn btn-outline btn-xs" href="/api/admin/rooms/${encodeURIComponent(r.id)}/export?adminToken=${encodeURIComponent(adminToken)}" title="Backup JSON">📥</a>
          <button type="button" class="btn btn-danger btn-xs act-del" title="Delete room">🗑️</button>
        </div>
      </td>
    `;

    tr.querySelector('.act-copy').addEventListener('click', async () => {
      const ok = await copyToClipboard(shareUrl);
      showToast(ok ? `Copied ${shareUrl}` : 'Could not copy link', '🔗');
    });

    tr.querySelector('.act-edit').addEventListener('click', () => openEditModal(r));

    tr.querySelector('.act-reset-pin')?.addEventListener('click', () => {
      openModal(`
        <div class="modal-head">
          <h3>Remove PIN Lock?</h3>
          <button type="button" class="icon-action" data-close>✕</button>
        </div>
        <p class="card-sub">This removes the PIN on <strong>${escapeHtml(r.title)}</strong> so anyone with the link can enter again.</p>
        <div class="modal-actions">
          <button type="button" class="btn btn-outline btn-sm" data-close>Cancel</button>
          <button type="button" class="btn btn-primary btn-sm" id="confirm-reset-pin">Remove PIN 🔓</button>
        </div>
      `, (card) => {
        card.querySelector('#confirm-reset-pin').addEventListener('click', async () => {
          const res = await adminFetch(`/api/admin/rooms/${encodeURIComponent(r.id)}/reset-pin`, { method: 'POST' });
          closeModal();
          if (res.ok) { showToast('PIN removed!', '🔓'); loadOverview(); }
        });
      });
    });

    tr.querySelector('.act-clear').addEventListener('click', () => {
      openModal(`
        <div class="modal-head">
          <h3>Clear Whiteboard for "${escapeHtml(r.title)}"?</h3>
          <button type="button" class="icon-action" data-close>✕</button>
        </div>
        <div class="form-stack">
          <button type="button" class="btn btn-outline" id="adm-clr-draw">Clear drawings only</button>
          <button type="button" class="btn btn-danger" id="adm-clr-all">Clear drawings, stickies &amp; stickers</button>
          <button type="button" class="btn btn-outline btn-sm" data-close>Cancel</button>
        </div>
      `, (card) => {
        card.querySelector('#adm-clr-draw').addEventListener('click', async () => {
          await adminFetch(`/api/admin/rooms/${encodeURIComponent(r.id)}/clear-board`, { method: 'POST', body: JSON.stringify({}) });
          closeModal(); showToast('Drawings cleared', '🧽'); loadOverview();
        });
        card.querySelector('#adm-clr-all').addEventListener('click', async () => {
          await adminFetch(`/api/admin/rooms/${encodeURIComponent(r.id)}/clear-board`, {
            method: 'POST',
            body: JSON.stringify({ includeStickies: true, includeStickers: true }),
          });
          closeModal(); showToast('Whiteboard wiped', '🧽'); loadOverview();
        });
      });
    });

    tr.querySelector('.act-del').addEventListener('click', () => {
      openModal(`
        <div class="modal-head">
          <h3>Delete Room Permanently?</h3>
          <button type="button" class="icon-action" data-close>✕</button>
        </div>
        <p class="card-sub">
          Are you sure you want to delete <strong>${escapeHtml(r.emoji)} ${escapeHtml(r.title)}</strong> (<code>/room/${escapeHtml(r.id)}</code>)?
          <br/>This deletes all tasks, places, notes, and whiteboard data forever.
        </p>
        <div class="modal-actions">
          <button type="button" class="btn btn-outline btn-sm" data-close>Cancel</button>
          <button type="button" class="btn btn-danger btn-sm" id="confirm-del-room">Yes, Delete Room</button>
        </div>
      `, (card) => {
        card.querySelector('#confirm-del-room').addEventListener('click', async () => {
          const res = await adminFetch(`/api/admin/rooms/${encodeURIComponent(r.id)}`, { method: 'DELETE' });
          closeModal();
          if (res.ok) {
            showToast(`Deleted "${r.title}"`, '🗑️');
            loadOverview();
          } else {
            showToast('Could not delete room', '⚠️');
          }
        });
      });
    });

    tbody.appendChild(tr);
  });
}

function openEditModal(r) {
  let chosenEmoji = r.emoji || '🏡';
  openModal(`
    <div class="modal-head">
      <h3>Edit Room</h3>
      <button type="button" class="icon-action" data-close>✕</button>
    </div>
    <form id="adm-edit-form" class="form-stack">
      <div class="field">
        <label>Title</label>
        <input name="title" class="input" maxlength="60" required value="${escapeHtml(r.title)}" />
      </div>
      <div class="field">
        <label>Icon</label>
        <div class="emoji-picker-row" id="adm-emojis">
          ${ROOM_EMOJIS.map((em) => `<button type="button" class="emoji-opt ${em === chosenEmoji ? 'active' : ''}" data-em="${em}">${em}</button>`).join('')}
        </div>
      </div>
      <div class="field">
        <label>Theme</label>
        <select name="theme" class="select">
          ${['cream', 'peach', 'sage', 'lavender', 'sky'].map((t) => `<option value="${t}" ${r.theme === t ? 'selected' : ''}>${t[0].toUpperCase() + t.slice(1)}</option>`).join('')}
        </select>
      </div>
      <div class="modal-actions">
        <button type="button" class="btn btn-outline btn-sm" data-close>Cancel</button>
        <button type="submit" class="btn btn-primary btn-sm">Save</button>
      </div>
    </form>
  `, (card) => {
    card.querySelectorAll('#adm-emojis .emoji-opt').forEach((b) => {
      b.addEventListener('click', () => {
        chosenEmoji = b.dataset.em;
        card.querySelectorAll('#adm-emojis .emoji-opt').forEach((x) => x.classList.toggle('active', x === b));
      });
    });
    card.querySelector('#adm-edit-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const res = await adminFetch(`/api/admin/rooms/${encodeURIComponent(r.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ title: fd.get('title'), emoji: chosenEmoji, theme: fd.get('theme') }),
      });
      closeModal();
      if (res.ok) { showToast('Room updated!', '✨'); loadOverview(); }
    });
  });
}

// Create room from admin
document.getElementById('admin-new-room-btn').addEventListener('click', () => {
  openModal(`
    <div class="modal-head">
      <h3>Create New Room ✨</h3>
      <button type="button" class="icon-action" data-close>✕</button>
    </div>
    <form id="adm-new-form" class="form-stack">
      <div class="field">
        <label>Room name</label>
        <input name="title" class="input" maxlength="60" required placeholder="e.g. Manali Trip" />
      </div>
      <div class="form-row-2">
        <div class="field">
          <label>Custom code (optional)</label>
          <input name="slug" class="input" maxlength="40" placeholder="e.g. cutiee" />
        </div>
        <div class="field">
          <label>Optional PIN</label>
          <input name="pin" class="input" type="password" maxlength="12" placeholder="4–12 chars" />
        </div>
      </div>
      <div id="adm-new-err" class="error-msg hidden"></div>
      <div class="modal-actions">
        <button type="button" class="btn btn-outline btn-sm" data-close>Cancel</button>
        <button type="submit" class="btn btn-primary btn-sm">Create</button>
      </div>
    </form>
  `, (card) => {
    card.querySelector('#adm-new-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const err = card.querySelector('#adm-new-err');
      err.classList.add('hidden');
      const res = await fetch('/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: fd.get('title'),
          slug: fd.get('slug'),
          pin: fd.get('pin'),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        err.textContent = data.error || 'Could not create room.';
        err.classList.remove('hidden');
        return;
      }
      closeModal();
      showToast(`Created /room/${data.room.id}`, '🎉');
      loadOverview();
    });
  });
});

// Filters, search, refresh, logout
document.getElementById('admin-filters').addEventListener('click', (e) => {
  const btn = e.target.closest('.chip');
  if (!btn) return;
  currentFilter = btn.dataset.filter;
  document.querySelectorAll('#admin-filters .chip').forEach((c) => c.classList.toggle('active', c === btn));
  renderRooms();
});
document.getElementById('admin-search').addEventListener('input', (e) => {
  searchTerm = e.target.value.trim().toLowerCase();
  renderRooms();
});
document.getElementById('admin-refresh-btn').addEventListener('click', () => {
  loadOverview();
  showToast('Refreshed!', '↻');
});
document.getElementById('admin-logout-btn').addEventListener('click', () => {
  saveToken('');
  showLogin();
});

// Cleanup inactive rooms
const cleanupResult = document.getElementById('cleanup-result');
document.getElementById('cleanup-preview-btn').addEventListener('click', async () => {
  const days = Number(document.getElementById('cleanup-days').value) || 30;
  const res = await adminFetch('/api/admin/cleanup', {
    method: 'POST',
    body: JSON.stringify({ days, dryRun: true }),
  });
  if (!res.ok) return;
  const data = await res.json();
  cleanupResult.textContent = data.count
    ? `${data.count} room(s) inactive for over ${data.days} days would be deleted.`
    : `No rooms inactive for over ${data.days} days! Everything is fresh.`;
});

document.getElementById('cleanup-run-btn').addEventListener('click', () => {
  const days = Number(document.getElementById('cleanup-days').value) || 30;
  openModal(`
    <div class="modal-head">
      <h3>Delete Inactive Rooms?</h3>
      <button type="button" class="icon-action" data-close>✕</button>
    </div>
    <p class="card-sub">All offline rooms last updated more than <strong>${days} days ago</strong> will be permanently deleted.</p>
    <div class="modal-actions">
      <button type="button" class="btn btn-outline btn-sm" data-close>Cancel</button>
      <button type="button" class="btn btn-danger btn-sm" id="confirm-cleanup">Delete Old Rooms</button>
    </div>
  `, (card) => {
    card.querySelector('#confirm-cleanup').addEventListener('click', async () => {
      const res = await adminFetch('/api/admin/cleanup', {
        method: 'POST',
        body: JSON.stringify({ days, dryRun: false }),
      });
      closeModal();
      if (res.ok) {
        const data = await res.json();
        cleanupResult.textContent = `Deleted ${data.count} inactive room(s).`;
        showToast(`Cleaned up ${data.count} room(s)`, '🧹');
        loadOverview();
      }
    });
  });
});

// Login form
document.getElementById('admin-login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const errEl = document.getElementById('admin-login-err');
  errEl.classList.add('hidden');
  const password = document.getElementById('admin-pass-input').value.trim();

  try {
    const res = await fetch('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    });
    const data = await res.json();
    if (!res.ok) {
      errEl.textContent = data.error || 'Wrong password.';
      errEl.classList.remove('hidden');
      return;
    }
    saveToken(data.token);
    showApp();
    loadOverview();
  } catch (_) {
    errEl.textContent = 'Network error — please try again.';
    errEl.classList.remove('hidden');
  }
});

// Boot
async function boot() {
  if (!adminToken) {
    showLogin();
    return;
  }
  const res = await adminFetch('/api/admin/me');
  if (!res.ok) {
    saveToken('');
    showLogin();
    return;
  }
  showApp();
  loadOverview();
}

boot();
