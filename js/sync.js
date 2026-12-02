// Two-way sync with the Notion Master Task Database.
//
// Every change is applied here first, then queued in an outbox (saved to
// localStorage) and sent to Notion in order, with backoff when the network
// or Notion is unavailable. Nothing is lost when the app is offline or closed.
//
// Pulls bring Notion's changes in, but never overwrite a field that still has
// an unsent change, never apply a pull that was read before a local edit, and
// only remove local tasks when the server says the list was complete.

import {
  state, storage, getTask, saveTasks, changed, dropFromOrder,
} from './store.js';
import { call, ApiError, hasKey } from './api.js';
import { today, addDays } from './dates.js';

const BACKOFF = [2000, 5000, 15000, 60000];
const ACK_GRACE = 30000;        // ignore remote data this soon after Notion accepted a write
const ADOPT_WINDOW = 90000;     // how far back a lost create may have landed
const TOMBSTONE_TTL = 10 * 60000;
const PULL_EVERY = 45000;
const PULL_MIN_GAP = 5000;

// Outbox entry, one per task: { id, notionId, patch, rev, tries, nextAt?,
//   del?, text?, attemptedCreate?, attemptText? }
let outbox = [];
let tombstones = {};            // notionId -> ms, for tasks deleted here
let mutationSeq = 0;
let etag = null;
let flushing = null;
let pulling = null;
let flushTimer = null;
let lastPullAt = 0;
let reloadPending = false;

const status = { online: true, locked: false, error: '', lastSynced: 0 };
const statusListeners = new Set();

export function onStatus(fn) {
  statusListeners.add(fn);
}

export function syncStatus() {
  return {
    ...status,
    locked: status.locked || !hasKey(),
    pending: outbox.length,
    busy: !!(flushing || pulling),
  };
}

function emitStatus() {
  const s = syncStatus();
  statusListeners.forEach(fn => fn(s));
}

const sinceDate = () => addDays(today(), -30);
const entryFor = id => outbox.find(e => e.id === id) || null;
const saveOutbox = () => storage.set('outbox', outbox);
const saveTombstones = () => storage.set('tombstones', tombstones);

export function loadSync() {
  const saved = storage.get('outbox', []);
  outbox = Array.isArray(saved) ? saved.filter(e => e && e.id) : [];
  const ts = storage.get('tombstones', {});
  tombstones = ts && typeof ts === 'object' ? ts : {};
  pruneTombstones();
}

function pruneTombstones() {
  const cutoff = Date.now() - TOMBSTONE_TTL;
  for (const [id, at] of Object.entries(tombstones)) if (at < cutoff) delete tombstones[id];
  saveTombstones();
}

function committed() {
  mutationSeq += 1;
  saveTasks();
  saveOutbox();
  changed();
  emitStatus();
  scheduleFlush(400);
}

// ── Local changes ────────────────────────────────────────────

// Apply a change to text, status and/or due, and queue it for Notion.
export function persist(id, patch) {
  const t = getTask(id);
  if (!t) return;
  Object.assign(t, patch);
  let e = entryFor(id);
  if (!e) {
    e = { id, notionId: t.notionId || null, patch: {}, rev: 0, tries: 0 };
    // A task Notion has never accepted needs all its fields to be created.
    if (!t.notionId) e.patch = fullPatch(t);
    outbox.push(e);
  }
  Object.assign(e.patch, patch);
  e.rev += 1;
  committed();
}

function fullPatch(t) {
  const out = { text: t.text };
  if (t.due) out.due = t.due;
  if (t.status && t.status !== 'Not started') out.status = t.status;
  return out;
}

// Queue a task that was just added to state. `patch` holds its first fields.
export function enqueueCreate(id, patch) {
  outbox.push({ id, notionId: null, patch: { ...patch }, rev: 1, tries: 0 });
  committed();
}

// Remove a task here and archive it in Notion.
export function enqueueDelete(id) {
  const t = getTask(id);
  if (!t) return;
  state.tasks.splice(state.tasks.indexOf(t), 1);
  dropFromOrder(id);
  let e = entryFor(id);
  if (!t.notionId && !(e && e.attemptedCreate)) {
    // Never reached Notion: nothing to archive.
    if (e) outbox.splice(outbox.indexOf(e), 1);
  } else {
    if (!e) {
      e = { id, notionId: t.notionId, patch: {}, rev: 0, tries: 0 };
      outbox.push(e);
    }
    e.del = true;
    e.patch = {};
    e.text = t.text;
    e.rev += 1;
    if (t.notionId) {
      tombstones[t.notionId] = Date.now();
      saveTombstones();
    }
  }
  committed();
}

// ── Sending ──────────────────────────────────────────────────

export function scheduleFlush(ms = 0) {
  clearTimeout(flushTimer);
  flushTimer = setTimeout(() => { flush(); }, Math.max(0, ms));
  flushTimer?.unref?.();
}

