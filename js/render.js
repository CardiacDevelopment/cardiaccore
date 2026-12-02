// Draws the day columns and the status lists. Column elements and their add
// inputs are created once and reused, so typing is never interrupted by a
// redraw; only the list contents change, and only when their HTML changes.

import { tasksForDay, tasksForStatus, isOpen } from './store.js';
import { addDays, dateLabel, weekday, shortDate, dayOf, formatTime, diffDays } from './dates.js';
import { eventsForDay, eventColor, eventCalendarName } from './calendar.js';
import { LIST_STATUSES } from './tasks.js';
import { escapeHtml } from './html.js';

function setHtml(el, html) {
  if (el._html === html) return;
  el.innerHTML = html;
  el._html = html;
}

// Force the next render to rebuild a list (after an inline edit, say).
export function invalidate(list) {
  if (list) list._html = null;
}

function taskHtml(t, tag = '') {
  const done = !isOpen(t);
  return `<li class="task${done ? ' done' : ''}" data-id="${escapeHtml(t.id)}" draggable="true" tabindex="0">`
    + (done ? '<span class="sr">Done: </span>' : '')
    + `<span class="t">${escapeHtml(t.text || 'Untitled')}</span>${tag}`
    + '<button type="button" class="del" data-action="delete" tabindex="-1" aria-label="Delete" title="Delete">×</button></li>';
}

function eventHtml(ev, day) {
  const url = /^https?:\/\//i.test(ev.url || '') ? ev.url : '';
  const multi = ev.allDay && ev.endDate && ev.endDate !== ev.date
    ? `<span class="ev-span">${diffDays(ev.date, day) + 1}/${diffDays(ev.date, ev.endDate) + 1}</span>` : '';
  const title = eventCalendarName(ev) + (ev.location ? ` · ${ev.location}` : '');
  return `<li class="event${ev.allDay ? ' all-day' : ''}"${url ? ` data-url="${escapeHtml(url)}" tabindex="0"` : ''} title="${escapeHtml(title)}">`
    + `<span class="dot" style="background:${eventColor(ev)}"></span>`
    + (ev.allDay ? '' : `<span class="ev-time">${escapeHtml(formatTime(ev.start))}</span>`)
    + `<span class="ev-title">${escapeHtml(ev.title || 'Busy')}</span>${multi}</li>`;
}

function makeColumn() {
  const col = document.createElement('section');
  col.className = 'col';
  col.innerHTML = `
    <header class="col-head"><div class="col-date"></div><h2 class="col-day"></h2></header>
    <ul class="events"></ul>
    <ul class="list"></ul>
    <input class="add" type="text" autocomplete="off" maxlength="2000" enterkeyhint="done" placeholder="Add a to-do">
    <div class="filler" data-action="focus-add" aria-hidden="true"></div>`;
  return col;
}

function fillColumn(col, day, todayStr, showCompleted) {
  const key = `d:${day}`;
  const add = col.querySelector('.add');
  const past = day < todayStr;
  if (col.dataset.key !== key) {
    col.dataset.key = key;
    add.value = '';
    add.dataset.day = day;
    add.setAttribute('aria-label', `Add a to-do for ${weekday(day).toLowerCase()}, ${dateLabel(day).toLowerCase()}`);
  }
  // Past days show what was done there; nothing can be added or dropped.
  if (past) delete col.dataset.drop;
  else col.dataset.drop = key;
  col.classList.toggle('today', day === todayStr);
  col.classList.toggle('past', past);
  add.disabled = past;
  col.querySelector('.col-date').textContent = dateLabel(day);
  col.querySelector('.col-day').textContent = weekday(day);
  setHtml(col.querySelector('.events'), eventsForDay(day).map(ev => eventHtml(ev, day)).join(''));

  const list = col.querySelector('.list');
  if (list.querySelector('.editing')) return false;
  setHtml(list, tasksForDay(day, todayStr, { showCompleted }).map(t => {
    const d = dayOf(t.due);
    const tag = d && d < day
      ? `<span class="tag late" title="From ${escapeHtml(dateLabel(d).toLowerCase())}">${escapeHtml(shortDate(d, todayStr))}</span>`
      : '';
    return taskHtml(t, tag);
  }).join(''));
  return true;
}

// Draws `cols` visible days plus `buffer` days either side, so the row can
// slide without waiting for a redraw. `start` is the first visible day.
// Returns false if a list was left alone because it is being edited.
export function renderDays(grid, { start, cols, buffer, todayStr, showCompleted, visible }) {
  const slots = cols + buffer * 2;
  if (grid.childElementCount !== slots) {
    grid.replaceChildren(...Array.from({ length: slots }, makeColumn));
  }
  let complete = true;
  [...grid.children].forEach((col, i) => {
    if (!fillColumn(col, addDays(start, i - buffer), todayStr, showCompleted)) complete = false;
  });
  setVisible(grid, visible || { from: buffer, to: buffer + cols - 1 });
  return complete;
}

// Columns off screen take no height and can't be tabbed into, so the row is
// as tall as the busiest day you can see.
export function setVisible(grid, { from, to }) {
  [...grid.children].forEach((col, i) => {
    const off = i < from || i > to;
    if (col.classList.contains('off') === off) return;
    col.classList.toggle('off', off);
    col.inert = off;
  });
}

function makeListColumn(status) {
  const col = document.createElement('section');
  col.className = 'list-col';
  col.dataset.drop = `s:${status}`;
  col.innerHTML = `
    <h2 class="list-title">${escapeHtml(status)}</h2>
    <ul class="list"></ul>
    <input class="add" type="text" autocomplete="off" maxlength="2000" enterkeyhint="done" placeholder="Add a to-do"
      data-status="${escapeHtml(status)}" aria-label="Add a to-do to ${escapeHtml(status.toLowerCase())}">
    <div class="filler" data-action="focus-add" aria-hidden="true"></div>`;
  return col;
}

// Returns the number of tasks across the lists.
export function renderDrawer(grid, todayStr) {
  if (!grid.childElementCount) grid.replaceChildren(...LIST_STATUSES.map(makeListColumn));
  let total = 0;
  [...grid.children].forEach((col, i) => {
    const items = tasksForStatus(LIST_STATUSES[i]);
    total += items.length;
    const list = col.querySelector('.list');
    if (list.querySelector('.editing')) return;
    setHtml(list, items.map(t => {
      const d = dayOf(t.due);
      return taskHtml(t, d ? `<span class="tag">${escapeHtml(shortDate(d, todayStr))}</span>` : '');
    }).join(''));
  });
  return total;
}

export function statusText(s, demo) {
  let text;
  let warn = false;
  if (s.locked) { text = 'Locked'; warn = true; }
  else if (!s.online) { text = s.pending ? `Offline · ${s.pending} waiting` : 'Offline'; warn = true; }
  else if (s.error) { text = 'Sync problem'; warn = true; }
  else if (s.pending) text = `Saving ${s.pending}…`;
  else if (s.busy) text = 'Syncing…';
  else text = s.lastSynced ? 'Synced' : 'Not synced yet';
  const title = s.error || (s.lastSynced ? `Last synced with Notion at ${new Date(s.lastSynced).toLocaleTimeString()}` : '');
  return { text: demo ? `Demo data · ${text}` : text, warn, title };
}
