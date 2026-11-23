// In-browser fake server for demo mode (?mock=1) and the tests.
//
// It follows the same contract as /api/notion/* and /api/calendar/*, keeps
// its pretend Notion database in demo storage, and has knobs for latency and
// failures so offline and retry behaviour can be exercised by hand:
//   cardiac.mock.offline = true      every request fails like a dropped network
//   cardiac.mock.failNext = 2        the next two requests get failStatus
//   cardiac.mock.loseNextResponse    the next write is applied, but its answer is lost

import { storage } from './store.js';
import { today, addDays, dayOf, parseYmd, isYmd } from './dates.js';

export const control = {
  latency: 150,
  offline: false,
  failNext: 0,
  failStatus: 503,
  loseNextResponse: false,
};

const STATUSES = ['Backburner', 'Not started', 'Up Next', 'In progress', 'Waiting on', 'Done'];

function uuid() {
  const c = globalThis.crypto;
  if (c?.randomUUID) return c.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(Math.random() * 16).toString(16));
}

function seedRows() {
  const t = today();
  const on = n => ({ start: addDays(t, n), end: null, tz: null });
  const rows = [
    ['Staff meeting at 3', on(0), 'Not started'],
    ['Lay out clothes for tomorrow', on(0), 'Not started'],
    ['Pick up dry cleaning', on(0), 'Done'],
    ['Return library books', on(-2), 'Not started'],
    ['Water the plants', on(-1), 'Done'],
    ['Board meeting prep', on(1), 'Up Next'],
    ['Give the dog her meds', on(2), 'Not started'],
    ['Call the plumber back', on(3), 'Waiting on'],
    ['Plan weekend hike', on(4), 'Not started'],
    ['Quarterly report draft', null, 'In progress'],
    ['Website copy edits', null, 'In progress'],
    ['Renew car registration', null, 'Up Next'],
    ['Book flights for the conference', null, 'Up Next'],
    ['Signed contract from the vendor', null, 'Waiting on'],
    ['Research standing desks', null, 'Not started'],
    ['Learn watercolor', null, 'Backburner'],
  ];
  const base = Date.now() - rows.length * 3600000;
  return rows.map(([text, due, status], i) => {
    const stamp = new Date(base + i * 3600000).toISOString();
    return { notionId: uuid(), text, status, due, created: stamp, lastEdited: stamp, archived: false };
  });
}

function loadDb() {
  let db = storage.get('db', null);
  if (!db || !Array.isArray(db.tasks)) {
    db = { tasks: seedRows() };
    storage.set('db', db);
  }
  return db;
}

export function resetMock(rows) {
  storage.set('db', { tasks: rows || seedRows() });
}

export function mockRows() {
  return loadDb().tasks;
}

const publicRow = r => ({
  notionId: r.notionId, text: r.text, status: r.status, due: r.due, created: r.created, lastEdited: r.lastEdited,
});

function hash(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(16);
}

const ok = data => ({ status: 200, data });
const fail = (status, error, code = 'bad_request') => ({ status, data: { error, code } });

function sync(since, etag) {
  if (!isYmd(since)) return fail(400, 'since must be YYYY-MM-DD');
  const tasks = loadDb().tasks
    .filter(r => !r.archived && (r.status !== 'Done' || (dayOf(r.due) || '') >= since))
    .sort((a, b) => a.created.localeCompare(b.created))
    .map(publicRow);
  const payload = JSON.stringify({ tasks, complete: true });
  const tag = `"${hash(payload)}"`;
  if (etag && etag === tag) return { status: 304, data: null, etag: tag };
  return { status: 200, data: JSON.parse(payload), etag: tag };
}

function push({ notionId, patch }) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return fail(400, 'patch must be an object');
  const keys = Object.keys(patch);
  if (!keys.length || keys.some(k => !['text', 'status', 'due'].includes(k))) return fail(400, 'Bad patch');
  if ('text' in patch && !(typeof patch.text === 'string' && patch.text.trim())) return fail(400, 'text must be a non-empty string');
  if ('status' in patch && !STATUSES.includes(patch.status)) return fail(400, `Unknown status: ${patch.status}`);
  if ('due' in patch && patch.due !== null && !(patch.due && typeof patch.due.start === 'string')) return fail(400, 'due.start must be a date');

  const db = loadDb();
  const now = new Date().toISOString();
  let row;
  if (notionId) {
    row = db.tasks.find(r => r.notionId === notionId);
    if (!row) return fail(404, 'Could not find page', 'object_not_found');
    if (row.archived) return fail(400, "Can't edit block that is archived.", 'validation_error');
  } else {
    if (!('text' in patch)) return fail(400, 'text is required to create a task');
    row = { notionId: uuid(), text: '', status: 'Not started', due: null, created: now, lastEdited: now, archived: false };
    db.tasks.push(row);
  }
  if ('text' in patch) row.text = patch.text.trim();
  if ('status' in patch) row.status = patch.status;
  if ('due' in patch) row.due = patch.due ? { start: patch.due.start, end: patch.due.end || null, tz: patch.due.tz || null } : null;
  row.lastEdited = now;
  storage.set('db', db);
  return ok({ task: publicRow(row) });
}

