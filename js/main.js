// Start-up, and the wiring between the page and the modules.

import {
  MOCK, state, storage, loadState, getTask, subscribe, changed, setOrder, dropFromOrder, pruneOrder,
  tasksForDay, isOpen, shownDay,
} from './store.js';
import { today, addDays, diffDays, isYmd } from './dates.js';
import { hasKey, setAppKey, whenLocked } from './api.js';
import { loadSync, startSync, onStatus, syncStatus, syncNow, unlock } from './sync.js';
import { addTask, editText, removeTask, toggleDone, moveToDay, setStatus, LIST_STATUSES } from './tasks.js';
import { loadCalendars, ensureEvents, calendarSettingsHtml, handleCalendarAction, addFeed } from './calendar.js';
import { prefs, setPref, applyPrefs, prefsHtml, handlePrefClick, handlePrefInput } from './prefs.js';
import { renderDays, renderDrawer, statusText, invalidate, setVisible } from './render.js';
import { createStrip } from './strip.js';
import { initDnd, isDragging } from './dnd.js';
import { searchHtml } from './search.js';
import { celebrate } from './celebrate.js';
import { fillIcons } from './icons.js';
import { control as mockControl } from './mock.js';
import { escapeHtml } from './html.js';

const $ = id => document.getElementById(id);
const els = {
  top: document.querySelector('.top'),
  foot: document.querySelector('.foot'),
  dayViewport: $('dayViewport'),
  dayGrid: $('dayGrid'),
  drawerBar: document.querySelector('.drawer-bar'),
  drawer: $('drawer'),
  drawerGrid: $('drawerGrid'),
  drawerCount: $('drawerCount'),
  footCols: $('footCols'),
  syncStatus: $('syncStatus'),
  themeIcon: $('themeIcon'),
  completedBtn: $('completedBtn'),
  completedIcon: $('completedIcon'),
  prefsPanel: $('prefsPanel'),
  prefsMain: $('prefsMain'),
  prefsCalendars: $('prefsCalendars'),
  prefsSync: $('prefsSync'),
  searchPanel: $('searchPanel'),
  searchInput: $('searchInput'),
  searchResults: $('searchResults'),
  unlock: $('unlock'),
  unlockForm: $('unlockForm'),
  unlockInput: $('unlockInput'),
  unlockError: $('unlockError'),
  help: $('help'),
  jumpInput: $('jumpInput'),
  toast: $('toast'),
};

let todayStr = today();
const view = { start: todayStr, anchored: true };
let pendingRender = false;
let flashId = null;
let focusId = null;
let openPanel = null;
let lastCols = 0;
let lastError = '';

const anchorStart = () => (prefs.startOn === 'yesterday' ? addDays(todayStr, -1) : todayStr);
const colCount = () => (window.innerWidth < 760 ? 1 : prefs.cols);
// Days drawn off screen on each side, so a slide or swipe has something to show.
const bufferFor = n => Math.max(n, 3);
let strip = null;
const isTyping = el => !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);

function findTaskEl(id) {
  const sel = `.task[data-id="${CSS.escape(id)}"]`;
  return document.querySelector(`.days ${sel}, .drawer ${sel}`);
}

// ── Rendering ────────────────────────────────────────────────

