// Browser globals the app modules expect, for running them under node --test.
// Demo mode (?mock=1) routes every request to js/mock.js, so the real sync
// code runs against the fake server and nothing leaves the machine.

process.env.TZ = 'America/New_York';

class MemoryStorage {
  constructor() { this.map = new Map(); }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) { this.map.set(k, String(v)); }
  removeItem(k) { this.map.delete(k); }
  clear() { this.map.clear(); }
}

Object.defineProperty(globalThis, 'localStorage', { value: new MemoryStorage(), configurable: true, writable: true });
Object.defineProperty(globalThis, 'location', { value: { search: '?mock=1' }, configurable: true, writable: true });
