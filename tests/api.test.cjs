// API contract tests. Run with: node --test tests/
// Notion and Google are never called: global fetch is replaced per test.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

process.env.APP_KEY = 'test-key';
process.env.NOTION_TOKEN = 'secret_test';
process.env.NOTION_DATABASE_ID = '2463401f-1a99-80fa-ad27-000b91c4691a';

const api = p => require(path.join(__dirname, '..', 'api', p));
const sync = api('notion/sync.js');
const push = api('notion/push-task.js');
const archive = api('notion/archive-task.js');
const events = api('calendar/events.js');
const google = api('calendar/google.js');

const ID = '2463401f1a99809a889cd566bdb4097d';

function mockRes() {
  return {
    statusCode: 200, headers: {}, body: undefined,
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
    send(b) { this.body = typeof b === 'string' ? JSON.parse(b) : b; return this; },
    end() { return this; },
  };
}
function req({ method = 'GET', key = 'test-key', body, query = {}, headers = {} } = {}) {
  const h = { ...headers };
  if (key) h['x-app-key'] = key;
  return { method, headers: h, body, query };
}

// Records Notion calls and answers them from a handler.
function stubFetch(handler) {
  const calls = [];
  global.fetch = async (url, opts = {}) => {
    let body = opts.body;
    try { body = body ? JSON.parse(body) : undefined; } catch { /* form-encoded token request */ }
    const call = { url: String(url), method: opts.method || 'GET', body };
    calls.push(call);
    const { status = 200, json = {} } = (await handler(call)) || {};
    return {
      ok: status < 400, status,
      headers: { get: () => null },
      text: async () => JSON.stringify(json),
    };
  };
  return calls;
}
function page(over = {}) {
  return {
    id: ID, created_time: '2026-11-01T10:00:00.000Z', last_edited_time: '2026-11-02T10:00:00.000Z',
    properties: {
      Task: { title: [{ plain_text: 'Board meeting' }] },
      Status: { status: { name: 'Up Next' } },
      'Due Date': { date: { start: '2026-11-18', end: null, time_zone: null } },
      Select: { multi_select: [{ name: 'Personal' }] },
    },
    ...over,
  };
}

test('every data endpoint rejects a missing or wrong key', async () => {
  const calls = stubFetch(() => ({}));
  const cases = [
    [sync, req({ key: null, query: { since: '2026-10-01' } })],
    [sync, req({ key: 'nope', query: { since: '2026-10-01' } })],
    [push, req({ method: 'POST', key: null, body: { patch: { text: 'x' } } })],
    [archive, req({ method: 'POST', key: 'nope', body: { notionId: ID } })],
    [events, req({ method: 'POST', key: null, body: { feeds: [] } })],
    [google, req({ key: null, query: { action: 'list' } })],
  ];
  for (const [handler, r] of cases) {
    const res = mockRes();
    await handler(r, res);
    assert.equal(res.statusCode, 401);
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.equal(res.headers['access-control-allow-origin'], undefined);
  }
  assert.equal(calls.length, 0, 'nothing reached Notion or Google');
});

test('fails closed when APP_KEY is not configured', async () => {
  const saved = process.env.APP_KEY;
  delete process.env.APP_KEY;
  try {
    const res = mockRes();
    await sync(req({ key: 'anything', query: { since: '2026-10-01' } }), res);
    assert.equal(res.statusCode, 500);
    assert.equal(res.body.code, 'no_app_key');
  } finally {
    process.env.APP_KEY = saved;
  }
});

test('wrong method is 405', async () => {
  const res = mockRes();
  await push(req({ method: 'GET' }), res);
  assert.equal(res.statusCode, 405);
});