function render() {
  if (isDragging()) {
    pendingRender = true;
    return;
  }
  pendingRender = false;
  if (view.anchored) view.start = anchorStart();

  const n = colCount();
  if (n !== lastCols) strip.cancel();
  lastCols = n;
  const buffer = bufferFor(n);
  const root = document.documentElement;
  root.style.setProperty('--cols', n);
  root.style.setProperty('--dcols', n === 1 ? 1 : Math.max(3, n));
  // With the lists collapsed the days fill the window between header and footer.
  document.body.classList.toggle('lists-collapsed', !prefs.drawerOpen);
  root.style.setProperty('--chrome-h', `${els.top.offsetHeight + els.drawerBar.offsetHeight + els.foot.offsetHeight}px`);

  renderDays(els.dayGrid, {
    start: view.start, cols: n, buffer, todayStr, showCompleted: prefs.showCompleted,
    visible: strip.isMoving() ? strip.visibleRange() : null,
  });
  strip.reset();
  els.drawerCount.textContent = renderDrawer(els.drawerGrid, todayStr);
  els.drawer.classList.toggle('collapsed', !prefs.drawerOpen);
  els.drawer.querySelectorAll('[data-action="toggle-drawer"]')
    .forEach(b => b.setAttribute('aria-expanded', String(prefs.drawerOpen)));

  els.footCols.querySelectorAll('[data-pref="cols"]')
    .forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.value) === prefs.cols)));
  els.themeIcon.dataset.icon = prefs.theme === 'dark' ? 'sun' : 'moon';
  els.completedIcon.dataset.icon = prefs.showCompleted ? 'eye' : 'eyeOff';
  els.completedBtn.setAttribute('aria-pressed', String(!prefs.showCompleted));
  fillIcons(document.querySelector('.foot'));

  renderStatus();
  if (openPanel === 'search') renderSearch();
  if (openPanel === 'prefs') renderPrefs();
  if (hasKey()) ensureEvents(addDays(view.start, -buffer), addDays(view.start, n - 1 + buffer));

  if (flashId) {
    const el = findTaskEl(flashId);
    if (el) {
      el.classList.add('flash');
      el.scrollIntoView({ block: 'nearest' });
      setTimeout(() => el.classList.remove('flash'), 1600);
    }
    flashId = null;
  }
  if (focusId) {
    findTaskEl(focusId)?.focus();
    focusId = null;
  }
}

function renderStatus() {
  const s = statusText(syncStatus(), MOCK);
  els.syncStatus.textContent = s.text;
  els.syncStatus.title = s.title || 'Sync now';
  els.syncStatus.classList.toggle('warn', s.warn);
}

function setPanelHtml(el, html) {
  if (el._html === html) return;
  const active = document.activeElement;
  const pref = active && el.contains(active) ? active.dataset.pref : null;
  el.innerHTML = html;
  el._html = html;
  if (pref) {
    const sel = `[data-pref="${CSS.escape(pref)}"]`;
    (el.querySelector(`${sel}[aria-pressed="true"]`) || el.querySelector(sel))?.focus();
  }
}

function syncHtml() {
  if (MOCK) {
    return `<p class="pref-note">Demo mode. Changes go to a pretend database in this browser and never reach Notion.</p>
      <div class="pref-actions">
        <button type="button" class="pref-btn" data-action="mock-offline">${mockControl.offline ? 'Go back online' : 'Simulate offline'}</button>
        <button type="button" class="pref-btn" data-action="mock-reset">Reset demo data</button>
      </div>`;
  }
  const s = statusText(syncStatus(), false);
  return `<p class="pref-note">${escapeHtml(s.title || s.text)}</p>
    <div class="pref-actions">
      <button type="button" class="pref-btn" data-action="sync">Sync now</button>
      <button type="button" class="pref-btn" data-action="change-key">Change app key</button>
      <button type="button" class="pref-btn" data-action="export">Export tasks</button>
    </div>`;
}

function renderPrefs() {
  setPanelHtml(els.prefsMain, prefsHtml());
  // Don't rebuild the calendar form while it is being typed in.
  if (!(els.prefsCalendars.contains(document.activeElement) && isTyping(document.activeElement))) {
    setPanelHtml(els.prefsCalendars, calendarSettingsHtml());
  }
  setPanelHtml(els.prefsSync, syncHtml());
}

function renderSearch() {
  setPanelHtml(els.searchResults, searchHtml(els.searchInput.value, todayStr));
}

// ── Navigation ───────────────────────────────────────────────

// Show `day` as the first column: slide there if it is close, else jump.
function showFrom(day) {
  const heading = addDays(view.start, strip.pendingDays());
  const diff = diffDays(heading, day);
  if (diff && Math.abs(strip.pendingDays() + diff) <= bufferFor(lastCols)) {
    strip.slideBy(diff);
    return;
  }
  strip.cancel();
  view.start = day;
  view.anchored = day === anchorStart();
  changed();
}

