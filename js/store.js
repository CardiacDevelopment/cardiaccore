// App state: tasks, manual order and change notification, saved to
// localStorage. Demo mode (?mock=1) uses its own storage prefix so sample
// data can never mix with real tasks or be pushed to Notion.

import { dayOf, addDays } from './dates.js';

const params = new URLSearchParams(globalThis.location?.search || '');
export const MOCK = params.has('mock');
const PREFIX = MOCK ? 'cc2mock.' : 'cc2.';

function local() {
  try { return globalThis.localStorage || null; } catch { return null; }
}

export const storage = {
  key: k => PREFIX + k,
  get(k, fallback) {
    try {
      const raw = local()?.getItem(PREFIX + k);
      return raw == null ? fallback : JSON.parse(raw);
    } catch {
      return fallback;
    }
  },
  set(k, value) {
    try {
      local()?.setItem(PREFIX + k, JSON.stringify(value));
    } catch (err) {
      console.warn(`Could not save ${k}:`, err);
    }
  },
  remove(k) {
    try { local()?.removeItem(PREFIX + k); } catch { /* storage unavailable */ }
  },
};

// Task: { id, notionId, text, status, due: {start, end, tz} | null, created,
//         prevStatus?, prevDue?, stampedDay?, ackAt? }
// `id` never changes: it is the Notion id for tasks that came from Notion and
// a local id for tasks created here, which keep it after Notion assigns one.
export const state = { tasks: [], order: {} };

export function loadState() {
  const tasks = storage.get('tasks', []);
  state.tasks = Array.isArray(tasks) ? tasks.filter(t => t && t.id && typeof t.text === 'string') : [];
  const order = storage.get('order', {});
  state.order = order && typeof order === 'object' && !Array.isArray(order) ? order : {};
}

export const saveTasks = () => storage.set('tasks', state.tasks);
export const saveOrder = () => storage.set('order', state.order);

export function getTask(id) {
  return state.tasks.find(t => t.id === id) || null;
}

export function newId() {
  const c = globalThis.crypto;
  return 'l_' + (c?.randomUUID ? c.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
}

// Change notification, batched to one call per animation frame. Frames pause
// while the window is hidden, so a timer makes sure the redraw still happens.
const listeners = new Set();
let queued = false;
export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export function changed() {
  if (queued) return;
  queued = true;
  const run = () => {
    if (!queued) return;
    queued = false;
    listeners.forEach(fn => fn());
  };
  if (globalThis.requestAnimationFrame) {
    globalThis.requestAnimationFrame(run);
    setTimeout(run, 100);
  } else {
    queueMicrotask(run);
  }
}

// ── Manual order ─────────────────────────────────────────────
// Kept on this device only (Notion has no order field). Keys are
// 'd:YYYY-MM-DD' for a day and 's:<Status>' for a status list.

export function setOrder(key, ids) {
  state.order[key] = ids;
  saveOrder();
}

// Remove an id from every key starting with `prefix` except `keep`.
export function dropFromOrder(id, prefix = '', keep = null) {
  for (const key of Object.keys(state.order)) {
    if (key === keep || !key.startsWith(prefix)) continue;
    const i = state.order[key].indexOf(id);
    if (i >= 0) state.order[key].splice(i, 1);
  }
  saveOrder();
}

// Forget ids that no longer exist and days more than 30 days back.
export function pruneOrder(todayStr) {
  const ids = new Set(state.tasks.map(t => t.id));
  const oldest = addDays(todayStr, -30);
  for (const key of Object.keys(state.order)) {
    if (key.startsWith('d:') && key.slice(2) < oldest) {
      delete state.order[key];
      continue;
    }
    state.order[key] = (state.order[key] || []).filter(id => ids.has(id));
    if (!state.order[key].length) delete state.order[key];
  }
  saveOrder();
}

function position(key, id) {
  const i = (state.order[key] || []).indexOf(id);
  return i < 0 ? Infinity : i;
}

function byPosition(key, fallback) {
  return (a, b) => {
    const pa = position(key, a.id);
    const pb = position(key, b.id);
    if (pa !== pb) return pa === Infinity ? 1 : pb === Infinity ? -1 : pa - pb;
    return fallback(a, b);
  };
}

const byCreated = (a, b) => String(a.created || '').localeCompare(String(b.created || ''));

// ── Selectors ────────────────────────────────────────────────

export const isOpen = t => t.status !== 'Done';

// What a day column shows. Open tasks from past days are shown under today
// (without changing their date in Notion); past days keep only what was done.
export function tasksForDay(day, todayStr, { showCompleted = true } = {}) {
  const items = state.tasks.filter(t => {
    const d = dayOf(t.due);
    if (!d) return false;
    if (!showCompleted && !isOpen(t)) return false;
    if (day === todayStr) return d === day || (d < day && isOpen(t));
    if (day < todayStr) return d === day && !isOpen(t);
    return d === day;
  });
  const fallback = (a, b) => {
    const da = dayOf(a.due);
    const db = dayOf(b.due);
    if (da !== db) return da < db ? -1 : 1;
    return byPosition('d:' + da, byCreated)(a, b);
  };
  return items.sort(byPosition('d:' + day, fallback));
}

export function tasksForStatus(status) {
  return state.tasks
    .filter(t => t.status === status)
    .sort(byPosition('s:' + status, byCreated));
}

// The day a task currently shows under: past open tasks show under today.
export function shownDay(t, todayStr) {
  const d = dayOf(t.due);
  return d && d < todayStr && isOpen(t) ? todayStr : d;
}