async function withLock(fn) {
  // Two windows of the app share storage; only one sends at a time.
  const locks = globalThis.navigator?.locks;
  if (!locks) return fn();
  return locks.request(storage.key('flush'), { ifAvailable: true }, lock => {
    if (lock) return fn();
    scheduleFlush(3000);
    return null;
  });
}

export function flush() {
  if (flushing) return flushing;
  flushing = (async () => {
    try {
      await withLock(runFlush);
    } finally {
      flushing = null;
      if (reloadPending) reloadFromStorage();
      emitStatus();
    }
  })();
  emitStatus();
  return flushing;
}

async function runFlush() {
  if (!hasKey() || status.locked) return;
  while (outbox.length) {
    const e = outbox[0];
    const wait = (e.nextAt || 0) - Date.now();
    if (wait > 0) {
      scheduleFlush(wait);
      return;
    }
    try {
      await sendEntry(e);
      status.online = true;
      status.error = '';
    } catch (err) {
      if (!handleSendError(e, err)) return;
    }
  }
}

function removeEntry(e) {
  const i = outbox.indexOf(e);
  if (i >= 0) outbox.splice(i, 1);
  saveOutbox();
}

// Drop the entry if nothing changed while it was in flight; otherwise keep it
// (with the newer fields merged in) so the loop sends it again.
function finish(e, rev) {
  e.tries = 0;
  delete e.nextAt;
  if (e.rev === rev) removeEntry(e);
  else saveOutbox();
}

function link(e, notionId) {
  e.notionId = notionId;
  const t = getTask(e.id);
  if (t) {
    t.notionId = notionId;
    saveTasks();
  }
  if (e.del) {
    tombstones[notionId] = Date.now();
    saveTombstones();
  }
  saveOutbox();
}

function acknowledge(id) {
  const t = getTask(id);
  if (t) {
    t.ackAt = Date.now();
    saveTasks();
  }
}

// A create whose answer never arrived may still have landed in Notion. Look
// for an unclaimed page with the same text created around that time.
async function findLostCreate(e) {
  const { data } = await call('GET', `/api/notion/sync?since=${sinceDate()}`);
  const claimed = new Set(state.tasks.map(t => t.notionId).filter(Boolean));
  const text = String(e.attemptText || '').trim();
  return (data?.tasks || []).find(r =>
    !claimed.has(r.notionId) && r.text === text && Date.parse(r.created) >= e.attemptedCreate - ADOPT_WINDOW,
  ) || null;
}

async function sendEntry(e) {
  const rev = e.rev;

  if (!e.notionId && e.attemptedCreate) {
    const row = await findLostCreate(e);
    if (row) link(e, row.notionId);
    else if (e.del) {
      removeEntry(e);
      return;
    }
  }

  if (e.del) {
    if (e.notionId) await call('POST', '/api/notion/archive-task', { body: { notionId: e.notionId } });
    finish(e, rev);
    return;
  }

  if (!e.notionId) {
    e.attemptedCreate = Date.now();
    e.attemptText = e.patch.text;
    saveOutbox();
    const { data } = await call('POST', '/api/notion/push-task', { body: { patch: e.patch } });
    link(e, data.task.notionId);
    acknowledge(e.id);
    finish(e, rev);
    return;
  }

  await call('POST', '/api/notion/push-task', { body: { notionId: e.notionId, patch: e.patch } });
  acknowledge(e.id);
  finish(e, rev);
}

// Returns true to carry on with the next entry, false to stop for now.
function handleSendError(e, err) {
  const code = err instanceof ApiError ? err.status : 0;

  if (code === 401) {
    status.locked = true;
    status.error = 'The app key was not accepted.';
    return false;
  }

  if (code === 0 || code === 408 || code === 409 || code === 429 || code >= 500) {
    if (code === 0) status.online = false;
    e.tries = (e.tries || 0) + 1;
    e.nextAt = Date.now() + BACKOFF[Math.min(e.tries - 1, BACKOFF.length - 1)];
    status.error = code === 0 ? '' : err.message;
    saveOutbox();
    scheduleFlush(e.nextAt - Date.now());
    return false;
  }

  if (code === 404 || (code === 400 && /archived/i.test(err.message))) {
    // The page was deleted or archived in Notion. Let it go here too.
    removeEntry(e);
    if (!e.del) removeLocalTask(e.id);
    return true;
  }

  // Notion refused the change. Drop it and reload Notion's version.
  removeEntry(e);
  status.error = `Notion did not accept a change: ${err.message}`;
  etag = null;
  setTimeout(() => pull(), 1000)?.unref?.();
  return true;
}

function removeLocalTask(id) {
  const t = getTask(id);
  if (!t) return;
  state.tasks.splice(state.tasks.indexOf(t), 1);
  dropFromOrder(id);
  saveTasks();
  changed();
}

// ── Receiving ────────────────────────────────────────────────

