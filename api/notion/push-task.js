// POST /api/notion/push-task
// Body: { notionId?, patch: { text?, status?, due? } }
//
// Without notionId, creates a task (text required). With notionId, updates
// only the fields present in the patch. `due` is null (clears the date) or
// { start, end, tz } exactly as /api/notion/sync returned it.
//
// Response: { task: row } in the same shape as /api/notion/sync.

const { guard } = require('../_lib/auth');
const {
  getConfig, notionFetch, rowFromPage, isNotionId, propsFromPatch, sendError, httpError,
} = require('../_lib/notion');

module.exports = async function handler(req, res) {
  const body = guard(req, res, 'POST');
  if (!body) return;

  try {
    const { notionId, patch } = body;
    if (notionId != null && !isNotionId(notionId)) throw httpError(400, 'notionId is not a valid id', 'bad_request');

    const properties = propsFromPatch(patch, { creating: !notionId });
    const { token, databaseId } = getConfig();

    const page = notionId
      ? await notionFetch(`/pages/${notionId}`, { token, method: 'PATCH', body: { properties } })
      : await notionFetch('/pages', {
          token,
          method: 'POST',
          body: { parent: { database_id: databaseId }, properties },
        });

    res.status(200).json({ task: rowFromPage(page) });
  } catch (err) {
    sendError(res, err);
  }
};
