import { escapeHtml } from './common.js';

const CATEGORY_LABELS = {
  general: '📌 General',
  packing: '🧳 Packing',
  food: '🍕 Food',
  plans: '🗓️ Plans',
  errands: '🛒 Errands',
};

const PRIORITY_LABELS = {
  chill: 'Chill',
  soon: 'Soon',
  must: 'Must do!',
};

export function createTodosModule(container, socket, { onCountChange, openModal, closeModal }) {
  let todos = [];
  let filter = 'all'; // all | active | done
  let categoryFilter = 'all';
  let searchTerm = '';
  let dragId = null;

  container.innerHTML = `
    <div class="panel-head">
      <h2>To-Do List</h2>
      <div class="progress-wrap">
        <span id="todo-progress-text">0 of 0 done</span>
        <div class="progress-bar"><div id="todo-progress-fill" class="progress-fill" style="width:0%"></div></div>
      </div>
    </div>

    <form id="todo-add-form" class="todo-add-form">
      <div class="todo-add-top">
        <input id="todo-input" class="input" type="text" maxlength="220" placeholder="Add a task (e.g. Book train tickets, bring polaroid film...)" required />
        <button type="submit" class="btn btn-primary btn-sm">+ Add</button>
      </div>
      <div class="todo-add-meta">
        <select id="todo-cat" class="select" aria-label="Category">
          <option value="general">📌 General</option>
          <option value="plans">🗓️ Plans</option>
          <option value="packing">🧳 Packing</option>
          <option value="food">🍕 Food</option>
          <option value="errands">🛒 Errands</option>
        </select>
        <select id="todo-prio" class="select" aria-label="Priority">
          <option value="chill">🟢 Chill</option>
          <option value="soon">🟡 Soon</option>
          <option value="must">🔴 Must do!</option>
        </select>
        <input id="todo-assignee" class="input" type="text" maxlength="28" placeholder="For who? (optional)" />
        <input id="todo-due" class="input" type="text" maxlength="40" placeholder="When? (e.g. Fri night)" />
      </div>
    </form>

    <div class="filter-row">
      <div class="chip-group" id="todo-status-filters">
        <button type="button" class="chip active" data-filter="all">All</button>
        <button type="button" class="chip" data-filter="active">Active</button>
        <button type="button" class="chip" data-filter="done">Done</button>
      </div>
      <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
        <select id="todo-cat-filter" class="select" style="width:auto; padding:4px 9px; font-size:0.78rem;">
          <option value="all">All tags</option>
          <option value="general">General</option>
          <option value="plans">Plans</option>
          <option value="packing">Packing</option>
          <option value="food">Food</option>
          <option value="errands">Errands</option>
        </select>
        <input id="todo-search" class="input" type="search" placeholder="Search…" style="width:130px; padding:4px 9px; font-size:0.78rem;" />
        <button id="todo-clear-done" type="button" class="btn btn-outline btn-xs">Clear done</button>
      </div>
    </div>

    <div id="todo-list" class="todo-list"></div>
  `;

  const listEl = container.querySelector('#todo-list');
  const progressText = container.querySelector('#todo-progress-text');
  const progressFill = container.querySelector('#todo-progress-fill');
  const clearDoneBtn = container.querySelector('#todo-clear-done');

  container.querySelector('#todo-add-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = container.querySelector('#todo-input');
    const text = input.value.trim();
    if (!text) return;
    socket.emit('todo:add', {
      text,
      category: container.querySelector('#todo-cat').value,
      priority: container.querySelector('#todo-prio').value,
      assignee: container.querySelector('#todo-assignee').value.trim(),
      dueNote: container.querySelector('#todo-due').value.trim(),
    });
    input.value = '';
    container.querySelector('#todo-due').value = '';
    input.focus();
  });

  container.querySelector('#todo-status-filters').addEventListener('click', (e) => {
    const btn = e.target.closest('.chip');
    if (!btn) return;
    filter = btn.dataset.filter;
    container.querySelectorAll('#todo-status-filters .chip').forEach((c) => c.classList.toggle('active', c === btn));
    render();
  });

  container.querySelector('#todo-cat-filter').addEventListener('change', (e) => {
    categoryFilter = e.target.value;
    render();
  });

  container.querySelector('#todo-search').addEventListener('input', (e) => {
    searchTerm = e.target.value.trim().toLowerCase();
    render();
  });

  clearDoneBtn.addEventListener('click', () => {
    const doneCount = todos.filter((t) => t.done).length;
    if (!doneCount) return;
    socket.emit('todo:clear-done');
  });

  function openEditTodo(todo) {
    openModal(`
      <div class="modal-head">
        <h3>Edit Task</h3>
        <button type="button" class="icon-action" data-close>✕</button>
      </div>
      <form id="edit-todo-form" class="form-stack">
        <div class="field">
          <label>Task</label>
          <input name="text" class="input" type="text" maxlength="220" required value="${escapeHtml(todo.text)}" />
        </div>
        <div class="form-row-2">
          <div class="field">
            <label>Tag</label>
            <select name="category" class="select">
              ${Object.entries(CATEGORY_LABELS).map(([k, lbl]) =>
                `<option value="${k}" ${todo.category === k ? 'selected' : ''}>${lbl}</option>`
              ).join('')}
            </select>
          </div>
          <div class="field">
            <label>Priority</label>
            <select name="priority" class="select">
              ${Object.entries(PRIORITY_LABELS).map(([k, lbl]) =>
                `<option value="${k}" ${todo.priority === k ? 'selected' : ''}>${lbl}</option>`
              ).join('')}
            </select>
          </div>
        </div>
        <div class="form-row-2">
          <div class="field">
            <label>For who?</label>
            <input name="assignee" class="input" type="text" maxlength="28" value="${escapeHtml(todo.assignee || '')}" />
          </div>
          <div class="field">
            <label>When?</label>
            <input name="dueNote" class="input" type="text" maxlength="40" value="${escapeHtml(todo.dueNote || '')}" />
          </div>
        </div>
        <div class="modal-actions">
          <button type="button" class="btn btn-outline btn-sm" data-close>Cancel</button>
          <button type="submit" class="btn btn-primary btn-sm">Save Changes</button>
        </div>
      </form>
    `, (modalEl) => {
      modalEl.querySelector('#edit-todo-form').addEventListener('submit', (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        socket.emit('todo:update', {
          id: todo.id,
          text: fd.get('text'),
          category: fd.get('category'),
          priority: fd.get('priority'),
          assignee: fd.get('assignee'),
          dueNote: fd.get('dueNote'),
        });
        closeModal();
      });
    });
  }

  function render() {
    const total = todos.length;
    const done = todos.filter((t) => t.done).length;
    const active = total - done;
    progressText.textContent = `${done} of ${total} done`;
    progressFill.style.width = total ? `${Math.round((done / total) * 100)}%` : '0%';
    clearDoneBtn.disabled = done === 0;
    onCountChange?.(active);

    const visible = todos.filter((t) => {
      if (filter === 'active' && t.done) return false;
      if (filter === 'done' && !t.done) return false;
      if (categoryFilter !== 'all' && t.category !== categoryFilter) return false;
      if (searchTerm && !t.text.toLowerCase().includes(searchTerm) && !(t.assignee || '').toLowerCase().includes(searchTerm)) {
        return false;
      }
      return true;
    });

    listEl.innerHTML = '';
    if (!visible.length) {
      listEl.innerHTML = `
        <div class="empty-state">
          <div class="es-emoji">${total === 0 ? '📝' : '✨'}</div>
          <p>${total === 0 ? 'No tasks yet — add your first plan above!' : 'Nothing matches this filter right now.'}</p>
        </div>
      `;
      return;
    }

    visible.forEach((todo) => {
      const item = document.createElement('div');
      item.className = 'todo-item' + (todo.done ? ' done' : '');
      item.draggable = true;
      item.dataset.id = todo.id;

      const byChip = todo.done && todo.doneBy
        ? `<span class="tag">${escapeHtml(todo.doneBy.emoji || '🎉')} done by ${escapeHtml(todo.doneBy.name)}</span>`
        : (todo.createdBy?.name
            ? `<span class="tag">${escapeHtml(todo.createdBy.emoji || '✨')} ${escapeHtml(todo.createdBy.name)}</span>`
            : '');

      item.innerHTML = `
        <span class="drag-handle" title="Drag to reorder">⋮⋮</span>
        <button type="button" class="todo-check" aria-label="Toggle task">${todo.done ? '✓' : ''}</button>
        <div class="todo-body">
          <div class="todo-text">${escapeHtml(todo.text)}</div>
          <div class="todo-meta">
            <span class="tag cat-${escapeHtml(todo.category)}">${escapeHtml(CATEGORY_LABELS[todo.category] || '📌 General')}</span>
            <span class="tag prio-${escapeHtml(todo.priority)}">${escapeHtml(PRIORITY_LABELS[todo.priority] || 'Chill')}</span>
            ${todo.assignee ? `<span class="tag">👤 ${escapeHtml(todo.assignee)}</span>` : ''}
            ${todo.dueNote ? `<span class="tag">🕒 ${escapeHtml(todo.dueNote)}</span>` : ''}
            ${byChip}
          </div>
        </div>
        <div class="todo-actions">
          <button type="button" class="icon-action edit" title="Edit">✏️</button>
          <button type="button" class="icon-action del" title="Delete">🗑️</button>
        </div>
      `;

      item.querySelector('.todo-check').addEventListener('click', () => socket.emit('todo:toggle', { id: todo.id }));
      item.querySelector('.edit').addEventListener('click', () => openEditTodo(todo));
      item.querySelector('.del').addEventListener('click', () => socket.emit('todo:delete', { id: todo.id }));

      // Drag and drop reorder
      item.addEventListener('dragstart', (e) => {
        dragId = todo.id;
        item.classList.add('dragging');
        e.dataTransfer.effectAllowed = 'move';
      });
      item.addEventListener('dragend', () => {
        dragId = null;
        item.classList.remove('dragging');
      });
      item.addEventListener('dragover', (e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
      });
      item.addEventListener('drop', (e) => {
        e.preventDefault();
        if (!dragId || dragId === todo.id) return;
        const order = todos.map((t) => t.id);
        const fromIdx = order.indexOf(dragId);
        const toIdx = order.indexOf(todo.id);
        if (fromIdx === -1 || toIdx === -1) return;
        order.splice(fromIdx, 1);
        order.splice(toIdx, 0, dragId);
        socket.emit('todo:reorder', { order });
      });

      listEl.appendChild(item);
    });
  }

  return {
    setData(next) {
      todos = Array.isArray(next) ? next : [];
      render();
    },
  };
}
