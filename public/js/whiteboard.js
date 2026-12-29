import { escapeHtml } from './common.js';

const BOARD_W = 1600;
const BOARD_H = 900;

const PEN_COLORS = ['#382c24', '#e07a5f', '#6b9e78', '#5893b8', '#8c72be', '#d97a96', '#e0a938'];
const STICKY_COLORS = [
  { id: 'butter', hex: '#fff3b0' },
  { id: 'blush', hex: '#ffd6e0' },
  { id: 'mint', hex: '#d4f0d8' },
  { id: 'sky', hex: '#d4eaf7' },
  { id: 'lavender', hex: '#e5dcf7' },
  { id: 'peach', hex: '#ffdfc8' },
];
const STICKER_PACKS = {
  bestie: { label: '💖 Bestie', items: ['💖', '🫶', '✨', '🎀', '💌', '👯', '🌈', '🦋', '🌸', '🍓', '👑', '💫'] },
  cozy: { label: '☕ Cozy', items: ['☕', '🥐', '🧋', '🕯️', '📚', '🧸', '🛋️', '🪴', '🍪', '🎧', '🌙', '☁️'] },
  trip: { label: '✈️ Trip', items: ['✈️', '🗺️', '📸', '🧳', '🏖️', '🌅', '🚗', '⛺', '🕶️', '🚂', '🌴', '🎡'] },
  food: { label: '🍕 Food', items: ['🍕', '🍜', '🍦', '🍣', '🍟', '🍩', '🥞', '🍰', '🥤', '🍿', '🍫', 'MATCHA_NONE'] },
  mood: { label: '😂 Mood', items: ['😂', '😭', '😴', '🤩', '🥰', '🫠', '🔥', '💯', '👀', '🎉', '🤭', '🥹'] },
};
// Ensure clean emoji list
STICKER_PACKS.food.items = ['🍕', '🍜', '🍦', '🍣', '🍟', '🍩', '🥞', '🍰', '🥤', '🍿', '🍫', '🧁'];
const ALL_STICKERS = Object.values(STICKER_PACKS).flatMap((p) => p.items);