const go = n => showFrom(addDays(addDays(view.start, strip.pendingDays()), n));
const goPage = dir => go(dir * lastCols);
const goToday = () => showFrom(anchorStart());

// The strip has finished moving `days`: make that the new start.
function commitSlide(days) {
  view.start = addDays(view.start, days);
  view.anchored = view.start === anchorStart();
  render();
}

function openDatePicker() {
  const input = els.jumpInput;
  input.value = view.start;
  try {
    if (input.showPicker) {
      input.showPicker();
      return;
    }
  } catch { /* fall through */ }
  input.focus();
  input.click();
}

function revealTask(id) {
  const t = getTask(id);
  if (!t) return;
  const day = shownDay(t, todayStr);
  if (day) {
    const last = addDays(view.start, colCount() - 1);
    if (day < view.start || day > last) showFrom(day);
  } else if (LIST_STATUSES.includes(t.status) && !prefs.drawerOpen) {
    setPref('drawerOpen', true);
  }
  flashId = id;
  changed();
}

function setPanel(name) {
  openPanel = name && openPanel !== name ? name : null;
  for (const [key, el] of [['prefs', els.prefsPanel], ['search', els.searchPanel]]) {
    const on = openPanel === key;
    el.classList.toggle('open', on);
    el.inert = !on;
  }
  document.body.classList.toggle('panel-open', !!openPanel);
  if (openPanel === 'search') {
    renderSearch();
    els.searchInput.focus();
    els.searchInput.select();
  } else if (openPanel === 'prefs') {
    renderPrefs();
    els.prefsPanel.querySelector('button, input')?.focus();
  }
}

// ── Tasks ────────────────────────────────────────────────────

let clickTimer = null;

function toggleWithCelebration(id, li) {
  const nowDone = toggleDone(id);
  if (!nowDone || !prefs.celebrate) return;
  const el = li?.isConnected ? li : findTaskEl(id);
  const day = el?.closest('.col')?.dataset.key?.slice(2);
  let big = false;
  if (day) {
    const items = tasksForDay(day, todayStr, { showCompleted: true });
    big = items.length >= 2 && items.every(t => !isOpen(t));
  }
  celebrate(el, { big, accent: prefs.accent });
}

function clickTask(li, e) {
  if (li.classList.contains('result')) return;
  clearTimeout(clickTimer);
  if (e.detail > 1) return;
  const id = li.dataset.id;
  // Wait briefly so a double-click (edit) doesn't also complete the task.
  clickTimer = setTimeout(() => toggleWithCelebration(id, li), 220);
}

function startEdit(li) {
  const task = getTask(li.dataset.id);
  if (!task || li.classList.contains('editing')) return;
  const list = li.closest('.list');
  li.classList.add('editing');
  li.draggable = false;
  const input = document.createElement('input');
  input.className = 'edit';
  input.type = 'text';
  input.value = task.text;
  input.maxLength = 2000;
  input.setAttribute('aria-label', 'Edit to-do (clear the text to delete it)');
  li.querySelector('.t').replaceWith(input);
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);

  let finished = false;
  const finish = (save, keepFocus) => {
    if (finished) return;
    finished = true;
    const value = input.value;
    li.classList.remove('editing');
    invalidate(list);
    if (keepFocus && value.trim()) focusId = task.id;
    if (save) editText(task.id, value);
    changed();
  };
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      finish(true, true);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      finish(false, true);
    }
  });
  input.addEventListener('blur', () => finish(true, false));
}

function handleDrop(id, key, ids) {
  const kind = key.slice(0, 2);
  const value = key.slice(2);
  const keep = (state.order[key] || []).filter(x => !ids.includes(x));
  setOrder(key, [...ids, ...keep]);
  dropFromOrder(id, kind, key);
  if (kind === 'd:') moveToDay(id, value);
  else setStatus(id, value);
  flashId = id;
  changed();
}

