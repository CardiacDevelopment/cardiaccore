// Sync engine tests against the demo server (js/mock.js).

import './setup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { state, loadState, getTask, tasksForDay, tasksForStatus } from '../js/store.js';
import { flush, pull, merge, syncNow, syncStatus, loadSync, _test } from '../js/sync.js';
import { addTask, editText, removeTask, toggleDone, moveToDay, setStatus } from '../js/tasks.js';
import { control, resetMock, mockRows } from '../js/mock.js';
import { today, addDays } from '../js/dates.js';

const T = today();

function row(text, { status = 'Not started', due = null, created } = {}) {
  const stamp = created || new Date(Date.now() - 3600000).toISOString();
  return {
    notionId: globalThis.crypto.randomUUID(),
    text, status, due: due ? { start: due, end: null, tz: null } : null,
    created: stamp, lastEdited: stamp, archived: false,
  };
}

async function fresh(rows = []) {
  globalThis.localStorage.clear();
  Object.assign(control, { latency: 0, offline: false, failNext: 0, failStatus: 503, loseNextResponse: false });
  resetMock(rows);
  _test.reset();
  loadState();
  loadSync();
  await pull({ force: true });
}

const live = text => mockRows().filter(r => r.text === text && !r.archived);

// Let any pending timers fire, then drain the queue.
async function settle() {
  syncNow();
  await flush();
}

test('pull loads open tasks and recent completed ones, not old completed ones', async () => {
  await fresh([
    row('Open undated', { status: 'Up Next' }),
    row('Done yesterday', { status: 'Done', due: addDays(T, -1) }),
    row('Done long ago', { status: 'Done', due: addDays(T, -60) }),
  ]);
  assert.deepEqual(state.tasks.map(t => t.text).sort(), ['Done yesterday', 'Open undated']);
  assert.equal(tasksForStatus('Up Next').length, 1);
});

test('adding to a day creates one Notion page with that date and the default status', async () => {
  await fresh();
  const t = addTask({ text: '  Call the bank  ', day: T });
  await settle();
  const rows = live('Call the bank');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].due.start, T);
  assert.equal(rows[0].status, 'Not started');
  assert.equal(getTask(t.id).notionId, rows[0].notionId);
  assert.equal(syncStatus().pending, 0);
});

test('an edit made while the create is in flight is not lost', async () => {
  await fresh();
  control.latency = 30;
  const t = addTask({ text: 'Draft', status: 'In progress' });
  const sending = flush();
  await new Promise(r => setTimeout(r, 5));
  editText(t.id, 'Final title');
  await sending;
  await settle();
  const rows = mockRows().filter(r => !r.archived && ['Draft', 'Final title'].includes(r.text));
  assert.equal(rows.length, 1, 'exactly one page');
  assert.equal(rows[0].text, 'Final title');
  assert.equal(rows[0].status, 'In progress');
});

test('deleting while the create is in flight archives the new page', async () => {
  await fresh();
  control.latency = 30;
  const t = addTask({ text: 'Oops', day: T });
  const sending = flush();
  await new Promise(r => setTimeout(r, 5));
  removeTask(t.id);
  await sending;
  await settle();
  assert.equal(live('Oops').length, 0);
  assert.equal(getTask(t.id), null);
  assert.equal(syncStatus().pending, 0);
});

test('offline changes wait in the outbox and go out when back online', async () => {
  await fresh();
  control.offline = true;
  addTask({ text: 'Written offline', day: T });
  await flush();
  assert.equal(syncStatus().pending, 1);
  assert.equal(syncStatus().online, false);
  assert.equal(live('Written offline').length, 0);
  control.offline = false;
  await settle();
  assert.equal(syncStatus().pending, 0);
  assert.equal(live('Written offline').length, 1);
});

test('a create whose answer was lost is adopted on retry, not duplicated', async () => {
  await fresh();
  control.loseNextResponse = true;
  const t = addTask({ text: 'Only once', day: T });
  await flush();
  assert.equal(live('Only once').length, 1, 'the page did land');
  assert.equal(getTask(t.id).notionId, null, 'but the app never heard back');
  await settle();
  assert.equal(live('Only once').length, 1, 'still one page after the retry');
  assert.equal(getTask(t.id).notionId, live('Only once')[0].notionId);
});

test('the queue survives a reload', async () => {
  await fresh();
  control.offline = true;
  addTask({ text: 'Before reload', day: T });
  await flush();
  // Simulate closing and reopening the app.
  _test.reset();
  loadState();
  loadSync();
  control.offline = false;
  await settle();
  assert.equal(live('Before reload').length, 1);
});

