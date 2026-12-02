// Shared Notion helpers for the /api/notion/* functions.
// Single-user: the token and database id come from env vars.
//
// Pinned to Notion API 2022-06-28, which still offers the database query
// endpoint and the `archived` flag this app relies on.
//
// Dates are passed through exactly as Notion stores them. The server never
// does date arithmetic: its clock is UTC on Vercel, which used to put evening
// edits on the wrong day. The browser works out which day a task belongs to.

const NOTION_API = 'https://api.notion.com/v1';
const NOTION_VERSION = '2022-06-28';

// The Status options in the Master Task Database. Writing a name Notion does
// not know would fail, so anything else is rejected before it gets there.
const STATUSES = ['Backburner', 'Not started', 'Up Next', 'In progress', 'Waiting on', 'Done'];

const MAX_TEXT = 2000; // Notion's limit for one rich-text item
const ID_RE = /^(?:[0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})?)?$/;

function getConfig() {
  const token = process.env.NOTION_TOKEN;
  const databaseId = process.env.NOTION_DATABASE_ID;
  if (!token) throw httpError(500, 'NOTION_TOKEN env var is not set', 'config');
  if (!databaseId) throw httpError(500, 'NOTION_DATABASE_ID env var is not set', 'config');
  return { token, databaseId: databaseId.replace(/-/g, '') };
}

function httpError(status, message, code) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

async function notionFetch(path, { token, method = 'GET', body } = {}) {
  const res = await fetch(`${NOTION_API}${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Notion-Version': NOTION_VERSION,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(8000),
  });

  const text = await res.text();
  let data;
  try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }

  if (!res.ok) {
    const err = httpError(res.status, data.message || `Notion API ${res.status}`, data.code || 'notion_error');
    err.retryAfter = res.headers.get('retry-after');
    throw err;
  }
  return data;
}

// Notion page -> the row shape the app syncs.
function rowFromPage(page) {
  const props = page.properties || {};
  const text = (props['Task']?.title || []).map(t => t.plain_text).join('').trim();
  const d = props['Due Date']?.date;
  return {
    notionId: page.id,
    text,
    status: props['Status']?.status?.name || 'Not started',
    due: d && d.start ? { start: d.start, end: d.end || null, tz: d.time_zone || null } : null,
    created: page.created_time,
    lastEdited: page.last_edited_time,
  };
}

function isNotionId(id) {
  return typeof id === 'string' && ID_RE.test(id);
}

// Turn a client patch into Notion properties. Only the three fields the app
// edits can be written; Select, Project, Timeframe and everything else set in
// Notion are never touched. Throws a 400 error on anything unexpected.
function propsFromPatch(patch, { creating }) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw httpError(400, 'patch must be an object', 'bad_request');
  }
  const keys = Object.keys(patch);
  const unknown = keys.filter(k => !['text', 'status', 'due'].includes(k));
  if (unknown.length) throw httpError(400, `Unknown field: ${unknown.join(', ')}`, 'bad_request');
  if (!keys.length) throw httpError(400, 'patch is empty', 'bad_request');

  const props = {};

  if ('text' in patch) {
    const text = typeof patch.text === 'string' ? patch.text.trim() : '';
    if (!text) throw httpError(400, 'text must be a non-empty string', 'bad_request');
    if (text.length > MAX_TEXT) throw httpError(400, `text is longer than ${MAX_TEXT} characters`, 'bad_request');
    props['Task'] = { title: [{ text: { content: text } }] };
  } else if (creating) {
    throw httpError(400, 'text is required to create a task', 'bad_request');
  }

  if ('status' in patch) {
    if (!STATUSES.includes(patch.status)) throw httpError(400, `Unknown status: ${patch.status}`, 'bad_request');
    props['Status'] = { status: { name: patch.status } };
  }

  if ('due' in patch) {
    const due = patch.due;
    if (due === null) {
      props['Due Date'] = { date: null };
    } else {
      if (!due || typeof due !== 'object' || !DATE_RE.test(due.start || '')) {
        throw httpError(400, 'due.start must be a date', 'bad_request');
      }
      if (due.end != null && !DATE_RE.test(due.end)) throw httpError(400, 'due.end must be a date', 'bad_request');
      if (due.tz != null && (typeof due.tz !== 'string' || due.tz.length > 64)) {
        throw httpError(400, 'due.tz must be a time zone name', 'bad_request');
      }
      const date = { start: due.start, end: due.end || null };
      if (due.tz) date.time_zone = due.tz;
      props['Due Date'] = { date };
    }
  }

  return props;
}

function sendError(res, err) {
  const status = err.status && err.status >= 400 && err.status < 600 ? err.status : 500;
  if (err.retryAfter) res.setHeader('Retry-After', err.retryAfter);
  res.status(status).json({ error: err.message, code: err.code || 'server_error' });
}

module.exports = {
  STATUSES,
  YMD_RE,
  getConfig,
  httpError,
  notionFetch,
  rowFromPage,
  isNotionId,
  propsFromPatch,
  sendError,
};
