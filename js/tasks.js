// What the user can do to a task. Each action works out the Notion fields to
// change and hands them to sync.js; nothing here talks to the server.

import { state, getTask, newId, setOrder, isOpen, tasksForDay, tasksForStatus } from './store.js';
import { persist, enqueueCreate, enqueueDelete } from './sync.js';
import { today, dayOf, shiftDue, diffDays, dueOn } from './dates.js';

// The three statuses shown as lists in the drawer.
export const LIST_STATUSES = ['In progress', 'Up Next', 'Waiting on'];

const MAX_TEXT = 2000;

// Add to a day (`day`) or to a status list (`status`).
export function addTask({ text, day = null, status = null }) {
  const clean = String(text || '').trim().slice(0, MAX_TEXT);
  if (!clean) return null;
  const task = {
    id: newId(),
    notionId: null,
    text: clean,
    status: status || 'Not started',
    due: day ? dueOn(day) : null,
    created: new Date().toISOString(),
  };
  // New tasks go at the bottom of what is on screen now.
  const shown = day ? tasksForDay(day, today()) : tasksForStatus(status);
  state.tasks.push(task);
  setOrder(day ? `d:${day}` : `s:${status}`, [...shown.map(t => t.id), task.id]);

  // A task added to a day leaves Status out so Notion applies its default.
  const patch = { text: clean };
  if (task.due) patch.due = task.due;
  if (status) patch.status = status;
  enqueueCreate(task.id, patch);
  return task;
}

// Clearing the text deletes the task.
export function editText(id, text) {
  const t = getTask(id);
  if (!t) return;
  const clean = String(text || '').trim().slice(0, MAX_TEXT);
  if (!clean) return removeTask(id);
  if (clean !== t.text) persist(id, { text: clean });
}

export function removeTask(id) {
  enqueueDelete(id);
}

// Complete or reopen. Completing a task that has no date, or is overdue, also
// dates it today, so it stays visible (struck through) on the day it was done.
// Reopening restores the earlier status, and the earlier date if it was moved.
// Returns true when the task is now done.
export function toggleDone(id) {
  const t = getTask(id);
  if (!t) return false;
  const now = today();

  if (isOpen(t)) {
    const patch = { status: 'Done' };
    t.prevStatus = t.status;
    const d = dayOf(t.due);
    if (!d || d < now) {
      t.prevDue = t.due || null;
      t.stampedDay = now;
      patch.due = t.due ? shiftDue(t.due, diffDays(d, now)) : dueOn(now);
    } else {
      delete t.prevDue;
      delete t.stampedDay;
    }
    persist(id, patch);
    return true;
  }

  const patch = { status: t.prevStatus && t.prevStatus !== 'Done' ? t.prevStatus : 'Not started' };
  if (t.stampedDay && 'prevDue' in t && dayOf(t.due) === t.stampedDay) patch.due = t.prevDue;
  delete t.prevStatus;
  delete t.prevDue;
  delete t.stampedDay;
  persist(id, patch);
  return false;
}

// Move to a day. Dropping an overdue task onto today leaves its date alone.
export function moveToDay(id, day) {
  const t = getTask(id);
  if (!t) return;
  const now = today();
  const current = dayOf(t.due);
  const shown = current && current < now && isOpen(t) ? now : current;
  if (shown === day) return;
  persist(id, { due: t.due ? shiftDue(t.due, diffDays(current, day)) : dueOn(day) });
}

export function setStatus(id, status) {
  const t = getTask(id);
  if (!t || t.status === status) return;
  delete t.prevStatus;
  delete t.prevDue;
  delete t.stampedDay;
  persist(id, { status });
}
