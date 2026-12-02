// Local-time date helpers. A day is a 'YYYY-MM-DD' string in the browser's
// own time zone; nothing here goes through UTC, so a task added at 11 pm
// stays on the day it was added.

const pad = n => String(n).padStart(2, '0');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function ymd(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function parseYmd(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function isYmd(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && ymd(parseYmd(s)) === s;
}

export function today(now = new Date()) {
  return ymd(now);
}

export function addDays(s, n) {
  const d = parseYmd(s);
  d.setDate(d.getDate() + n);
  return ymd(d);
}

// Whole days from a to b (b - a). Rounding absorbs 23- and 25-hour DST days.
export function diffDays(a, b) {
  return Math.round((parseYmd(b) - parseYmd(a)) / 86400000);
}

// The local day a Notion date falls on. Date-only values are already a day.
// A datetime with an offset is converted to local time; one with a named
// Notion time zone (or no offset) is read as written.
export function dayOf(due) {
  if (!due || typeof due.start !== 'string' || due.start.length < 10) return null;
  const s = due.start;
  if (s.length > 10 && !due.tz && /(?:Z|[+-]\d{2}:\d{2})$/.test(s)) {
    const d = new Date(s);
    if (!Number.isNaN(d.getTime())) return ymd(d);
  }
  return s.slice(0, 10);
}

// Move a Notion date by n days, keeping its time of day, end and time zone.
export function shiftDue(due, n) {
  const shift = s => (s ? addDays(s.slice(0, 10), n) + s.slice(10) : null);
  return { start: shift(due.start), end: shift(due.end), tz: due.tz || null };
}

export function dueOn(day) {
  return { start: day, end: null, tz: null };
}

// "NOV 17, 2026"
export function dateLabel(s) {
  const d = parseYmd(s);
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`.toUpperCase();
}

// "TUESDAY"
export function weekday(s) {
  return WEEKDAYS[parseYmd(s).getDay()].toUpperCase();
}

// "Today", "Tomorrow", "Yesterday", "Fri", or "Nov 19" (with year if not this year).
export function shortDate(s, todayStr) {
  const n = diffDays(todayStr, s);
  if (n === 0) return 'Today';
  if (n === 1) return 'Tomorrow';
  if (n === -1) return 'Yesterday';
  const d = parseYmd(s);
  if (n > 1 && n < 7) return WEEKDAYS[d.getDay()].slice(0, 3);
  const base = `${MONTHS[d.getMonth()]} ${d.getDate()}`;
  return d.getFullYear() === parseYmd(todayStr).getFullYear() ? base : `${base}, ${d.getFullYear()}`;
}

// "3:00 PM" from a local wall-clock 'YYYY-MM-DDTHH:MM[:SS]'.
export function formatTime(iso) {
  const m = /T(\d{2}):(\d{2})/.exec(iso || '');
  if (!m) return '';
  const h = Number(m[1]);
  return `${h % 12 || 12}:${m[2]} ${h < 12 ? 'AM' : 'PM'}`;
}
