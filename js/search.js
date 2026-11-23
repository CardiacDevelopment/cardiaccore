// Search across every task the app knows about. With an empty query it lists
// the tasks that have no date and no list (Not started or Backburner), which
// otherwise appear nowhere; they can be dragged onto a day or a list.

import { state, isOpen } from './store.js';
import { dayOf, shortDate } from './dates.js';
import { escapeHtml } from './html.js';

function highlight(text, q) {
  if (!q) return escapeHtml(text);
  const lower = text.toLowerCase();
  let out = '';
  let i = 0;
  for (let at = lower.indexOf(q); at !== -1; at = lower.indexOf(q, i)) {
    out += escapeHtml(text.slice(i, at)) + `<mark>${escapeHtml(text.slice(at, at + q.length))}</mark>`;
    i = at + q.length;
  }
  return out + escapeHtml(text.slice(i));
}

export function searchHtml(query, todayStr) {
  const q = query.trim().toLowerCase();
  let items;
  let heading;
  let hint = '';
  if (!q) {
    items = state.tasks
      .filter(t => !t.due && (t.status === 'Not started' || t.status === 'Backburner'))
      .sort((a, b) => (a.status === 'Backburner') - (b.status === 'Backburner')
        || String(b.created || '').localeCompare(String(a.created || '')));
    heading = `Not scheduled · ${items.length}`;
    hint = 'No date and not in a list. Drag one onto a day or a list.';
  } else {
    items = state.tasks
      .filter(t => (t.text || '').toLowerCase().includes(q))
      .sort((a, b) => isOpen(b) - isOpen(a)
        || (dayOf(a.due) || '9999').localeCompare(dayOf(b.due) || '9999'));
    heading = `${items.length} ${items.length === 1 ? 'match' : 'matches'}`;
  }

  const rows = items.slice(0, 300).map(t => {
    const d = dayOf(t.due);
    const meta = [d ? shortDate(d, todayStr) : '', t.status !== 'Not started' && t.status !== 'Done' ? t.status : '']
      .filter(Boolean).join(' · ');
    return `<li class="task result${isOpen(t) ? '' : ' done'}" data-id="${escapeHtml(t.id)}" draggable="true" tabindex="0">`
      + `<span class="t">${highlight(t.text || 'Untitled', q)}</span>`
      + (meta ? `<span class="tag">${escapeHtml(meta)}</span>` : '') + '</li>';
  }).join('');

  return `<p class="search-head">${escapeHtml(heading)}</p>`
    + (hint ? `<p class="pref-note">${hint}</p>` : '')
    + `<ul class="list results">${rows}</ul>`;
}
