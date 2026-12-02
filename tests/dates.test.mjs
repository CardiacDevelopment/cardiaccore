import './setup.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, diffDays, dayOf, shiftDue, shortDate, dateLabel, weekday, isYmd, formatTime, today } from '../js/dates.js';

test('addDays crosses month, year and DST boundaries', () => {
  assert.equal(addDays('2026-01-31', 1), '2026-02-01');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2026-03-07', 1), '2026-03-08'); // US DST starts
  assert.equal(addDays('2026-03-08', 1), '2026-03-09');
  assert.equal(addDays('2026-11-01', 1), '2026-11-02'); // US DST ends
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(addDays('2026-11-23', -30), '2026-10-24');
});

test('diffDays counts whole days, including over DST changes', () => {
  assert.equal(diffDays('2026-03-07', '2026-03-09'), 2);
  assert.equal(diffDays('2026-10-31', '2026-11-02'), 2);
  assert.equal(diffDays('2026-11-23', '2026-11-21'), -2);
});

test('today is the local date, even late in the evening', () => {
  // 11:30 pm in New York is already the next day in UTC.
  assert.equal(today(new Date('2026-11-24T04:30:00Z')), '2026-11-23');
});

test('dayOf reads Notion dates in local time', () => {
  assert.equal(dayOf(null), null);
  assert.equal(dayOf({ start: '2026-11-19' }), '2026-11-19');
  // UTC instant that is still the 19th in New York
  assert.equal(dayOf({ start: '2026-11-20T02:00:00.000Z' }), '2026-11-19');
  assert.equal(dayOf({ start: '2026-11-20T02:00:00.000-05:00' }), '2026-11-20');
  // A named Notion time zone means the wall-clock value is as written
  assert.equal(dayOf({ start: '2026-11-20T02:00:00.000', tz: 'America/Chicago' }), '2026-11-20');
});

test('shiftDue keeps the time, the end and the time zone', () => {
  assert.deepEqual(shiftDue({ start: '2026-11-19' }, 2), { start: '2026-11-21', end: null, tz: null });
  assert.deepEqual(
    shiftDue({ start: '2026-11-19T09:00:00.000-05:00', end: '2026-11-20T10:00:00.000-05:00', tz: null }, 1),
    { start: '2026-11-20T09:00:00.000-05:00', end: '2026-11-21T10:00:00.000-05:00', tz: null },
  );
  assert.deepEqual(shiftDue({ start: '2026-11-19T09:00:00.000', end: null, tz: 'America/Chicago' }, -1),
    { start: '2026-11-18T09:00:00.000', end: null, tz: 'America/Chicago' });
});

test('labels', () => {
  assert.equal(dateLabel('2026-11-17'), 'NOV 17, 2026');
  assert.equal(weekday('2026-11-17'), 'TUESDAY');
  assert.equal(shortDate('2026-11-23', '2026-11-23'), 'Today');
  assert.equal(shortDate('2026-11-24', '2026-11-23'), 'Tomorrow');
  assert.equal(shortDate('2026-11-22', '2026-11-23'), 'Yesterday');
  assert.equal(shortDate('2026-11-26', '2026-11-23'), 'Thu');
  assert.equal(shortDate('2026-12-15', '2026-11-23'), 'Dec 15');
  assert.equal(shortDate('2027-01-04', '2026-11-23'), 'Jan 4, 2027');
  assert.equal(formatTime('2026-11-23T15:05:00'), '3:05 PM');
  assert.equal(formatTime('2026-11-23T00:30:00'), '12:30 AM');
  assert.ok(isYmd('2026-02-28'));
  assert.ok(!isYmd('2026-02-30'));
});
