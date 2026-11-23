// Preferences: stored per device, applied as attributes and CSS variables on
// the root element so the stylesheet does the rest.

import { storage, changed } from './store.js';
import { escapeHtml } from './html.js';
import { ICONS } from './icons.js';

export const ACCENTS = [
  { name: 'Purple', value: '#8A3FFC' },
  { name: 'Red', value: '#E0301E' },
  { name: 'Pink', value: '#D6336C' },
  { name: 'Yellow', value: '#F2C12E' },
  { name: 'Green', value: '#3DBE5C' },
  { name: 'Teal', value: '#38C7A0' },
  { name: 'Black', value: '#111111' },
  { name: 'Blue', value: '#2F5BD8' },
  { name: 'Sky', value: '#6EC1F7' },
];

const CHOICES = {
  cols: [1, 3, 5, 7],
  textSize: ['s', 'm', 'l'],
  spacing: ['s', 'm', 'l'],
  bullet: ['none', 'dot', 'square', 'arrow'],
  startOn: ['today', 'yesterday'],
  theme: ['light', 'dark'],
};
const FLAGS = ['showCompleted', 'lines', 'celebrate', 'drawerOpen'];

const DEFAULTS = {
  accent: '#E0301E',
  cols: 5,
  textSize: 'm',
  spacing: 'm',
  showCompleted: true,
  bullet: 'none',
  startOn: 'today',
  lines: true,
  theme: 'light',
  celebrate: true,
  drawerOpen: true,
};

function valid(key, value) {
  if (key === 'accent') return /^#[0-9a-f]{6}$/i.test(value);
  if (CHOICES[key]) return CHOICES[key].includes(value);
  if (FLAGS.includes(key)) return typeof value === 'boolean';
  return false;
}

function load() {
  const saved = storage.get('prefs', null);
  const out = { ...DEFAULTS };
  if (!saved) {
    try {
      if (globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches) out.theme = 'dark';
    } catch { /* no media queries */ }
  }
  for (const [k, v] of Object.entries(saved || {})) if (valid(k, v)) out[k] = v;
  return out;
}

export const prefs = load();

export function setPref(key, value) {
  if (!valid(key, value) || prefs[key] === value) return;
  prefs[key] = value;
  storage.set('prefs', prefs);
  applyPrefs();
  changed();
}

function luminance(hex) {
  const n = parseInt(hex.slice(1), 16);
  const ch = [n >> 16, (n >> 8) & 255, n & 255].map(v => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

export function applyPrefs() {
  const root = document.documentElement;
  root.dataset.theme = prefs.theme;
  root.dataset.text = prefs.textSize;
  root.dataset.spacing = prefs.spacing;
  root.dataset.bullet = prefs.bullet;
  root.dataset.lines = prefs.lines ? 'on' : 'off';
  root.style.setProperty('--accent', prefs.accent);

  // Accent used for text: keep it readable against the background.
  const lum = luminance(prefs.accent);
  const tooDark = prefs.theme === 'dark' && lum < 0.06;
  const tooLight = prefs.theme === 'light' && lum > 0.6;
  root.style.setProperty('--accent-text', tooDark ? '#f2f2f2' : tooLight ? '#1d1d1f' : prefs.accent);
  // Text on an accent-filled button.
  root.style.setProperty('--on-accent', lum > 0.45 ? '#111111' : '#ffffff');

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = prefs.theme === 'dark' ? '#161618' : '#ffffff';
}

// ── Panel ────────────────────────────────────────────────────

function seg(key, label, options) {
  const buttons = options.map(([value, content, name]) => {
    const on = prefs[key] === value;
    return `<button type="button" data-pref="${key}" data-value="${escapeHtml(JSON.stringify(value))}"
      aria-pressed="${on}"${name ? ` aria-label="${escapeHtml(name)}" title="${escapeHtml(name)}"` : ''}>${content}</button>`;
  }).join('');
  return `<div class="pref-row"><span class="pref-label">${label}</span><div class="seg" role="group" aria-label="${escapeHtml(label)}">${buttons}</div></div>`;
}

export function prefsHtml() {
  const custom = !ACCENTS.some(a => a.value.toLowerCase() === prefs.accent.toLowerCase());
  const swatches = ACCENTS.map(a => {
    const on = a.value.toLowerCase() === prefs.accent.toLowerCase();
    return `<button type="button" class="swatch" style="--sw:${a.value}" data-pref="accent" data-value="${escapeHtml(JSON.stringify(a.value))}" aria-pressed="${on}" aria-label="${a.name}" title="${a.name}"></button>`;
  }).join('');
  const showHide = [[true, ICONS.eye, 'Show'], [false, ICONS.eyeOff, 'Hide']];
  return `
    <div class="swatches" role="group" aria-label="Accent colour">${swatches}
      <label class="swatch custom" title="Any colour" aria-pressed="${custom}">
        <input type="color" data-pref-input="accent" value="${escapeHtml(prefs.accent)}" aria-label="Any colour">
      </label>
    </div>
    ${seg('cols', 'Columns', [[1, '1'], [3, '3'], [5, '5'], [7, '7']])}
    ${seg('textSize', 'Text size', [['s', 'S', 'Small'], ['m', 'M', 'Medium'], ['l', 'L', 'Large']])}
    ${seg('spacing', 'Spacing', [['s', 'S', 'Compact'], ['m', 'M', 'Medium'], ['l', 'L', 'Roomy']])}
    ${seg('showCompleted', 'Completed to-dos', showHide)}
    ${seg('bullet', 'Bullet style', [['none', ICONS.none, 'None'], ['dot', ICONS.dot, 'Dot'], ['square', ICONS.square, 'Square'], ['arrow', ICONS.arrow, 'Arrow']])}
    ${seg('startOn', 'Start on', [['today', 'Today'], ['yesterday', 'Yesterday']])}
    ${seg('lines', 'Lines', showHide)}
    ${seg('theme', 'Display', [['light', `${ICONS.sun}<span>Light</span>`], ['dark', `${ICONS.moon}<span>Dark</span>`]])}
    <div class="pref-row"><span class="pref-label" id="celebrateLabel">Celebrations</span>
      <button type="button" class="switch" role="switch" aria-checked="${prefs.celebrate}" aria-labelledby="celebrateLabel"
        data-pref="celebrate" data-value="${!prefs.celebrate}"><span></span></button>
    </div>`;
}

// Click on any [data-pref] control (panel or footer).
export function handlePrefClick(el) {
  let value;
  try { value = JSON.parse(el.dataset.value); } catch { return; }
  setPref(el.dataset.pref, value);
}

export function handlePrefInput(el) {
  if (el.dataset.prefInput === 'accent') setPref('accent', el.value);
}