export function pull({ force = false } = {}) {
  if (pulling) return pulling;
  if (!force && Date.now() - lastPullAt < PULL_MIN_GAP) return Promise.resolve();
  pulling = (async () => {
    try {
      await runPull();
    } finally {
      pulling = null;
      emitStatus();
    }
  })();
  emitStatus();
  return pulling;
}

async function runPull() {
  if (!hasKey() || status.locked) return;
  if (outbox.length) {
    await flush();
    if (outbox.length) return;
  }
  lastPullAt = Date.now();
  const seq = mutationSeq;
  let res;
  try {
    res = await call('GET', `/api/notion/sync?since=${sinceDate()}`, { etag });
  } catch (err) {
    if (err.status === 401) status.locked = true;
    if (err.status === 0) status.online = false;
    else status.error = err.message;
    return;
  }
  status.online = true;
  status.error = '';
  status.lastSynced = Date.now();
  if (res.status === 304) return;
  // Something changed here while the list was being read; it would be stale.
  if (seq !== mutationSeq || outbox.length) return;
  merge(res.data?.tasks || [], !!res.data?.complete);
  etag = res.etag || null;
}

const sameDue = (a, b) =>
  (!a && !b) || (!!a && !!b && a.start === b.start && (a.end || null) === (b.end || null) && (a.tz || null) === (b.tz || null));

function settling(t, now) {
  return !!entryFor(t.id) || (t.ackAt && now - t.ackAt < ACK_GRACE);
}

export function merge(rows, complete) {
  pruneTombstones();
  const now = Date.now();
  const byNotionId = new Map(state.tasks.filter(t => t.notionId).map(t => [t.notionId, t]));
  const seen = new Set();
  let dirty = false;

  for (const r of rows) {
    if (!r || !r.notionId) continue;
    seen.add(r.notionId);
    if (tombstones[r.notionId]) continue;
    const t = byNotionId.get(r.notionId);
    if (!t) {
      state.tasks.push({
        id: r.notionId, notionId: r.notionId, text: r.text || '', status: r.status, due: r.due || null, created: r.created,
      });
      dirty = true;
      continue;
    }
    if (settling(t, now)) continue;
    if (t.text !== r.text || t.status !== r.status || !sameDue(t.due, r.due)) {
      if (t.status !== r.status) {
        if (r.status === 'Done' && t.status !== 'Done') t.prevStatus = t.status;
        else delete t.prevStatus;
        delete t.prevDue;
        delete t.stampedDay;
      }
      t.text = r.text || '';
      t.status = r.status;
      t.due = r.due || null;
      dirty = true;
    }
  }

  // Remove tasks Notion no longer returns, but only with a complete list, and
  // never on an empty answer when there is plenty here (that looks like a fault).
  const synced = state.tasks.filter(t => t.notionId).length;
  if (complete && !(rows.length === 0 && synced > 5)) {
    const gone = state.tasks.filter(t => t.notionId && !seen.has(t.notionId) && !settling(t, now));
    if (gone.length) {
      const ids = new Set(gone.map(t => t.id));
      state.tasks = state.tasks.filter(t => !ids.has(t.id));
      ids.forEach(id => dropFromOrder(id));
      dirty = true;
    }
  }

  if (dirty) {
    saveTasks();
    changed();
  }
  return dirty;
}

// ── Lifecycle ────────────────────────────────────────────────

function reloadFromStorage() {
  if (flushing) {
    reloadPending = true;
    return;
  }
  reloadPending = false;
  const tasks = storage.get('tasks', null);
  if (Array.isArray(tasks)) state.tasks = tasks;
  const order = storage.get('order', null);
  if (order && typeof order === 'object') state.order = order;
  loadSync();
  changed();
  emitStatus();
}

export function unlock() {
  status.locked = false;
  status.error = '';
  emitStatus();
  flush();
  pull({ force: true });
}

export function syncNow() {
  outbox.forEach(e => { delete e.nextAt; });
  status.locked = false;
  flush();
  pull({ force: true });
}

export function startSync() {
  const kick = () => {
    if (globalThis.document?.visibilityState === 'hidden') return;
    flush();
    pull();
  };
  setInterval(kick, PULL_EVERY);
  globalThis.addEventListener?.('focus', kick);
  globalThis.addEventListener?.('online', () => {
    outbox.forEach(e => { delete e.nextAt; });
    kick();
  });
  globalThis.document?.addEventListener('visibilitychange', kick);
  globalThis.addEventListener?.('storage', ev => {
    if (!ev.key || ['tasks', 'order', 'outbox'].some(k => ev.key === storage.key(k))) reloadFromStorage();
  });
  flush();
  pull({ force: true });
}

// For tests.
export const _test = {
  outbox: () => outbox,
  tombstones: () => tombstones,
  reset() {
    outbox = [];
    tombstones = {};
    etag = null;
    mutationSeq = 0;
    lastPullAt = 0;
    Object.assign(status, { online: true, locked: false, error: '', lastSynced: 0 });
    clearTimeout(flushTimer);
  },
};
