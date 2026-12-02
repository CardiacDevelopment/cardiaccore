// Date window for the calendar endpoints.
//
// The client sends the range it is about to show as plain dates (`from`, `to`,
// YYYY-MM-DD, inclusive). Without them the window is a week back through 30
// days ahead of today (UTC). Spans are capped so one request stays bounded.

const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY = 86400000;
const MAX_SPAN_DAYS = 120;

function ymdToUtcMs(ymd) {
  const [y, m, d] = ymd.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

// Returns { startMs, endMs } as UTC epoch ms: start of `from` and end of `to`.
function parseWindow(from, to) {
  const now = new Date();
  const todayMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  let startMs = YMD_RE.test(from || '') ? ymdToUtcMs(from) : todayMs - 7 * DAY;
  let endMs = YMD_RE.test(to || '') ? ymdToUtcMs(to) + DAY - 1 : todayMs + 30 * DAY;
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) {
    startMs = todayMs - 7 * DAY;
    endMs = todayMs + 30 * DAY;
  }
  if (endMs - startMs > MAX_SPAN_DAYS * DAY) endMs = startMs + MAX_SPAN_DAYS * DAY;
  return { startMs, endMs };
}

module.exports = { parseWindow, DAY };
