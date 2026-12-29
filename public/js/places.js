import { escapeHtml, safeHttpUrl } from './common.js';

const PLACE_CATS = {
  cafe: { icon: '☕', label: 'Café' },
  travel: { icon: '✈️', label: 'Travel' },
  food: { icon: '🍜', label: 'Food' },
  activity: { icon: '🎡', label: 'Activity' },
  movie: { icon: '🎬', label: 'Movie/Show' },
  shopping: { icon: '🛍️', label: 'Shopping' },
};

const PLACE_STATUS = {
  dreaming: '💭 Dreaming',
  planned: '🗓️ Planned',
  visited: '✅ Visited!',
};

export function createPlacesModule(container, socket, { getIdentity, onCountChange, openModal, closeModal, onOpenRoulette }) {
  let places = [];
  let statusFilter = 'all';
  let catFilter = 'all';
  let sortMode = 'newest'; // newest | votes

  container.innerHTML = `
    <div class="panel-head">
      <div>
        <h2>Places We Wanna Visit</h2>
        <p class="hint" style="margin:2px 0 0;">Pin cafés, road trips, concerts, movies — vote with hearts on what to do next!</p>
      </div>
      <div style="display:flex; gap:8px; flex-wrap:wrap;">
        <button id="spin-place-btn" type="button" class="btn btn-soft btn-sm">🎰 Spin a Plan!</button>
        <button id="add-place-btn" type="button" class="btn btn-primary btn-sm">+ Pin a Place</button>
      </div>
    </div>

    <div class="filter-row">
      <div class="chip-group" id="place-status-filters">
        <button type="button" class="chip active" data-status="all">All</button>
        <button type="button" class="chip" data-status="dreaming">💭 Dreaming</button>
        <button type="button" class="chip" data-status="planned">🗓️ Planned</button>
        <button type="button" class="chip" data-status="visited">✅ Visited</button>
      </div>
      <div style="display:flex; gap:6px; flex-wrap:wrap;">
        <select id="place-cat-filter" class="select" style="width:auto; padding:4px 9px; font-size:0.78rem;">
          <option value="all">All vibes</option>
          ${Object.entries(PLACE_CATS).map(([k, v]) => `<option value="${k}">${v.icon} ${v.label}</option>`).join('')}
        </select>
        <select id="place-sort" class="select" style="width:auto; padding:4px 9px; font-size:0.78rem;">
          <option value="newest">Newest first</option>
          <option value="votes">Most loved ♥</option>
        </select>
      </div>
    </div>

    <div id="places-grid" class="places-grid"></div>
  `;

  const gridEl = container.querySelector('#places-grid');

  container.querySelector('#add-place-btn').addEventListener('click', () => openPlaceModal(null));
  container.querySelector('#spin-place-btn')?.addEventListener('click', () => onOpenRoulette?.('date'));

  container.querySelector('#place-status-filters').addEventListener('click', (e) => {
    const btn = e.target.closest('.chip');
    if (!btn) return;
    statusFilter = btn.dataset.status;
    container.querySelectorAll('#place-status-filters .chip').forEach((c) => c.classList.toggle('active', c === btn));
    render();
  });

  container.querySelector('#place-cat-filter').addEventListener('change', (e) => {
    catFilter = e.target.value;
    render();
  });

  container.querySelector('#place-sort').addEventListener('change', (e) => {
    sortMode = e.target.value;
    render();
  });

  function openPlaceModal(existing) {
    const p = existing || { name: '', location: '', category: 'cafe', status: 'dreaming', note: '', url: '' };
    openModal(`
      <div class="modal-head">
        <h3>${existing ? 'Edit Place' : 'Pin a Place to Visit 📍'}</h3>
        <button type="button" class="icon-action" data-close>✕</button>
      </div>
      <form id="place-form" class="form-stack">
        <div class="field">
          <label>Place / idea name</label>
          <input name="name" class="input" type="text" maxlength="90" required placeholder="e.g. Third Wave Coffee, Goa Beach Sunset..." value="${escapeHtml(p.name)}" />
        </div>
        <div class="field">
          <label>Neighborhood / City (optional)</label>
          <input name="location" class="input" type="text" maxlength="120" placeholder="e.g. Indiranagar, North Goa..." value="${escapeHtml(p.location || '')}" />
        </div>
        <div class="form-row-2">
          <div class="field">
            <label>Category</label>
            <select name="category" class="select">
              ${Object.entries(PLACE_CATS).map(([k, v]) =>
                `<option value="${k}" ${p.category === k ? 'selected' : ''}>${v.icon} ${v.label}</option>`
              ).join('')}
            </select>
          </div>
          <div class="field">
            <label>Status</label>
            <select name="status" class="select">
              ${Object.entries(PLACE_STATUS).map(([k, lbl]) =>
                `<option value="${k}" ${p.status === k ? 'selected' : ''}>${lbl}</option>`
              ).join('')}
            </select>
          </div>
        </div>
        <div class="field">
          <label>Vibe / notes (optional)</label>
          <textarea name="note" class="textarea" maxlength="300" placeholder="Try the iced tiramisu latte & sit by the window!">${escapeHtml(p.note || '')}</textarea>
        </div>
        <div class="field">
          <label>Google Maps / Reel / Link (optional)</label>
          <input name="url" class="input" type="url" maxlength="500" placeholder="https://..." value="${escapeHtml(p.url || '')}" />
        </div>
        <div class="modal-actions">
          <button type="button" class="btn btn-outline btn-sm" data-close>Cancel</button>
          <button type="submit" class="btn btn-primary btn-sm">${existing ? 'Save' : 'Pin Place'}</button>
        </div>
      </form>
    `, (modalEl) => {
      modalEl.querySelector('#place-form').addEventListener('submit', (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const payload = {
          name: fd.get('name'),
          location: fd.get('location'),
          category: fd.get('category'),
          status: fd.get('status'),
          note: fd.get('note'),
          url: fd.get('url'),
        };
        if (existing) socket.emit('place:update', { id: existing.id, ...payload });
        else socket.emit('place:add', payload);
        closeModal();
      });
    });
  }

  function render() {
    onCountChange?.(places.length);
    const myId = getIdentity().clientId;

    let visible = places.filter((p) => {
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      if (catFilter !== 'all' && p.category !== catFilter) return false;
      return true;
    });

    if (sortMode === 'votes') {
      visible = [...visible].sort((a, b) => (b.votes?.length || 0) - (a.votes?.length || 0));
    }

    gridEl.innerHTML = '';
    if (!visible.length) {
      gridEl.innerHTML = `
        <div class="empty-state" style="grid-column: 1 / -1;">
          <div class="es-emoji">🗺️</div>
          <p>${places.length === 0 ? 'Your bucket list is empty — pin your first dream spot!' : 'No places match this filter yet.'}</p>
        </div>
      `;
      return;
    }

    const tapeClasses = ['', 'blush', 'sage', 'sky'];
    visible.forEach((p, idx) => {
      const cat = PLACE_CATS[p.category] || PLACE_CATS.travel;
      const votes = Array.isArray(p.votes) ? p.votes : [];
      const voted = votes.includes(myId);
      const link = safeHttpUrl(p.url);

      const card = document.createElement('article');
      card.className = 'place-card' + (p.status === 'visited' ? ' visited' : '');
      card.innerHTML = `
        <div class="tape ${tapeClasses[idx % tapeClasses.length]}" style="width:66px; height:18px; top:-9px;"></div>
        <div class="place-top">
          <div style="display:flex; gap:10px; align-items:flex-start; min-width:0;">
            <div class="place-cat-icon">${cat.icon}</div>
            <div style="min-width:0;">
              <h3 class="place-title">${escapeHtml(p.name)}</h3>
              ${p.location ? `<p class="place-loc">📍 ${escapeHtml(p.location)}</p>` : ''}
            </div>
          </div>
          <div style="display:flex; gap:2px;">
            <button type="button" class="icon-action edit" title="Edit">✏️</button>
            <button type="button" class="icon-action del" title="Delete">🗑️</button>
          </div>
        </div>
        ${p.note ? `<div class="place-note">${escapeHtml(p.note)}</div>` : ''}
        <div style="display:flex; align-items:center; justify-content:space-between; gap:6px; flex-wrap:wrap; margin-top:2px;">
          <span class="tag">${escapeHtml(p.addedBy?.emoji || '✨')} ${escapeHtml(p.addedBy?.name || 'Friend')}</span>
          ${link ? `<a href="${escapeHtml(link)}" target="_blank" rel="noopener noreferrer" class="tag" style="background:var(--sky-soft); color:#32688a;">Open Link ↗</a>` : ''}
        </div>
        <div class="place-footer">
          <button type="button" class="vote-btn ${voted ? 'voted' : ''}" title="I wanna go!">
            ${voted ? '❤️' : '🤍'} <span>${votes.length}</span>
          </button>
          <select class="status-select ${escapeHtml(p.status)}" aria-label="Visit status">
            <option value="dreaming" ${p.status === 'dreaming' ? 'selected' : ''}>💭 Dreaming</option>
            <option value="planned" ${p.status === 'planned' ? 'selected' : ''}>🗓️ Planned</option>
            <option value="visited" ${p.status === 'visited' ? 'selected' : ''}>✅ Visited!</option>
          </select>
        </div>
      `;

      card.querySelector('.vote-btn').addEventListener('click', () => socket.emit('place:vote', { id: p.id }));
      card.querySelector('.status-select').addEventListener('change', (e) => {
        socket.emit('place:update', { id: p.id, status: e.target.value });
      });
      card.querySelector('.edit').addEventListener('click', () => openPlaceModal(p));
      card.querySelector('.del').addEventListener('click', () => socket.emit('place:delete', { id: p.id }));

      gridEl.appendChild(card);
    });
  }

  return {
    setData(next) {
      places = Array.isArray(next) ? next : [];
      render();
    },
  };
}
