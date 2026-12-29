import { timeAgo } from './common.js';

export function createNotesModule(container, socket) {
  let saveTimer = null;
  let lastMeta = null;

  container.innerHTML = `
    <div class="panel-head">
      <div>
        <h2>Shared Notebook</h2>
        <p class="hint" style="margin:2px 0 0;">Itineraries, playlists, packing lists, budgets, or inside jokes — auto-saves for everyone.</p>
      </div>
      <span id="notes-status" class="tag">Ready</span>
    </div>
    <textarea id="notes-pad" class="lined-pad" placeholder="Start writing your shared notes here…"></textarea>
  `;

  const pad = container.querySelector('#notes-pad');
  const statusEl = container.querySelector('#notes-status');

  function updateStatus(prefix) {
    if (prefix) {
      statusEl.textContent = prefix;
      return;
    }
    if (lastMeta?.updatedBy?.name) {
      statusEl.textContent = `${lastMeta.updatedBy.emoji || '✨'} ${lastMeta.updatedBy.name} · ${timeAgo(lastMeta.updatedAt)}`;
    } else {
      statusEl.textContent = 'Synced';
    }
  }

  pad.addEventListener('input', () => {
    statusEl.textContent = 'Saving…';
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      socket.emit('notes:update', { text: pad.value });
      statusEl.textContent = 'Saved ✓';
    }, 350);
  });

  return {
    setData(notes) {
      if (!notes) return;
      lastMeta = notes;
      const isFocused = document.activeElement === pad;
      if (!isFocused || pad.value === '') {
        pad.value = notes.text || '';
      } else if (notes.text !== pad.value) {
        // Preserve cursor position nicely when remote friend edits while typing
        const start = pad.selectionStart;
        const end = pad.selectionEnd;
        pad.value = notes.text || '';
        try { pad.setSelectionRange(start, end); } catch (_) {}
      }
      updateStatus();
    },
  };
}
