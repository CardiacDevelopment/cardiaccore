// Read-only calendar events (iCal feeds and Google Calendar) for the days on
// screen, plus the calendar list shown in Preferences.

import { storage, MOCK, changed } from './store.js';
import { call } from './api.js';
import { addDays, diffDays } from './dates.js';
import { escapeHtml } from './html.js';

export const PALETTE = ['#5B7BD9', '#1D9E75', '#D4537E', '#EF9F27', '#7F77DD', '#2BB6C4', '#E2724B', '#9DA62B'];
const FALLBACK = '#5B7BD9';
const REFRESH_MS = 5 * 60000;

const cal = {
  feeds: [],              // iCal: { id, name, url, color, enabled }
  gcals: [],              // Google: { id, name, color, enabled }
  gcalsKnown: false,      // true once a non-empty Google list has been saved
  listTried: false,       // tried to load the Google list this session
  ical: [],
  google: [],
  range: null,            // { from, to, at } that was fetched
  view: null,             // { from, to } last asked for
  feedErrors: {},
  googleError: '',
  listState: '',          // '', 'loading', or an error message
};

export function validColor(c) {
  return /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(c || '') ? c : FALLBACK;
}

function legacy(key) {
  // The previous version of the app kept calendars under these keys.
  if (MOCK) return null;
  try {
    const raw = globalThis.localStorage?.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function loadCalendars() {
  const feeds = storage.get('calendars', null) ?? legacy('cardiacCalendars');
  cal.feeds = Array.isArray(feeds) ? feeds.filter(f => f && f.id && f.url) : [];
  const g = storage.get('gcals', null) ?? legacy('cardiacGoogleCalendars');
  // An empty saved list means it never loaded (for example while the Google
  // token was broken), so treat it as unknown and try again.
  cal.gcalsKnown = Array.isArray(g) && g.length > 0;
  cal.gcals = Array.isArray(g) ? g.filter(c => c && c.id).map(({ id, name, color, enabled }) => ({ id, name, color, enabled: !!enabled })) : [];
}

const saveFeeds = () => storage.set('calendars', cal.feeds);
const saveGcals = () => {
  storage.set('gcals', cal.gcals);
  cal.gcalsKnown = true;
};

function timeZone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { return ''; }
}

// Fetch events covering the days on screen, if not already fetched recently.
export async function ensureEvents(from, to, { force = false } = {}) {
  cal.view = { from, to };
  const r = cal.range;
  const fresh = r && r.from <= from && r.to >= to && Date.now() - r.at < REFRESH_MS;
  if (fresh && !force) return;

  // Fetch a little either side so stepping a day or a week needs no new request.
  const start = addDays(from, -7);
  const end = addDays(from, Math.max(diffDays(from, to) + 14, 42));
  cal.range = { from: start, to: end, at: Date.now() };

  if (!cal.gcalsKnown && !cal.listTried) await loadGoogleList({ firstRun: true });
  await Promise.all([fetchIcal(start, end), fetchGoogle(start, end)]);
  changed();
}

async function fetchIcal(from, to) {
  const feeds = cal.feeds.filter(f => f.enabled !== false).map(f => ({ id: f.id, url: f.url }));
  if (!feeds.length) {
    cal.ical = [];
    cal.feedErrors = {};
    return;
  }
  try {
    const { data } = await call('POST', '/api/calendar/events', { body: { feeds, tz: timeZone(), from, to } });
    cal.ical = Array.isArray(data?.events) ? data.events : [];
    cal.feedErrors = Object.fromEntries((data?.errors || []).map(e => [e.calendarId, e.error]));
  } catch (err) {
    cal.feedErrors = Object.fromEntries(feeds.map(f => [f.id, err.message]));
  }
}

async function fetchGoogle(from, to) {
  const ids = cal.gcals.filter(c => c.enabled).map(c => c.id);
  if (!ids.length) {
    cal.google = [];
    return;
  }
  const qs = new URLSearchParams({ action: 'events', ids: ids.join(','), tz: timeZone(), from, to });
  try {
    const { data } = await call('GET', `/api/calendar/google?${qs}`);
    cal.google = Array.isArray(data?.events) ? data.events : [];
    cal.googleError = '';
  } catch (err) {
    cal.googleError = err.message;
  }
}

function friendlyGoogleError(message) {
  if (/insufficient authentication scopes/i.test(message)) {
    return 'The Google token has no Calendar access. Visit /api/google/auth and update GOOGLE_REFRESH_TOKEN.';
  }
  if (/GOOGLE_\w+ env var is not set/i.test(message)) return 'Google Calendar is not set up on the server.';
  return message;
}

// Refresh the list of Google calendars. On first run only the primary
// calendar is switched on.
export async function loadGoogleList({ firstRun = false } = {}) {
  cal.listState = 'loading';
  cal.listTried = true;
  changed();
  try {
    const { data } = await call('GET', '/api/calendar/google?action=list');
    const prev = Object.fromEntries(cal.gcals.map(c => [c.id, c]));
    // With no earlier choices to keep, start with just the primary calendar on.
    const fresh = !cal.gcals.length;
    const list = (data?.calendars || []).map(c => ({
      id: c.id,
      name: c.name,
      color: validColor(prev[c.id]?.color || c.color),
      enabled: prev[c.id] ? prev[c.id].enabled : fresh && !!c.primary,
    }));
    cal.gcals = list;
    // Only remember a list that actually loaded, so a failure is retried.
    if (list.length) saveGcals();
    cal.listState = '';
  } catch (err) {
    // On first load, not being set up is a normal state, not an error to show.
    cal.listState = firstRun ? '' : friendlyGoogleError(err.message);
    // Locked or offline: try again once the app can reach the server.
    if (err.status === 401 || err.status === 0) cal.listTried = false;
  }
  changed();
}

function calendarFor(ev) {
  const id = String(ev.calendarId);
  return cal.feeds.find(f => String(f.id) === id) || cal.gcals.find(c => String(c.id) === id) || null;
}

export const eventColor = ev => validColor(calendarFor(ev)?.color);
export const eventCalendarName = ev => calendarFor(ev)?.name || 'Calendar';

// Events on a day: all-day (including multi-day spans) first, then by time.
export function eventsForDay(day) {
  const enabledG = new Set(cal.gcals.filter(c => c.enabled).map(c => String(c.id)));
  const enabledF = new Set(cal.feeds.filter(f => f.enabled !== false).map(f => String(f.id)));
  const all = [
    ...cal.ical.filter(e => enabledF.has(String(e.calendarId))),
    ...cal.google.filter(e => enabledG.has(String(e.calendarId))),
  ];
  const allDay = all
    .filter(e => e.allDay && e.date <= day && (e.endDate || e.date) >= day)
    .sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
  const timed = all
    .filter(e => !e.allDay && e.date === day)
    .sort((a, b) => String(a.start).localeCompare(String(b.start)));
  return [...allDay, ...timed];
}

// ── Preferences section ──────────────────────────────────────

export function calendarSettingsHtml() {
  const feedRows = cal.feeds.map(f => `
    <li class="cal-row">
      <label class="cal-check"><input type="checkbox" data-cal="toggle-feed" data-id="${escapeHtml(f.id)}" ${f.enabled !== false ? 'checked' : ''}>
        <span class="dot" style="background:${validColor(f.color)}"></span><span class="cal-name">${escapeHtml(f.name)}</span></label>
      <button type="button" class="link" data-cal="remove-feed" data-id="${escapeHtml(f.id)}">Remove</button>
      ${cal.feedErrors[f.id] ? `<p class="cal-error">${escapeHtml(cal.feedErrors[f.id])}</p>` : ''}
    </li>`).join('');

  const gRows = cal.gcals.map(c => `
    <li class="cal-row">
      <label class="cal-check"><input type="checkbox" data-cal="toggle-gcal" data-id="${escapeHtml(c.id)}" ${c.enabled ? 'checked' : ''}>
        <span class="dot" style="background:${validColor(c.color)}"></span><span class="cal-name">${escapeHtml(c.name)}</span></label>
    </li>`).join('');

  const listNote = cal.listState === 'loading' ? 'Loading…'
    : cal.listState ? cal.listState
    : cal.gcals.length ? '' : 'No Google calendars loaded.';

  const swatches = PALETTE.map((c, i) => `<option value="${c}"${i === cal.feeds.length % PALETTE.length ? ' selected' : ''}>${c}</option>`).join('');

  return `
    <h3 class="pref-sub">Google Calendar</h3>
    <ul class="cal-list">${gRows}</ul>
    ${listNote ? `<p class="pref-note">${escapeHtml(listNote)}</p>` : ''}
    ${cal.googleError ? `<p class="cal-error">${escapeHtml(friendlyGoogleError(cal.googleError))}</p>` : ''}
    <button type="button" class="pref-btn" data-cal="load-gcals">Refresh Google calendars</button>

    <h3 class="pref-sub">Calendar feeds (iCal)</h3>
    <ul class="cal-list">${feedRows || '<li class="pref-note">None yet.</li>'}</ul>
    <form class="cal-add" data-cal-form>
      <input name="name" placeholder="Name" aria-label="Calendar name" required maxlength="60">
      <input name="url" placeholder="https:// or webcal:// link" aria-label="iCal link" required>
      <select name="color" aria-label="Colour">${swatches}</select>
      <button type="submit" class="pref-btn">Add feed</button>
    </form>`;
}

export function handleCalendarAction(action, id) {
  if (action === 'toggle-feed') {
    const f = cal.feeds.find(x => String(x.id) === id);
    if (f) f.enabled = f.enabled === false;
    saveFeeds();
  } else if (action === 'remove-feed') {
    const f = cal.feeds.find(x => String(x.id) === id);
    if (!f || !globalThis.confirm(`Remove the calendar "${f.name}"?`)) return;
    cal.feeds = cal.feeds.filter(x => x !== f);
    saveFeeds();
  } else if (action === 'toggle-gcal') {
    const c = cal.gcals.find(x => String(x.id) === id);
    if (c) c.enabled = !c.enabled;
    saveGcals();
  } else if (action === 'load-gcals') {
    loadGoogleList().then(refetch);
    return;
  }
  refetch();
}

export function addFeed({ name, url, color }) {
  const link = String(url || '').trim();
  if (!/^(https|webcal):\/\//i.test(link)) return 'The link must start with https:// or webcal://';
  cal.feeds.push({
    id: 'cal_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    name: String(name || '').trim().slice(0, 60) || 'Calendar',
    url: link,
    color: validColor(color),
    enabled: true,
  });
  saveFeeds();
  refetch();
  return '';
}

function refetch() {
  changed();
  if (cal.view) ensureEvents(cal.view.from, cal.view.to, { force: true });
}

// For tests.
export const _calTest = {
  reset() {
    Object.assign(cal, { feeds: [], gcals: [], gcalsKnown: false, listTried: false, ical: [], google: [], range: null, view: null, feedErrors: {}, googleError: '', listState: '' });
  },
};
