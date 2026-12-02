// POST /api/notion/archive-task
// Body: { notionId }
//
// Archives (soft-deletes) a task. Archiving is reversible from Notion's UI.
// A page that is already gone counts as success, so a stale id never blocks
// a delete in the app.

const { guard } = require('../_lib/auth');
const { getConfig, notionFetch, isNotionId, sendError, httpError } = require('../_lib/notion');

module.exports = async function handler(req, res) {
  const body = guard(req, res, 'POST');
  if (!body) return;

  try {
    const { notionId } = body;
    if (!isNotionId(notionId)) throw httpError(400, 'notionId is not a valid id', 'bad_request');

    const { token } = getConfig();
    try {
      await notionFetch(`/pages/${notionId}`, { token, method: 'PATCH', body: { archived: true } });
    } catch (err) {
      const gone = err.status === 404 || (err.status === 400 && /archived/i.test(err.message));
      if (!gone) throw err;
      res.status(200).json({ archived: true, gone: true });
      return;
    }
    res.status(200).json({ archived: true });
  } catch (err) {
    sendError(res, err);
  }
};