function archive({ notionId }) {
  const db = loadDb();
  const row = db.tasks.find(r => r.notionId === notionId);
  if (!row) return ok({ archived: true, gone: true });
  row.archived = true;
  storage.set('db', db);
  return ok({ archived: true });
}

// ── Calendars ────────────────────────────────────────────────

function windowDays(from, to) {
  const t = today();
  const start = isYmd(from) ? from : addDays(t, -7);
  const end = isYmd(to) ? to : addDays(t, 30);
  const days = [];
  for (let d = start; d <= end && days.length < 130; d = addDays(d, 1)) days.push(d);
  return days;
}

function timed(calendarId, day, hhmm, minutes, title, location = '') {
  const [h, m] = hhmm.split(':').map(Number);
  const endMin = h * 60 + m + minutes;
  const end = `${day}T${String(Math.floor(endMin / 60)).padStart(2, '0')}:${String(endMin % 60).padStart(2, '0')}:00`;
  return {
    uid: `${calendarId}-${day}-${hhmm}`, title, location, url: 'https://calendar.google.com/',
    allDay: false, date: day, endDate: day, start: `${day}T${hhmm}:00`, end, calendarId,
  };
}

function allDay(calendarId, day, endDate, title) {
  return { uid: `${calendarId}-${day}-all`, title, location: '', url: '', allDay: true, date: day, endDate, start: null, end: null, calendarId };
}

function demoEvents(calendarId, days) {
  const out = [];
  const t = today();
  for (const day of days) {
    const dow = parseYmd(day).getDay();
    if (calendarId === 'work') {
      if (dow === 1) out.push(timed('work', day, '09:00', 30, 'Weekly planning'));
      if (dow === 2 || dow === 4) out.push(timed('work', day, '15:00', 60, 'Staff meeting', 'Room 2'));
      if (day === addDays(t, 8)) out.push(allDay('work', day, addDays(t, 10), 'Regional conference'));
    } else if (calendarId === 'primary') {
      if (dow === 6) out.push(timed('primary', day, '08:00', 120, 'Farmers market'));
      if (dow === 3) out.push(timed('primary', day, '18:30', 60, 'Gym'));
    } else if (dow === 5) {
      out.push(timed(calendarId, day, '12:00', 60, 'Lunch with a friend'));
    }
  }
  return out;
}

function icalEvents({ feeds, from, to }) {
  const days = windowDays(from, to);
  const list = Array.isArray(feeds) ? feeds : [];
  return ok({ events: list.flatMap(f => demoEvents(String(f.id), days)), errors: [] });
}

function google(params) {
  const action = params.get('action') || 'list';
  if (action === 'list') {
    return ok({
      calendars: [
        { id: 'primary', name: 'Personal', color: '#1D9E75', primary: true },
        { id: 'work', name: 'Work', color: '#5B7BD9', primary: false },
      ],
    });
  }
  const ids = String(params.get('ids') || '').split(',').filter(Boolean);
  const days = windowDays(params.get('from'), params.get('to'));
  return ok({ events: ids.flatMap(id => demoEvents(id, days)), errors: [] });
}

// ── Router ───────────────────────────────────────────────────

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export async function handle(method, path, body, etag) {
  if (control.latency) await sleep(control.latency);
  else await Promise.resolve();
  if (control.offline) throw new TypeError('Failed to fetch');
  if (control.failNext > 0) {
    control.failNext -= 1;
    return fail(control.failStatus, 'Simulated failure', 'simulated');
  }

  const url = new URL(path, 'http://demo.local');
  let res;
  switch (`${method} ${url.pathname}`) {
    case 'GET /api/notion/sync': res = sync(url.searchParams.get('since'), etag); break;
    case 'POST /api/notion/push-task': res = push(body || {}); break;
    case 'POST /api/notion/archive-task': res = archive(body || {}); break;
    case 'POST /api/calendar/events': res = icalEvents(body || {}); break;
    case 'GET /api/calendar/google': res = google(url.searchParams); break;
    default: res = fail(404, 'Not found', 'not_found');
  }

  if (control.loseNextResponse && method === 'POST') {
    control.loseNextResponse = false;
    throw new TypeError('Failed to fetch');
  }
  return res;
}