test('sync filters to open or recent tasks and passes dates through untouched', async () => {
  const calls = stubFetch(() => ({ json: { results: [page()], has_more: false } }));
  const res = mockRes();
  await sync(req({ query: { since: '2026-10-19' } }), res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(calls[0].body.filter, {
    or: [
      { property: 'Status', status: { does_not_equal: 'Done' } },
      { property: 'Due Date', date: { on_or_after: '2026-10-19' } },
    ],
  });
  assert.deepEqual(calls[0].body.sorts, [{ timestamp: 'created_time', direction: 'ascending' }]);
  assert.equal(res.body.complete, true);
  assert.deepEqual(res.body.tasks[0], {
    notionId: ID, text: 'Board meeting', status: 'Up Next',
    due: { start: '2026-11-18', end: null, tz: null },
    created: '2026-11-01T10:00:00.000Z', lastEdited: '2026-11-02T10:00:00.000Z',
  });
  assert.ok(res.headers.etag);
});

test('sync answers 304 for a matching ETag, including a weak one', async () => {
  stubFetch(() => ({ json: { results: [page()], has_more: false } }));
  const first = mockRes();
  await sync(req({ query: { since: '2026-10-19' } }), first);
  const again = mockRes();
  await sync(req({ query: { since: '2026-10-19' }, headers: { 'if-none-match': 'W/' + first.headers.etag } }), again);
  assert.equal(again.statusCode, 304);
});

test('sync reports an incomplete list when the page cap is hit', async () => {
  stubFetch(() => ({ json: { results: [page()], has_more: true, next_cursor: 'c' } }));
  const res = mockRes();
  await sync(req({ query: { since: '2026-10-19' } }), res);
  assert.equal(res.body.complete, false);
  assert.equal(res.body.tasks.length, 10);
});

test('sync rejects a bad since', async () => {
  const res = mockRes();
  await sync(req({ query: { since: 'yesterday' } }), res);
  assert.equal(res.statusCode, 400);
});

test('push writes only the fields in the patch', async () => {
  const calls = stubFetch(() => ({ json: page() }));
  const res = mockRes();
  await push(req({ method: 'POST', body: { notionId: ID, patch: { status: 'In progress' } } }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(calls[0].method, 'PATCH');
  assert.ok(calls[0].url.endsWith(`/pages/${ID}`));
  assert.deepEqual(calls[0].body, { properties: { Status: { status: { name: 'In progress' } } } });
  assert.equal(res.body.task.notionId, ID);
});

test('push maps due dates, keeps time zones, and clears with null', async () => {
  const calls = stubFetch(() => ({ json: page() }));
  await push(req({ method: 'POST', body: { notionId: ID, patch: { due: { start: '2026-11-20T09:00:00.000', end: null, tz: 'America/Chicago' } } } }), mockRes());
  assert.deepEqual(calls[0].body.properties['Due Date'], { date: { start: '2026-11-20T09:00:00.000', end: null, time_zone: 'America/Chicago' } });
  await push(req({ method: 'POST', body: { notionId: ID, patch: { due: null } } }), mockRes());
  assert.deepEqual(calls[1].body.properties['Due Date'], { date: null });
});

test('push creates in the database and never writes Select, Project or Timeframe', async () => {
  const calls = stubFetch(() => ({ json: page() }));
  const res = mockRes();
  await push(req({ method: 'POST', body: { patch: { text: '  Call Aaron  ', due: { start: '2026-11-19', end: null } } } }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(calls[0].method, 'POST');
  assert.ok(calls[0].url.endsWith('/pages'));
  assert.equal(calls[0].body.parent.database_id, '2463401f1a9980faad27000b91c4691a');
  assert.deepEqual(Object.keys(calls[0].body.properties).sort(), ['Due Date', 'Task']);
  assert.equal(calls[0].body.properties.Task.title[0].text.content, 'Call Aaron');
});

test('push rejects bad input before calling Notion', async () => {
  const calls = stubFetch(() => ({ json: page() }));
  const bad = [
    { patch: { due: { start: '2026-11-19' } } },                 // create without text
    { notionId: ID, patch: {} },                                   // empty patch
    { notionId: ID, patch: { status: 'Someday' } },                // unknown status
    { notionId: ID, patch: { text: '   ' } },                      // blank text
    { notionId: ID, patch: { text: 'x'.repeat(2001) } },           // too long
    { notionId: ID, patch: { category: 'Personal' } },             // field the app may not write
    { notionId: ID, patch: { due: { start: 'next week' } } },      // bad date
    { notionId: '../databases/abc', patch: { text: 'x' } },        // id that would escape the URL
    { notionId: ID, patch: 'text' },                               // not an object
  ];
  for (const body of bad) {
    const res = mockRes();
    await push(req({ method: 'POST', body }), res);
    assert.equal(res.statusCode, 400, JSON.stringify(body));
  }
  assert.equal(calls.length, 0);
});

test('push passes Notion errors through with their status and code', async () => {
  stubFetch(() => ({ status: 429, json: { code: 'rate_limited', message: 'Slow down' } }));
  const res = mockRes();
  await push(req({ method: 'POST', body: { notionId: ID, patch: { text: 'x' } } }), res);
  assert.equal(res.statusCode, 429);
  assert.equal(res.body.code, 'rate_limited');
});

test('archive validates the id and treats a page that is gone as success', async () => {
  let res = mockRes();
  await archive(req({ method: 'POST', body: { notionId: 'not-an-id' } }), res);
  assert.equal(res.statusCode, 400);

  const calls = stubFetch(() => ({ json: { id: ID } }));
  res = mockRes();
  await archive(req({ method: 'POST', body: { notionId: ID } }), res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(calls[0].body, { archived: true });

  stubFetch(() => ({ status: 404, json: { code: 'object_not_found', message: 'Could not find page' } }));
  res = mockRes();
  await archive(req({ method: 'POST', body: { notionId: ID } }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.gone, true);

  stubFetch(() => ({ status: 502, json: { message: 'Bad gateway' } }));
  res = mockRes();
  await archive(req({ method: 'POST', body: { notionId: ID } }), res);
  assert.equal(res.statusCode, 502);
});

test('calendar events reject bad feed URLs per feed', async () => {
  const calls = stubFetch(() => ({}));
  const res = mockRes();
  await events(req({ method: 'POST', body: { feeds: [{ id: 'a', url: 'http://example.com/x.ics' }, { id: 'b', url: 'file:///etc/passwd' }] } }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.errors.length, 2);
  assert.equal(calls.length, 0);
});

test('google events use the requested window', async () => {
  process.env.GOOGLE_CLIENT_ID = 'id';
  process.env.GOOGLE_CLIENT_SECRET = 'secret';
  process.env.GOOGLE_REFRESH_TOKEN = 'refresh';
  const calls = stubFetch(call => call.url.includes('oauth2')
    ? { json: { access_token: 't', expires_in: 3600 } }
    : { json: { items: [{ id: 'e1', summary: 'Staff meeting', start: { dateTime: '2026-12-10T15:00:00-05:00' }, end: { dateTime: '2026-12-10T16:00:00-05:00' } }] } });
  const res = mockRes();
  await google(req({ query: { action: 'events', ids: 'primary', tz: 'America/New_York', from: '2026-12-07', to: '2026-12-13' } }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['cache-control'], 'no-store');
  const evCall = calls.find(c => c.url.includes('/events?'));
  const qs = new URL(evCall.url).searchParams;
  assert.equal(qs.get('timeMin'), '2026-12-06T00:00:00.000Z');
  assert.equal(qs.get('timeMax'), '2026-12-14T23:59:59.999Z');
  assert.equal(res.body.events[0].date, '2026-12-10');
});
