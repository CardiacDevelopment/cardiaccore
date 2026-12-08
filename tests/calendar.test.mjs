// Google calendar list loading, against the demo server (js/mock.js).

import './setup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { storage } from '../js/store.js';
import { control } from '../js/mock.js';
import { loadCalendars, ensureEvents, loadGoogleList, eventsForDay, _calTest } from '../js/calendar.js';
import { today, addDays, parseYmd } from '../js/dates.js';

function fresh(saved) {
  globalThis.localStorage.clear();
  Object.assign(control, { latency: 0, offline: false, failNext: 0, failStatus: 503, loseNextResponse: false });
  if (saved !== undefined) storage.set('gcals', saved);
  _calTest.reset();
  loadCalendars();
}

// The demo "primary" calendar has an event every Wednesday and Saturday.
function nextWednesday() {
  let d = today();
  while (parseYmd(d).getDay() !== 3) d = addDays(d, 1);
  return d;
}

test('first load switches on only the primary calendar and remembers the list', async () => {
  fresh();
  const T = today();
  await ensureEvents(T, addDays(T, 6));
  const saved = storage.get('gcals', null);
  assert.equal(saved.length, 2);
  assert.deepEqual(saved.filter(c => c.enabled).map(c => c.id), ['primary']);
  assert.ok(eventsForDay(nextWednesday()).some(e => e.calendarId === 'primary'));
});

test('a failed first load is not saved, and a later refresh switches on the primary', async () => {
  fresh();
  control.failNext = 1;
  control.failStatus = 400;
  const T = today();
  await ensureEvents(T, addDays(T, 6));
  assert.equal(storage.get('gcals', null), null, 'nothing saved after the failure');
  await loadGoogleList();
  assert.deepEqual(storage.get('gcals', []).filter(c => c.enabled).map(c => c.id), ['primary']);
});

test('a list saved empty by an earlier failure heals on the next start', async () => {
  fresh([]);
  const T = today();
  await ensureEvents(T, addDays(T, 6));
  assert.deepEqual(storage.get('gcals', []).filter(c => c.enabled).map(c => c.id), ['primary']);
});

test('choices already made are kept on refresh', async () => {
  fresh([{ id: 'primary', name: 'Personal', color: '#1D9E75', enabled: false }, { id: 'work', name: 'Work', color: '#5B7BD9', enabled: true }]);
  await loadGoogleList();
  assert.deepEqual(storage.get('gcals', []).filter(c => c.enabled).map(c => c.id), ['work']);
});

test('a locked or offline first load is retried', async () => {
  fresh();
  control.offline = true;
  const T = today();
  await ensureEvents(T, addDays(T, 6));
  control.offline = false;
  await ensureEvents(T, addDays(T, 6), { force: true });
  assert.deepEqual(storage.get('gcals', []).filter(c => c.enabled).map(c => c.id), ['primary']);
});