function exportTasks() {
  const blob = new Blob([JSON.stringify(state.tasks, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `cardiac-tasks-${todayStr}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function resetDemo() {
  ['tasks', 'outbox', 'order', 'tombstones', 'db', 'calendars', 'gcals'].forEach(k => storage.remove(k));
  location.reload();
}

// ── Unlock, toast ────────────────────────────────────────────

function openUnlock(message) {
  if (MOCK) return;
  els.unlockError.textContent = message || '';
  if (!els.unlock.open) els.unlock.showModal();
  els.unlockInput.focus();
}

let toastTimer = null;
function toast(message) {
  els.toast.textContent = message;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { els.toast.hidden = true; }, 5000);
}

// ── Events ───────────────────────────────────────────────────

function runAction(name, el) {
  switch (name) {
    case 'today': return goToday();
    case 'jump': return openDatePicker();
    case 'search': return setPanel('search');
    case 'prefs': return setPanel('prefs');
    case 'close-panel': return setPanel(null);
    case 'sync': return syncNow();
    case 'status': return syncStatus().locked && !MOCK ? openUnlock('') : syncNow();
    case 'theme': return setPref('theme', prefs.theme === 'dark' ? 'light' : 'dark');
    case 'completed': return setPref('showCompleted', !prefs.showCompleted);
    case 'toggle-drawer': return setPref('drawerOpen', !prefs.drawerOpen);
    case 'help': return els.help.showModal();
    case 'close-help': return els.help.close();
    case 'change-key': return openUnlock('');
    case 'export': return exportTasks();
    case 'mock-reset': return resetDemo();
    case 'mock-offline':
      mockControl.offline = !mockControl.offline;
      if (!mockControl.offline) syncNow();
      return changed();
    case 'focus-add':
      return el.closest('.col, .list-col')?.querySelector('.add:not(:disabled)')?.focus();
    case 'delete': {
      const li = el.closest('.task');
      if (li) removeTask(li.dataset.id);
      return undefined;
    }
    default: return undefined;
  }
}

function onClick(e) {
  const target = e.target;
  if (!(target instanceof Element)) return;
  const pref = target.closest('[data-pref]');
  if (pref && pref.tagName === 'BUTTON') return handlePrefClick(pref);
  const cal = target.closest('button[data-cal]');
  if (cal) return handleCalendarAction(cal.dataset.cal, cal.dataset.id || '');
  const page = target.closest('[data-page]');
  if (page) return goPage(Number(page.dataset.page));
  const nav = target.closest('[data-nav]');
  if (nav) return go(Number(nav.dataset.nav));
  const action = target.closest('[data-action]');
  if (action) return runAction(action.dataset.action, action);
  const ev = target.closest('.event[data-url]');
  if (ev) return window.open(ev.dataset.url, '_blank', 'noopener');
  const result = target.closest('.result');
  if (result) return revealTask(result.dataset.id);
  const task = target.closest('.task');
  if (task && !task.classList.contains('editing')) return clickTask(task, e);
  return undefined;
}

function onAddKey(e, input) {
  if (e.key === 'Enter' && !e.isComposing) {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    addTask({ text, day: input.dataset.day || null, status: input.dataset.status || null });
    input.value = '';
  } else if (e.key === 'Escape') {
    input.value = '';
    input.blur();
  }
}

function onKey(e) {
  const t = e.target;
  if (t.classList?.contains('add')) return onAddKey(e, t);
  if (t.classList?.contains('edit')) return undefined;
  const plain = !e.metaKey && !e.ctrlKey && !e.altKey;

  if (t.classList?.contains('task') && plain) {
    const result = t.classList.contains('result');
    if (e.key === 'Enter') {
      e.preventDefault();
      return result ? revealTask(t.dataset.id) : startEdit(t);
    }
    if (e.key === ' ' && !result) {
      e.preventDefault();
      focusId = t.dataset.id;
      return toggleWithCelebration(t.dataset.id, t);
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && !result) {
      e.preventDefault();
      return removeTask(t.dataset.id);
    }
  }
  if (e.key === 'Escape' && openPanel && !document.querySelector('dialog[open]')) return setPanel(null);
  if (isTyping(t) || !plain || document.querySelector('dialog[open]')) return undefined;

  switch (e.key) {
    case 'ArrowLeft': e.preventDefault(); return e.shiftKey ? goPage(-1) : go(-1);
    case 'ArrowRight': e.preventDefault(); return e.shiftKey ? goPage(1) : go(1);
    case 't': case 'T': return goToday();
    case '/':
      e.preventDefault();
      return openPanel === 'search' ? els.searchInput.focus() : setPanel('search');
    case '?': return els.help.showModal();
    default: return undefined;
  }
}

function wire() {
  document.addEventListener('click', onClick);
  document.addEventListener('keydown', onKey);
  document.addEventListener('dblclick', e => {
    const li = e.target.closest?.('.task');
    if (!li || li.classList.contains('result') || e.target.closest('.del')) return;
    clearTimeout(clickTimer);
    startEdit(li);
  });
  document.addEventListener('change', e => {
    const t = e.target;
    if (t.matches('input[type="checkbox"][data-cal]')) handleCalendarAction(t.dataset.cal, t.dataset.id || '');
    else if (t.matches('[data-pref-input]')) handlePrefInput(t);
    else if (t === els.jumpInput && isYmd(t.value)) showFrom(t.value);
  });
  document.addEventListener('submit', e => {
    const form = e.target.closest('[data-cal-form]');
    if (!form) return;
    e.preventDefault();
    const data = new FormData(form);
    const problem = addFeed({ name: data.get('name'), url: data.get('url'), color: data.get('color') });
    if (problem) toast(problem);
    else form.reset();
  });
  els.searchInput.addEventListener('input', renderSearch);

  els.unlockForm.addEventListener('submit', e => {
    e.preventDefault();
    const key = els.unlockInput.value.trim();
    if (!key) return;
    setAppKey(key);
    els.unlockInput.value = '';
    els.unlock.close();
    unlock();
    ensureEvents(addDays(view.start, -bufferFor(lastCols)), addDays(view.start, lastCols - 1 + bufferFor(lastCols)), { force: true });
    changed();
  });
  whenLocked(() => openUnlock(hasKey() ? 'That key was not accepted. Check APP_KEY in Vercel.' : ''));

  onStatus(s => {
    renderStatus();
    if (s.error && s.error !== lastError) toast(s.error);
    lastError = s.error;
    if (openPanel === 'prefs') setPanelHtml(els.prefsSync, syncHtml());
  });

  window.addEventListener('resize', () => {
    if (colCount() !== lastCols) changed();
  });

  // A new day while the app is open.
  setInterval(() => {
    const t = today();
    if (t === todayStr) return;
    todayStr = t;
    pruneOrder(todayStr);
    changed();
  }, 30000);

  window.addEventListener('error', e => toast(`Something went wrong: ${e.message}`));
  window.addEventListener('unhandledrejection', e => {
    console.error(e.reason);
    toast(`Something went wrong: ${e.reason?.message || e.reason}`);
  });
}

function boot() {
  if (MOCK) {
    document.title = 'Cardiac (demo)';
    window.cardiac = { mock: mockControl, state };
  }
  fillIcons();
  applyPrefs();
  loadState();
  loadSync();
  loadCalendars();
  pruneOrder(todayStr);
  view.start = anchorStart();
  lastCols = colCount();
  strip = createStrip({
    viewport: els.dayViewport,
    strip: els.dayGrid,
    cols: () => lastCols,
    buffer: () => bufferFor(lastCols),
    onCommit: commitSlide,
    onMove: range => setVisible(els.dayGrid, range),
  });
  subscribe(render);
  initDnd({ onDrop: handleDrop, onEnd: () => { if (pendingRender) changed(); } });
  wire();
  render();
  if (!hasKey()) openUnlock('');
  startSync();
}

boot();
