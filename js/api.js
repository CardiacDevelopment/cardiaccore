// The one place that talks to the server. Every request carries the app key;
// a 401 means the key is missing or wrong, and the app asks for it again.
// In demo mode (?mock=1) requests go to the in-browser fake server instead.

import { MOCK, storage } from './store.js';
import * as mock from './mock.js';

export class ApiError extends Error {
  constructor(status, data = {}) {
    super(data.error || (status ? `Server error ${status}` : 'Could not reach the server'));
    this.status = status;          // 0 means the request never got an answer
    this.code = data.code || (status ? 'error' : 'network');
  }
}

let appKey = MOCK ? 'demo' : storage.get('key', '');
let onLocked = () => {};

export const hasKey = () => !!appKey;
export function setAppKey(key) {
  appKey = String(key || '').trim();
  storage.set('key', appKey);
}
export function whenLocked(fn) {
  onLocked = fn;
}

async function transport(method, path, body, etag) {
  if (MOCK) return mock.handle(method, path, body, etag);
  const headers = { 'x-app-key': appKey, Accept: 'application/json' };
  if (body) headers['Content-Type'] = 'application/json';
  if (etag) headers['If-None-Match'] = etag;
  const res = await fetch(path, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
  });
  if (res.status === 304) return { status: 304, data: null, etag };
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  return { status: res.status, data, etag: res.headers.get('ETag') };
}

// Resolves { status, data, etag } for 2xx and 304; throws ApiError otherwise.
export async function call(method, path, { body, etag } = {}) {
  let res;
  try {
    res = await transport(method, path, body, etag);
  } catch {
    throw new ApiError(0);
  }
  if (res.status >= 400) {
    if (res.status === 401) onLocked();
    throw new ApiError(res.status, res.data || {});
  }
  return res;
}