test('a task completed in Notion shows as done here', async () => {
  const r = row('Remote finish', { status: 'Up Next', due: T });
  await fresh([r]);
  mockRows();
  const db = JSON.parse(globalThis.localStorage.getItem('cc2mock.db'));
  db.tasks[0].status = 'Done';
  db.tasks[0].lastEdited = new Date().toISOString();
  globalThis.localStorage.setItem('cc2mock.db', JSON.stringify(db));
  await pull({ force: true });
  const t = getTask(r.notionId);
  assert.equal(t.status, 'Done');
  assert.equal(t.prevStatus, 'Up Next');
  assert.equal(tasksForStatus('Up Next').length, 0);
});

test('a pull never overwrites a change that has not been sent yet', async () => {
  const r = row('Local wins', { due: T });
  await fresh([r]);
  control.offline = true;
  editText(r.notionId, 'Local edit');
  merge([{ ...r, text: 'Remote edit' }], true);
  assert.equal(getTask(r.notionId).text, 'Local edit');
});

test('tasks archived in Notion are removed here, but only after a complete list', async () => {
  const a = row('Keep me');
  const b = row('Archived elsewhere');
  await fresh([a, b]);
  const publicRow = x => ({ notionId: x.notionId, text: x.text, status: x.status, due: x.due, created: x.created, lastEdited: x.lastEdited });
  merge([publicRow(a)], false);
  assert.ok(getTask(b.notionId), 'kept when the list was cut short');
  merge([publicRow(a)], true);
  assert.equal(getTask(b.notionId), null, 'removed once the list is complete');
  assert.ok(getTask(a.notionId));
});

test('an empty answer does not wipe a full list', async () => {
  const rows = Array.from({ length: 8 }, (_, i) => row(`Task ${i}`));
  await fresh(rows);
  merge([], true);
  assert.equal(state.tasks.length, 8);
});

test('editing a page deleted in Notion drops it here instead of retrying forever', async () => {
  const r = row('Gone remotely', { due: T });
  await fresh([r]);
  const db = JSON.parse(globalThis.localStorage.getItem('cc2mock.db'));
  db.tasks = [];
  globalThis.localStorage.setItem('cc2mock.db', JSON.stringify(db));
  editText(r.notionId, 'Edited after deletion');
  await settle();
  assert.equal(getTask(r.notionId), null);
  assert.equal(syncStatus().pending, 0);
});

test('Notion errors back off and retry, then succeed', async () => {
  await fresh();
  control.failNext = 1;
  control.failStatus = 503;
  addTask({ text: 'Retry me', day: T });
  await flush();
  assert.equal(syncStatus().pending, 1);
  await settle();
  assert.equal(live('Retry me').length, 1);
});

test('completing an overdue task dates it today; reopening restores the date', async () => {
  const r = row('Overdue', { due: addDays(T, -3) });
  await fresh([r]);
  assert.ok(tasksForDay(T, T).some(t => t.id === r.notionId), 'overdue shows under today');
  assert.ok(!tasksForDay(addDays(T, -3), T).some(t => t.id === r.notionId), 'not on its old day');
  toggleDone(r.notionId);
  await settle();
  assert.equal(live('Overdue')[0].status, 'Done');
  assert.equal(live('Overdue')[0].due.start, T);
  toggleDone(r.notionId);
  await settle();
  assert.equal(live('Overdue')[0].status, 'Not started');
  assert.equal(live('Overdue')[0].due.start, addDays(T, -3));
});

test('completing a list item with no date dates it today and keeps its status to restore', async () => {
  const r = row('Waiting item', { status: 'Waiting on' });
  await fresh([r]);
  toggleDone(r.notionId);
  await settle();
  assert.equal(live('Waiting item')[0].due.start, T);
  toggleDone(r.notionId);
  await settle();
  assert.equal(live('Waiting item')[0].status, 'Waiting on');
  assert.equal(live('Waiting item')[0].due, null);
});

test('moving days, and dropping an overdue task on today, write only what changed', async () => {
  const late = row('Late one', { due: addDays(T, -2) });
  const soon = row('Soon', { due: addDays(T, 1) });
  await fresh([late, soon]);
  moveToDay(late.notionId, T);
  assert.equal(syncStatus().pending, 0, 'already shown on today: no write');
  moveToDay(soon.notionId, addDays(T, 3));
  setStatus(soon.notionId, 'Up Next');
  await settle();
  const s = live('Soon')[0];
  assert.equal(s.due.start, addDays(T, 3));
  assert.equal(s.status, 'Up Next');
  assert.equal(live('Late one')[0].due.start, addDays(T, -2));
});

test('a task whose create Notion refused can still be created by a later edit', async () => {
  await fresh();
  control.failNext = 1;
  control.failStatus = 400;
  const t = addTask({ text: 'Refused once', day: T });
  await flush();
  assert.equal(syncStatus().pending, 0, 'refused change is dropped');
  assert.equal(getTask(t.id).notionId, null);
  setStatus(t.id, 'Up Next');
  await settle();
  const rows = live('Refused once');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, 'Up Next');
  assert.equal(rows[0].due.start, T);
});
