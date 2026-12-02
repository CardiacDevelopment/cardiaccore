// Request guard for every data endpoint.
//
// The app is single-user and its endpoints read and write a private Notion
// database and calendar, so each request must carry the shared key from the
// APP_KEY env var in an `x-app-key` header. No CORS headers are sent: the app
// is served from the same origin, and nothing else should be calling these.
//
// guard(req, res, method) returns the parsed JSON body (or {} for GET) when the
// request may proceed, and null after it has already sent the error response.

const crypto = require('crypto');

function sha256(s) {
  return crypto.createHash('sha256').update(String(s)).digest();
}

function keyMatches(given, expected) {
  // Hash both sides so timingSafeEqual always compares equal-length buffers.
  return crypto.timingSafeEqual(sha256(given), sha256(expected));
}

function readBody(req) {
  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = null; }
  }
  return body && typeof body === 'object' && !Array.isArray(body) ? body : {};
}

function guard(req, res, method) {
  // Never let a CDN or browser cache answer for a request that needs the key.
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== method) {
    res.setHeader('Allow', method);
    res.status(405).json({ error: 'Method not allowed', code: 'method_not_allowed' });
    return null;
  }

  const expected = process.env.APP_KEY;
  if (!expected) {
    res.status(500).json({ error: 'APP_KEY is not set on the server', code: 'no_app_key' });
    return null;
  }

  const given = req.headers['x-app-key'];
  if (!given || !keyMatches(given, expected)) {
    res.status(401).json({ error: 'Missing or wrong app key', code: 'unauthorized' });
    return null;
  }

  return method === 'GET' ? {} : readBody(req);
}

module.exports = { guard };
