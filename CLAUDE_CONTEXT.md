# Cardiac: context for coding sessions

Read README.md first for what the app does and how it maps to Notion.

## Shape

- Static files (`index.html`, `styles.css`, `js/*.js` as plain ES modules) plus
  CommonJS Vercel functions in `api/`. No framework, no build, no npm
  dependencies. `js/package.json` marks `js/` as ES modules; never add a root
  `package.json` with `"type": "module"`, because `api/` is CommonJS.
- Desktop first. Below 760px wide the app shows one day at a time. A real
  phone layout is a later phase.
- The pre-November 2026 app (dashboard, news hub, Gmail, Tiller, markets,
  Month view, phone gestures) lives only at tag `v1-archive`.

## Rules that keep data safe

1. **All writes go through `persist`, `enqueueCreate` or `enqueueDelete` in
   `js/sync.js`.** Never call the API to change a task from anywhere else.
2. **The server does no date arithmetic.** Dates pass through as Notion stores
   them; `js/dates.js` works in the browser's local time. Moving a day shifts
   start and end by whole days so times and ranges survive.
3. **Field-level writes only.** `push-task` writes `Task`, `Status` and
   `Due Date` when present in the patch, and nothing else.
4. **Pulls never clobber pending work.** A pull runs only with an empty
   outbox, is discarded if anything changed locally while it was in flight,
   and skips tasks acknowledged in the last 30 seconds.
5. **Local removal needs a complete list** (`complete: true` from the
   server), and an empty answer never removes more than five tasks.
6. **Creates are retry-safe.** A create whose answer was lost is adopted by
   matching text and creation time before it is ever re-sent.
7. Demo mode (`?mock=1`) uses the `cc2mock.` storage prefix and the fake
   server in `js/mock.js`. Real data uses `cc2.`. Keep them apart.

## Security

- Every data endpoint goes through `guard()` in `api/_lib/auth.js` (shared
  `APP_KEY`, fails closed, `no-store`, no CORS). Validate any id before it goes
  into a URL (`isNotionId`).
- The repo is public. Never commit tokens, database ids, or personal task text.
- Inline `on*=` handlers are not used (module functions are not global); markup
  uses `data-action`, `data-nav`, `data-pref`, `data-cal` and delegated
  listeners in `js/main.js`. Escape everything with `escapeHtml`.

## Before presenting a change

- `node --check` on every changed JS file.
- `node --test 'tests/*.test.*'`.
- Load `http://localhost:3456/?mock=1` and exercise the change; check the
  console for errors.
- Do not run anything against the real Notion database without the owner's
  say-so.