export function createWhiteboardModule(container, socket, { getIdentity, showToast, openModal, closeModal, onOpenRoulette }) {
  let tool = 'pen'; // pen | highlighter | eraser | sticky | sticker
  let color = PEN_COLORS[0];
  let size = 5;
  let stickyColor = 'butter';
  let activePack = 'bestie';
  let activeSticker = STICKER_PACKS.bestie.items[0];
  let selectedStickerId = null;

  let board = { strokes: [], stickies: [], stickers: [] };
  let canUndo = false;
  let canRedo = false;

  // Live drawing state
  let isDrawing = false;
  let currentStroke = null;
  let streamBuffer = [];
  let streamTimer = null;
  let cursorEmitAt = 0;

  const remoteLiveStrokes = new Map(); // socketId -> stroke segments array
  const remoteCursors = new Map(); // socketId -> DOM element
  const stickyEls = new Map(); // stickyId -> DOM element
  const stickerEls = new Map(); // stickerId -> DOM element

  container.innerHTML = `
    <div class="board-toolbar">
      <div class="tool-group">
        <button type="button" class="tool-btn active" data-tool="pen" title="Pen">✏️ Pen</button>
        <button type="button" class="tool-btn" data-tool="highlighter" title="Highlighter">🖍️ Marker</button>
        <button type="button" class="tool-btn" data-tool="eraser" title="Eraser">🧽 Eraser</button>
        <button type="button" class="tool-btn" data-tool="sticky" title="Click board to place a sticky note">📝 Sticky</button>
        <button type="button" class="tool-btn" data-tool="sticker" title="Click board to stamp a sticker">💖 Sticker</button>
      </div>

      <div class="tool-group" id="color-controls">
        ${PEN_COLORS.map((c, i) => `<button type="button" class="color-swatch ${i === 0 ? 'active' : ''}" data-color="${c}" style="background:${c}" title="${c}"></button>`).join('')}
        <input id="custom-color" type="color" value="${color}" title="Custom color" style="width:24px; height:24px; padding:0; border:none; background:none; cursor:pointer;" />
        <div class="tool-divider"></div>
        <button type="button" class="size-btn" data-size="3" title="Fine"><span class="size-dot" style="width:4px; height:4px;"></span></button>
        <button type="button" class="size-btn active" data-size="5" title="Medium"><span class="size-dot" style="width:8px; height:8px;"></span></button>
        <button type="button" class="size-btn" data-size="11" title="Bold"><span class="size-dot" style="width:13px; height:13px;"></span></button>
      </div>

      <div class="tool-group">
        <button type="button" class="btn btn-soft btn-xs" id="board-doodle-prompt" title="Spin a cute doodle prompt">🎰 Prompt</button>
        <button type="button" class="btn btn-outline btn-xs" id="board-undo" disabled>↩ Undo</button>
        <button type="button" class="btn btn-outline btn-xs" id="board-redo" disabled>↪ Redo</button>
        <button type="button" class="btn btn-outline btn-xs" id="board-export">📷 PNG</button>
        <button type="button" class="btn btn-danger btn-xs" id="board-clear">Clear</button>
      </div>
    </div>

    <div id="sticky-tray" class="sticker-tray hidden">
      <span class="hint" style="font-weight:700; margin-right:4px;">Sticky color:</span>
      ${STICKY_COLORS.map((c, i) => `<button type="button" class="sticky-color-pick ${i === 0 ? 'active' : ''}" data-sticky-color="${c.id}" style="background:${c.hex}" title="${c.id}"></button>`).join('')}
      <span class="hint" style="margin-left:auto;">Click anywhere on the board to pin a note (drag top strip to move).</span>
    </div>

    <div id="sticker-tray" class="sticker-tray sticker-tray-packs hidden">
      <div class="sticker-pack-bar">
        <div class="sticker-pack-tabs" id="sticker-pack-tabs">
          ${Object.entries(STICKER_PACKS).map(([key, pack]) =>
            `<button type="button" class="chip ${key === 'bestie' ? 'active' : ''}" data-pack="${key}">${pack.label}</button>`
          ).join('')}
        </div>
        <button type="button" class="btn btn-primary btn-xs" id="random-sticker-btn" title="Drop a random cute sticker on the board!">🎲 Surprise Sticker</button>
      </div>
      <div class="sticker-pack-items" id="sticker-pack-items"></div>
      <span class="hint">Click the board to stamp • click any placed sticker to resize, tilt, or remove!</span>
    </div>

    <div class="board-frame">
      <div id="board-stage" class="board-stage">
        <canvas id="board-canvas" class="board-canvas" width="${BOARD_W}" height="${BOARD_H}"></canvas>
        <div id="board-overlay" class="board-overlay"></div>
        <div id="cursor-layer" class="board-overlay" style="z-index:25;"></div>
      </div>
    </div>

    <div class="board-hint">
      <span>✨ Drawing, sticky notes, stickers &amp; cursors sync live with everyone in the room.</span>
      <span id="board-count-hint">0 strokes · 0 stickies</span>
    </div>
  `;

  const stage = container.querySelector('#board-stage');
  const canvas = container.querySelector('#board-canvas');
  const ctx = canvas.getContext('2d');
  const overlay = container.querySelector('#board-overlay');
  const cursorLayer = container.querySelector('#cursor-layer');
  const undoBtn = container.querySelector('#board-undo');
  const redoBtn = container.querySelector('#board-redo');
  const stickyTray = container.querySelector('#sticky-tray');
  const stickerTray = container.querySelector('#sticker-tray');
  const countHint = container.querySelector('#board-count-hint');

  // ---- Drawing helpers ----
  function updateMetaUI() {
    undoBtn.disabled = !canUndo;
    redoBtn.disabled = !canRedo;
    countHint.textContent = `${board.strokes.length} strokes · ${board.stickies.length} stickies · ${board.stickers.length} stickers`;
  }

  function applyStrokeStyle(targetCtx, s) {
    targetCtx.lineCap = 'round';
    targetCtx.lineJoin = 'round';
    if (s.tool === 'eraser') {
      targetCtx.globalCompositeOperation = 'destination-out';
      targetCtx.globalAlpha = 1;
      targetCtx.strokeStyle = 'rgba(0,0,0,1)';
      targetCtx.lineWidth = s.size * 3.4;
    } else if (s.tool === 'highlighter') {
      targetCtx.globalCompositeOperation = 'source-over';
      targetCtx.globalAlpha = 0.34;
      targetCtx.strokeStyle = s.color;
      targetCtx.lineWidth = s.size * 3.2;
    } else {
      targetCtx.globalCompositeOperation = 'source-over';
      targetCtx.globalAlpha = 1;
      targetCtx.strokeStyle = s.color;
      targetCtx.lineWidth = s.size;
    }
  }

  function drawStrokePath(targetCtx, s) {
    const pts = s.points;
    if (!pts || !pts.length) return;
    targetCtx.save();
    applyStrokeStyle(targetCtx, s);
    targetCtx.beginPath();
    if (pts.length === 1) {
      targetCtx.arc(pts[0].x, pts[0].y, Math.max(1, targetCtx.lineWidth / 2), 0, Math.PI * 2);
      targetCtx.fillStyle = s.tool === 'eraser' ? '#000' : s.color;
      targetCtx.fill();
    } else {
      targetCtx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length - 1; i++) {
        const mx = (pts[i].x + pts[i + 1].x) / 2;
        const my = (pts[i].y + pts[i + 1].y) / 2;
        targetCtx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
      }
      const last = pts[pts.length - 1];
      targetCtx.lineTo(last.x, last.y);
      targetCtx.stroke();
    }
    targetCtx.restore();
  }

  function redrawCanvas() {
    ctx.clearRect(0, 0, BOARD_W, BOARD_H);
    for (const s of board.strokes) {
      drawStrokePath(ctx, s);
    }
    for (const live of remoteLiveStrokes.values()) {
      if (live && live.points.length) drawStrokePath(ctx, live);
    }
    if (currentStroke && currentStroke.points.length) {
      drawStrokePath(ctx, currentStroke);
    }
  }

  function clientToBoard(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return { x: 0, y: 0 };
    return {
      x: Math.max(0, Math.min(BOARD_W, ((clientX - rect.left) / rect.width) * BOARD_W)),
      y: Math.max(0, Math.min(BOARD_H, ((clientY - rect.top) / rect.height) * BOARD_H)),
    };
  }

  function updateCursorStyle() {
    if (tool === 'sticky' || tool === 'sticker') canvas.style.cursor = 'copy';
    else if (tool === 'eraser') canvas.style.cursor = 'cell';
    else canvas.style.cursor = 'crosshair';
  }

  // ---- Toolbar wiring ----
  container.querySelectorAll('.tool-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      tool = btn.dataset.tool;
      container.querySelectorAll('.tool-btn').forEach((b) => b.classList.toggle('active', b === btn));
      stickyTray.classList.toggle('hidden', tool !== 'sticky');
      stickerTray.classList.toggle('hidden', tool !== 'sticker');
      updateCursorStyle();
    });
  });

  container.querySelectorAll('.color-swatch').forEach((sw) => {
    sw.addEventListener('click', () => {
      color = sw.dataset.color;
      container.querySelector('#custom-color').value = color;
      container.querySelectorAll('.color-swatch').forEach((b) => b.classList.toggle('active', b === sw));
      if (tool === 'eraser' || tool === 'sticky' || tool === 'sticker') {
        tool = 'pen';
        container.querySelectorAll('.tool-btn').forEach((b) => b.classList.toggle('active', b.dataset.tool === 'pen'));
        stickyTray.classList.add('hidden');
        stickerTray.classList.add('hidden');
        updateCursorStyle();
      }
    });
  });

  container.querySelector('#custom-color').addEventListener('input', (e) => {
    color = e.target.value;
    container.querySelectorAll('.color-swatch').forEach((b) => b.classList.remove('active'));
  });

  container.querySelectorAll('.size-btn').forEach((sb) => {
    sb.addEventListener('click', () => {
      size = Number(sb.dataset.size) || 5;
      container.querySelectorAll('.size-btn').forEach((b) => b.classList.toggle('active', b === sb));
    });
  });

  container.querySelectorAll('.sticky-color-pick').forEach((sp) => {
    sp.addEventListener('click', () => {
      stickyColor = sp.dataset.stickyColor;
      container.querySelectorAll('.sticky-color-pick').forEach((b) => b.classList.toggle('active', b === sp));
    });
  });

  const packItemsEl = container.querySelector('#sticker-pack-items');
  function renderStickerPack() {
    const items = STICKER_PACKS[activePack]?.items || STICKER_PACKS.bestie.items;
    packItemsEl.innerHTML = '';
    items.forEach((em) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sticker-choice' + (em === activeSticker ? ' active' : '');
      btn.textContent = em;
      btn.addEventListener('click', () => {
        activeSticker = em;
        packItemsEl.querySelectorAll('.sticker-choice').forEach((b) => b.classList.toggle('active', b === btn));
      });
      packItemsEl.appendChild(btn);
    });
  }
  renderStickerPack();

  container.querySelector('#sticker-pack-tabs').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-pack]');
    if (!btn) return;
    activePack = btn.dataset.pack;
    activeSticker = STICKER_PACKS[activePack].items[0];
    container.querySelectorAll('#sticker-pack-tabs .chip').forEach((c) => c.classList.toggle('active', c === btn));
    renderStickerPack();
  });

  container.querySelector('#random-sticker-btn').addEventListener('click', () => {
    const emoji = ALL_STICKERS[Math.floor(Math.random() * ALL_STICKERS.length)];
    const x = Math.round(180 + Math.random() * (BOARD_W - 360));
    const y = Math.round(140 + Math.random() * (BOARD_H - 280));
    const scale = Math.round((0.95 + Math.random() * 0.75) * 100) / 100;
    socket.emit('sticker:add', { x, y, emoji, scale });
    showToast?.(`Dropped a surprise ${emoji}!`, '🎲');
  });

  container.querySelector('#board-doodle-prompt')?.addEventListener('click', () => {
    onOpenRoulette?.('doodle');
  });

  undoBtn.addEventListener('click', () => socket.emit('board:undo'));
  redoBtn.addEventListener('click', () => socket.emit('board:redo'));

  // Keyboard shortcuts (Ctrl/Cmd+Z undo, Ctrl/Cmd+Y or Cmd+Shift+Z redo) when board is visible
  document.addEventListener('keydown', (e) => {
    if (container.classList.contains('hidden')) return;
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    const mod = e.ctrlKey || e.metaKey;
    if (!mod) return;
    if (e.key.toLowerCase() === 'z' && !e.shiftKey) {
      e.preventDefault();
      if (canUndo) socket.emit('board:undo');
    } else if (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey)) {
      e.preventDefault();
      if (canRedo) socket.emit('board:redo');
    }
  });

  container.querySelector('#board-clear').addEventListener('click', () => {
    openModal(`
      <div class="modal-head">
        <h3>Clear the Whiteboard?</h3>
        <button type="button" class="icon-action" data-close>✕</button>
      </div>
      <p class="card-sub" style="margin-bottom:14px;">This clears the board for everyone in the room.</p>
      <div class="form-stack" style="gap:9px;">
        <button type="button" class="btn btn-outline" id="clr-strokes-only">Clear drawings only (keep stickies)</button>
        <button type="button" class="btn btn-danger" id="clr-everything">Clear everything (drawings + stickies + stickers)</button>
        <button type="button" class="btn btn-outline btn-sm" data-close>Cancel</button>
      </div>
    `, (modalEl) => {
      modalEl.querySelector('#clr-strokes-only').addEventListener('click', () => {
        socket.emit('board:clear', { includeStickies: false, includeStickers: false });
        closeModal();
      });
      modalEl.querySelector('#clr-everything').addEventListener('click', () => {
        socket.emit('board:clear', { includeStickies: true, includeStickers: true });
        closeModal();
      });
    });
  });

  // Export clean PNG snapshot (paper bg + dots + strokes + sticky notes + stickers)
  container.querySelector('#board-export').addEventListener('click', () => {
    const out = document.createElement('canvas');
    out.width = BOARD_W;
    out.height = BOARD_H;
    const octx = out.getContext('2d');

    octx.fillStyle = '#fffdf8';
    octx.fillRect(0, 0, BOARD_W, BOARD_H);
    octx.fillStyle = '#e7daca';
    for (let x = 24; x < BOARD_W; x += 24) {
      for (let y = 24; y < BOARD_H; y += 24) {
        octx.beginPath();
        octx.arc(x, y, 1.3, 0, Math.PI * 2);
        octx.fill();
      }
    }
    octx.drawImage(canvas, 0, 0);

    const stickyHex = Object.fromEntries(STICKY_COLORS.map((c) => [c.id, c.hex]));
    for (const s of board.stickies) {
      octx.save();
      octx.translate(s.x + (s.width || 230) / 2, s.y + 70);
      octx.rotate(((s.rotation || 0) * Math.PI) / 180);
      octx.fillStyle = stickyHex[s.color] || '#fff3b0';
      octx.shadowColor = 'rgba(0,0,0,0.16)';
      octx.shadowBlur = 12;
      octx.fillRect(-(s.width || 230) / 2, -70, s.width || 230, 140);
      octx.shadowBlur = 0;
      octx.fillStyle = '#3a2d24';
      octx.font = 'bold 22px Caveat, cursive, sans-serif';
      const lines = (s.text || '').split('\n');
      lines.slice(0, 5).forEach((ln, i) => {
        octx.fillText(ln.slice(0, 32), -(s.width || 230) / 2 + 12, -32 + i * 26);
      });
      octx.restore();
    }

    for (const st of board.stickers) {
      octx.save();
      octx.translate(st.x, st.y);
      octx.rotate(((st.rotation || 0) * Math.PI) / 180);
      octx.font = `${Math.round(42 * (st.scale || 1.15))}px sans-serif`;
      octx.textAlign = 'center';
      octx.textBaseline = 'middle';
      octx.fillText(st.emoji, 0, 0);
      octx.restore();
    }

    const link = document.createElement('a');
    link.download = 'bestienook-whiteboard.png';
    link.href = out.toDataURL('image/png');
    link.click();
    showToast?.('Saved whiteboard as PNG!', '📷');
  });

  // ---- Canvas Pointer Events ----
  function emitCursor(pt, drawing) {
    const now = performance.now();
    if (now - cursorEmitAt < 34) return;
    cursorEmitAt = now;
    socket.emit('cursor:move', { x: pt.x, y: pt.y, drawing });
  }

  function flushStream() {
    if (!currentStroke || streamBuffer.length < 2) return;
    socket.emit('board:stroke-stream', {
      strokeId: currentStroke.id,
      tool: currentStroke.tool,
      color: currentStroke.color,
      size: currentStroke.size,
      points: streamBuffer,
    });
    streamBuffer = [streamBuffer[streamBuffer.length - 1]];
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const pt = clientToBoard(e.clientX, e.clientY);

    if (tool === 'sticky') {
      socket.emit('sticky:add', {
        x: Math.max(12, Math.min(BOARD_W - 240, pt.x - 105)),
        y: Math.max(12, Math.min(BOARD_H - 160, pt.y - 40)),
        text: '',
        color: stickyColor,
      });
      return;
    }

    if (tool === 'sticker') {
      socket.emit('sticker:add', {
        x: pt.x,
        y: pt.y,
        emoji: activeSticker,
      });
      return;
    }

    canvas.setPointerCapture(e.pointerId);
    isDrawing = true;
    currentStroke = {
      id: 's_' + Math.random().toString(36).slice(2, 10),
      tool,
      color,
      size,
      points: [pt],
    };
    streamBuffer = [pt];
    redrawCanvas();
    emitCursor(pt, true);
    if (streamTimer) clearInterval(streamTimer);
    streamTimer = setInterval(flushStream, 45);
  });

  canvas.addEventListener('pointermove', (e) => {
    const pt = clientToBoard(e.clientX, e.clientY);
    emitCursor(pt, isDrawing);
    if (!isDrawing || !currentStroke) return;
    const last = currentStroke.points[currentStroke.points.length - 1];
    const dist = Math.hypot(pt.x - last.x, pt.y - last.y);
    if (dist < 1.5) return;
    currentStroke.points.push(pt);
    streamBuffer.push(pt);
    redrawCanvas();
  });

  function finishStroke(e) {
    if (!isDrawing || !currentStroke) return;
    if (streamTimer) {
      clearInterval(streamTimer);
      streamTimer = null;
    }
    isDrawing = false;
    try { canvas.releasePointerCapture(e.pointerId); } catch (_) {}
    const finished = currentStroke;
    currentStroke = null;
    streamBuffer = [];
    // Optimistically keep visible until server broadcasts stroke-added
    board.strokes.push(finished);
    redrawCanvas();
    socket.emit('board:stroke-add', finished);
  }

  canvas.addEventListener('pointerup', finishStroke);
  canvas.addEventListener('pointercancel', finishStroke);
  stage.addEventListener('pointerleave', () => {
    socket.emit('cursor:leave');
  });

  // ---- Sticky Notes Rendering & Dragging ----
  function positionElByBoardCoords(el, x, y) {
    el.style.left = `${(x / BOARD_W) * 100}%`;
    el.style.top = `${(y / BOARD_H) * 100}%`;
  }

  function createStickyEl(s) {
    const el = document.createElement('div');
    el.className = `sticky-note color-${escapeHtml(s.color || 'butter')}`;
    el.dataset.id = s.id;
    el.style.width = `${((s.width || 230) / BOARD_W) * 100}%`;
    el.style.transform = `rotate(${s.rotation || 0}deg)`;
    positionElByBoardCoords(el, s.x, s.y);

    el.innerHTML = `
      <div class="sticky-handle">
        <span class="sticky-author">${escapeHtml(s.author?.emoji || '📝')} ${escapeHtml(s.author?.name || '')}</span>
        <button type="button" class="sticky-del" title="Remove note">×</button>
      </div>
      <textarea class="sticky-text" maxlength="400" placeholder="Write a note…"></textarea>
    `;

    const textarea = el.querySelector('.sticky-text');
    textarea.value = s.text || '';

    let textTimer = null;
    textarea.addEventListener('input', () => {
      s.text = textarea.value;
      if (textTimer) clearTimeout(textTimer);
      textTimer = setTimeout(() => {
        socket.emit('sticky:update', { id: s.id, text: textarea.value });
      }, 180);
    });

    el.querySelector('.sticky-del').addEventListener('click', (e) => {
      e.stopPropagation();
      socket.emit('sticky:delete', { id: s.id });
    });

    // Drag sticky by its top strip
    const handle = el.querySelector('.sticky-handle');
    let dragging = false;
    let offsetX = 0;
    let offsetY = 0;
    let lastEmit = 0;

    handle.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.sticky-del')) return;
      dragging = true;
      handle.setPointerCapture(e.pointerId);
      const pt = clientToBoard(e.clientX, e.clientY);
      offsetX = pt.x - s.x;
      offsetY = pt.y - s.y;
      el.style.zIndex = 20;
    });
    handle.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const pt = clientToBoard(e.clientX, e.clientY);
      s.x = Math.max(0, Math.min(BOARD_W - 140, pt.x - offsetX));
      s.y = Math.max(0, Math.min(BOARD_H - 90, pt.y - offsetY));
      positionElByBoardCoords(el, s.x, s.y);
      const now = performance.now();
      if (now - lastEmit > 45) {
        lastEmit = now;
        socket.emit('sticky:update', { id: s.id, x: s.x, y: s.y });
      }
    });
    const endDrag = () => {
      if (!dragging) return;
      dragging = false;
      el.style.zIndex = '';
      socket.emit('sticky:update', { id: s.id, x: s.x, y: s.y });
    };
    handle.addEventListener('pointerup', endDrag);
    handle.addEventListener('pointercancel', endDrag);

    return el;
  }

  function applyStickerTransform(el, st) {
    el.style.transform = `translate(-50%, -50%) rotate(${st.rotation || 0}deg) scale(${st.scale || 1.15})`;
  }

  function clearSelectedSticker() {
    selectedStickerId = null;
    overlay.querySelectorAll('.board-sticker.selected').forEach((n) => n.classList.remove('selected'));
  }

  stage.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('.board-sticker')) clearSelectedSticker();
  });

  function createStickerEl(st) {
    const el = document.createElement('div');
    el.className = 'board-sticker';
    el.dataset.id = st.id;
    applyStickerTransform(el, st);
    positionElByBoardCoords(el, st.x, st.y);

    const glyph = document.createElement('span');
    glyph.textContent = st.emoji;

    const controls = document.createElement('div');
    controls.className = 'sticker-controls';
    controls.innerHTML = `
      <button type="button" data-act="smaller" title="Smaller">−</button>
      <button type="button" data-act="bigger" title="Bigger">+</button>
      <button type="button" data-act="rotate" title="Rotate">↻</button>
      <button type="button" data-act="del" class="del" title="Remove">×</button>
    `;
    controls.addEventListener('pointerdown', (e) => e.stopPropagation());
    controls.addEventListener('click', (e) => {
      e.stopPropagation();
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (!act) return;
      if (act === 'del') {
        socket.emit('sticker:delete', { id: st.id });
        return;
      }
      if (act === 'smaller') {
        st.scale = Math.max(0.55, Math.round(((st.scale || 1.15) - 0.2) * 100) / 100);
      } else if (act === 'bigger') {
        st.scale = Math.min(2.8, Math.round(((st.scale || 1.15) + 0.2) * 100) / 100);
      } else if (act === 'rotate') {
        st.rotation = Math.round(((st.rotation || 0) + 15) % 360);
      }
      applyStickerTransform(el, st);
      socket.emit('sticker:update', { id: st.id, scale: st.scale, rotation: st.rotation });
    });

    el.append(glyph, controls);

    let dragging = false;
    let lastEmit = 0;
    el.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.sticker-controls')) return;
      e.stopPropagation();
      clearSelectedSticker();
      selectedStickerId = st.id;
      el.classList.add('selected');
      dragging = true;
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const pt = clientToBoard(e.clientX, e.clientY);
      st.x = pt.x;
      st.y = pt.y;
      positionElByBoardCoords(el, st.x, st.y);
      const now = performance.now();
      if (now - lastEmit > 45) {
        lastEmit = now;
        socket.emit('sticker:update', { id: st.id, x: st.x, y: st.y });
      }
    });
    const end = () => {
      if (!dragging) return;
      dragging = false;
      socket.emit('sticker:update', { id: st.id, x: st.x, y: st.y });
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);

    return el;
  }

  function renderOverlay() {
    // Sync stickies
    const stickyIds = new Set(board.stickies.map((s) => s.id));
    for (const [id, el] of stickyEls) {
      if (!stickyIds.has(id)) {
        el.remove();
        stickyEls.delete(id);
      }
    }
    for (const s of board.stickies) {
      let el = stickyEls.get(s.id);
      if (!el) {
        el = createStickyEl(s);
        stickyEls.set(s.id, el);
        overlay.appendChild(el);
      } else {
        positionElByBoardCoords(el, s.x, s.y);
        const ta = el.querySelector('.sticky-text');
        if (document.activeElement !== ta && ta.value !== (s.text || '')) {
          ta.value = s.text || '';
        }
      }
    }

    // Sync stickers
    const stickerIds = new Set(board.stickers.map((s) => s.id));
    for (const [id, el] of stickerEls) {
      if (!stickerIds.has(id)) {
        el.remove();
        stickerEls.delete(id);
      }
    }
    for (const st of board.stickers) {
      let el = stickerEls.get(st.id);
      if (!el) {
        el = createStickerEl(st);
        stickerEls.set(st.id, el);
        overlay.appendChild(el);
      } else {
        positionElByBoardCoords(el, st.x, st.y);
        applyStickerTransform(el, st);
      }
      el.classList.toggle('selected', st.id === selectedStickerId);
    }
  }

  // ---- Remote Live Cursors ----
  function updateRemoteCursor(payload) {
    if (!payload || !payload.socketId) return;
    let el = remoteCursors.get(payload.socketId);
    if (!el) {
      el = document.createElement('div');
      el.className = 'live-cursor';
      el.innerHTML = `
        <svg width="18" height="20" viewBox="0 0 18 20" fill="none" style="filter:drop-shadow(0 2px 3px rgba(0,0,0,0.25));">
          <path d="M2 2L15 9.5L8.2 11.4L5.6 18L2 2Z" fill="${escapeHtml(payload.color || '#e07a5f')}" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/>
        </svg>
        <div class="cursor-pill" style="background:${escapeHtml(payload.color || '#e07a5f')}">
          <span>${escapeHtml(payload.emoji || '✨')}</span>
          <span>${escapeHtml(payload.name || 'Friend')}</span>
        </div>
      `;
      remoteCursors.set(payload.socketId, el);
      cursorLayer.appendChild(el);
    }
    el.style.left = `${(payload.x / BOARD_W) * 100}%`;
    el.style.top = `${(payload.y / BOARD_H) * 100}%`;
    el.style.transform = payload.drawing ? 'translate(-3px, -3px) scale(0.92)' : 'translate(-3px, -3px)';
  }

  function removeRemoteCursor(socketId) {
    const el = remoteCursors.get(socketId);
    if (el) {
      el.remove();
      remoteCursors.delete(socketId);
    }
    remoteLiveStrokes.delete(socketId);
  }

  // ---- Socket Event Listeners ----
  socket.on('board:stroke-stream', (payload) => {
    if (!payload || !payload.socketId) return;
    let live = remoteLiveStrokes.get(payload.socketId);
    if (!live || live.id !== payload.strokeId) {
      live = { id: payload.strokeId, tool: payload.tool, color: payload.color, size: payload.size, points: [] };
      remoteLiveStrokes.set(payload.socketId, live);
    }
    live.points.push(...payload.points);
    if (live.points.length > 2000) live.points = live.points.slice(-2000);
    redrawCanvas();
  });

  socket.on('board:stroke-added', ({ stroke, canUndo: u, canRedo: r }) => {
    if (!stroke) return;
    // Clear matching live preview for all sockets
    for (const [sid, live] of remoteLiveStrokes) {
      if (live.id === stroke.id) remoteLiveStrokes.delete(sid);
    }
    const existingIdx = board.strokes.findIndex((s) => s.id === stroke.id);
    if (existingIdx !== -1) board.strokes[existingIdx] = stroke;
    else board.strokes.push(stroke);
    canUndo = Boolean(u);
    canRedo = Boolean(r);
    redrawCanvas();
    updateMetaUI();
  });

  socket.on('board:sync', ({ board: nextBoard, canUndo: u, canRedo: r }) => {
    board = nextBoard || { strokes: [], stickies: [], stickers: [] };
    canUndo = Boolean(u);
    canRedo = Boolean(r);
    redrawCanvas();
    renderOverlay();
    updateMetaUI();
  });

  socket.on('sticky:added', (s) => {
    if (!s || board.stickies.some((i) => i.id === s.id)) return;
    board.stickies.push(s);
    renderOverlay();
    updateMetaUI();
  });
  socket.on('sticky:updated', (s) => {
    const idx = board.stickies.findIndex((i) => i.id === s.id);
    if (idx === -1) return;
    board.stickies[idx] = s;
    renderOverlay();
  });
  socket.on('sticky:deleted', ({ id }) => {
    board.stickies = board.stickies.filter((i) => i.id !== id);
    renderOverlay();
    updateMetaUI();
  });

  socket.on('sticker:added', (st) => {
    if (!st || board.stickers.some((i) => i.id === st.id)) return;
    board.stickers.push(st);
    renderOverlay();
    updateMetaUI();
  });
  socket.on('sticker:updated', (st) => {
    const idx = board.stickers.findIndex((i) => i.id === st.id);
    if (idx === -1) return;
    board.stickers[idx] = st;
    renderOverlay();
  });
  socket.on('sticker:deleted', ({ id }) => {
    board.stickers = board.stickers.filter((i) => i.id !== id);
    renderOverlay();
    updateMetaUI();
  });

  socket.on('cursor:move', updateRemoteCursor);
  socket.on('cursor:remove', ({ socketId }) => removeRemoteCursor(socketId));

  return {
    setData(nextBoard, { canUndo: u = false, canRedo: r = false } = {}) {
      board = nextBoard && typeof nextBoard === 'object'
        ? {
            strokes: Array.isArray(nextBoard.strokes) ? [...nextBoard.strokes] : [],
            stickies: Array.isArray(nextBoard.stickies) ? [...nextBoard.stickies] : [],
            stickers: Array.isArray(nextBoard.stickers) ? [...nextBoard.stickers] : [],
          }
        : { strokes: [], stickies: [], stickers: [] };
      canUndo = Boolean(u);
      canRedo = Boolean(r);
      redrawCanvas();
      renderOverlay();
      updateMetaUI();
    },
    redraw() {
      redrawCanvas();
    },
  };
}
