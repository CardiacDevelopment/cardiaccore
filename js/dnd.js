// Drag and drop between days and status lists (and from search results).
// Drop zones carry data-drop="d:YYYY-MM-DD" or "s:<Status>"; each holds a
// .list whose order the drop rewrites.

let dragId = null;
let zone = null;
const marker = document.createElement('li');
marker.className = 'drop-marker';
marker.setAttribute('aria-hidden', 'true');

export const isDragging = () => dragId !== null;

function setZone(next) {
  if (zone === next) return;
  zone?.classList.remove('drop-target');
  zone = next;
  zone?.classList.add('drop-target');
}

function placeMarker(list, y) {
  const items = [...list.children].filter(c => c.classList.contains('task') && !c.classList.contains('dragging'));
  const before = items.find(it => {
    const r = it.getBoundingClientRect();
    return y < r.top + r.height / 2;
  });
  if (before) {
    if (marker.nextElementSibling !== before) list.insertBefore(marker, before);
  } else if (list.lastElementChild !== marker) {
    list.appendChild(marker);
  }
}

function finish() {
  marker.remove();
  setZone(null);
  document.querySelectorAll('.task.dragging').forEach(el => el.classList.remove('dragging'));
  document.body.classList.remove('is-dragging');
  dragId = null;
}

// onDrop(id, zoneKey, orderedIds) runs after a drop; onEnd after any drag.
export function initDnd({ onDrop, onEnd }) {
  document.addEventListener('dragstart', e => {
    const li = e.target.closest?.('.task');
    if (!li || li.classList.contains('editing')) return;
    dragId = li.dataset.id;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', li.querySelector('.t')?.textContent || '');
    const id = dragId;
    requestAnimationFrame(() => { if (dragId === id) li.classList.add('dragging'); });
    document.body.classList.add('is-dragging');
  });

  document.addEventListener('dragover', e => {
    if (dragId === null) return;
    const z = e.target.closest?.('[data-drop]');
    setZone(z);
    if (!z) {
      marker.remove();
      return;
    }
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    placeMarker(z.querySelector('.list'), e.clientY);
  });

  document.addEventListener('drop', e => {
    if (dragId === null) return;
    const z = e.target.closest?.('[data-drop]');
    if (!z) return;
    e.preventDefault();
    const list = z.querySelector('.list');
    const id = dragId;
    const ids = [];
    let placed = false;
    for (const c of list.children) {
      if (c === marker) {
        ids.push(id);
        placed = true;
      } else if (c.classList.contains('task') && c.dataset.id !== id) {
        ids.push(c.dataset.id);
      }
    }
    if (!placed) ids.push(id);
    const key = z.dataset.drop;
    finish();
    onDrop(id, key, ids);
  });

  document.addEventListener('dragend', () => {
    finish();
    onEnd();
  });
}
