# Cardiac

A personal week planner. Days run across the screen as columns of to-dos, with
three lists underneath (In progress, Up Next, Waiting on). Everything syncs
two-way with a Notion task database, and calendar events show read-only at the
top of each day.

It is a plain web app with no build step: static files plus a few Vercel
serverless functions. Install it to the Mac Dock from Safari (File → Add to
Dock) or Chrome (Install).

## Using it

- **Add:** click an empty line in a day or a list and type. Enter adds it and
  keeps the line ready for the next one.
- **Complete:** click a to-do. Click again to reopen it.
- **Edit:** double-click. Clear the text to delete it, or use × on hover.
- **Move:** drag between days, between lists, or from a list onto a day.
- **Browse days:** ‹ › slide one day and « » slide one screenful. A sideways
  two-finger swipe (or Shift + scroll wheel) glides through the days and
  settles on a whole day.
- **Scroll:** the whole page scrolls. Days share the height of the busiest
  one shown, and the lists sit below them. The chevron collapses the lists so
  the days fill the window.
- **Search:** the magnifier, or `/`. With nothing typed it lists to-dos that
  have no date and are not in a list.
- **Keys:** ← → move a day, Shift ← → a screenful, `T` today. On a focused to-do,
  Space completes, Enter edits, Delete removes.

Preferences (bottom left) cover accent colour, 1/3/5/7 days, text size,
spacing, completed to-dos, bullets, start on today or yesterday, ruled lines,
light or dark, celebrations, and calendars. They are saved per device.

## How it maps to Notion

| App | Notion property |
|---|---|
| Text | `Task` (title) |
| Day | `Due Date` |
| Done | `Status` = Done |
| List | `Status` = In progress, Up Next or Waiting on |

The app writes only those three properties. `Select`, `Project`, `Timeframe`
and anything else set in Notion are never changed.

- To-dos from past days that are not done show under today. Their date in
  Notion is not changed unless you move or complete them.
- Completing a to-do that has no date, or is overdue, dates it today so it
  stays visible (struck through) on the day it was done. Reopening it restores
  the earlier status and date.
- A to-do added to a day gets Notion's default status (Not started).
- Order within a day or list is kept on each device; Notion has no field for it.

## Setup

Environment variables in Vercel (Preview and Production):

| Name | Purpose |
|---|---|
| `APP_KEY` | Shared key the app sends with every request. Choose a long random value. |
| `NOTION_TOKEN` | Notion internal integration token. |
| `NOTION_DATABASE_ID` | The task database id. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN` | Optional, for Google Calendar. |

The first time the app opens on a device it asks for the app key and keeps it
on that device.

**Google Calendar (optional).** Create an OAuth client in Google Cloud with
the Calendar API enabled and the redirect URI
`https://<your domain>/api/google/callback`. Set the client id and secret,
visit `/api/google/auth`, approve, and copy the refresh token from the page
into `GOOGLE_REFRESH_TOKEN`.

**iCal feeds** are added in Preferences → Calendars and stored on the device.

## API

Every data endpoint requires the `x-app-key` header and returns
`Cache-Control: no-store`.

| Route | Purpose |
|---|---|
| `GET /api/notion/sync?since=YYYY-MM-DD` | Open tasks plus tasks due on or after `since`. Returns `{ tasks, complete }` with an ETag. |
| `POST /api/notion/push-task` | `{ notionId?, patch: { text?, status?, due? } }`. Creates without `notionId`, otherwise updates only the fields given. |
| `POST /api/notion/archive-task` | `{ notionId }`. Archives the page; an already-gone page counts as success. |
| `POST /api/calendar/events` | `{ feeds: [{ id, url }], tz, from, to }`. Expands iCal feeds over the window. |
| `GET /api/calendar/google` | `?action=list`, or `?action=events&ids=…&tz=…&from=…&to=…`. |
| `GET /api/google/auth`, `/api/google/callback` | One-time Google consent; not key-protected. |

## Local development

Serve the folder with any static server and open demo mode, which uses a
pretend database in the browser and never touches Notion:

```bash
python3 -m http.server 3456
```

Then open `http://localhost:3456/?mock=1`. In the browser console,
`cardiac.mock.offline = true` simulates losing the network,
`cardiac.mock.failNext = 2` fails the next two requests, and
`cardiac.mock.loseNextResponse = true` drops the answer to the next write.
Preferences → Notion sync has buttons for going offline and resetting demo data.

Run the tests (Node 22 or later, no packages needed):

```bash
node --test 'tests/*.test.*'
```

## Files

```
index.html       page shell
styles.css       all styling
js/main.js       start-up and event wiring
js/store.js      tasks, order, storage
js/tasks.js      what the user can do to a task
js/sync.js       outbox, pull and merge with Notion
js/api.js        requests and the app key
js/mock.js       demo-mode fake server
js/calendar.js   calendar events and settings
js/render.js     day columns and lists
js/dnd.js        drag and drop
js/strip.js      sliding and swiping the row of days
js/prefs.js      preferences
js/search.js     search panel
js/dates.js      local-time date helpers
api/             Vercel functions
tests/           node --test suites
```

The previous version of the app (dashboard, news page, phone layout) is kept
at the git tag `v1-archive`.
