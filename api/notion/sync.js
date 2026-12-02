// GET /api/notion/sync?since=YYYY-MM-DD
//
// Returns every task the planner can show: open tasks (any status but Done)
// plus tasks due on or after `since`, which keeps recently completed ones
// visible in their day columns. The client sends today minus 30 days.
//
// Response: { tasks: [row], complete } where `complete` is false if the
// page cap was hit. The client only removes tasks it no longer sees when the
// list is complete.

const crypto = require('crypto');
const { guard } = require('../_lib/auth');
const { YMD_RE, getConfig, notionFetch, rowFromPage, sendError, httpError } = require('../_lib/notion');

const MAX_PAGES = 10; // 100 rows per page, so a 1,000-task cap

module.exports = async function handler(req, res) {
  if (!guard(req, res, 'GET')) return;

  try {
    const since = String((req.query && req.query.since) || '');
    if (!YMD_RE.test(since)) throw httpError(400, 'since must be YYYY-MM-DD', 'bad_request');

    const { token, databaseId } = getConfig();
    const tasks = [];
    let cursor = null;
    let pages = 0;

    do {
      const body = {
        page_size: 100,
        filter: {
          or: [
            { property: 'Status', status: { does_not_equal: 'Done' } },
            { property: 'Due Date', date: { on_or_after: since } },
          ],
        },
        // Creation order is stable while paging; last-edited order is not.
        sorts: [{ timestamp: 'created_time', direction: 'ascending' }],
      };
      if (cursor) body.start_cursor = cursor;

      const data = await notionFetch(`/databases/${databaseId}/query`, { token, method: 'POST', body });
      for (const page of data.results || []) {
        if (page.archived || page.in_trash) continue;
        tasks.push(rowFromPage(page));
      }
      cursor = data.has_more ? data.next_cursor : null;
      pages += 1;
    } while (cursor && pages < MAX_PAGES);

    const payload = JSON.stringify({ tasks, complete: !cursor });

    // Conditional GET: the client polls often and nearly always already has
    // this exact body. lastEdited on every row makes any Notion edit change it.
    const etag = '"' + crypto.createHash('sha1').update(payload).digest('hex') + '"';
    res.setHeader('ETag', etag);
    const ifNoneMatch = String(req.headers['if-none-match'] || '').replace(/^W\//, '');
    if (ifNoneMatch && ifNoneMatch === etag) {
      res.status(304).end();
      return;
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.status(200).send(payload);
  } catch (err) {
    sendError(res, err);
  }
};
