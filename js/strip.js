// Slides the row of day columns sideways.
//
// The row holds the visible days plus a buffer of days on each side, and is
// moved with a CSS transform (the way TeuxDeux does it). Arrow buttons and keys
// slide it by whole days over half a second. A trackpad swipe, or Shift with a
// mouse wheel, moves it with the fingers and then settles on the nearest day.
// When a move finishes, onCommit(days) tells the app to shift its start date;
// the app redraws and the row snaps back to its resting position unseen.

const SLIDE = 'transform 0.5s ease-in-out';
const SNAP = 'transform 0.3s ease-out';
const SWIPE_IDLE_MS = 140;

export function createStrip({ viewport, strip, cols, buffer, onCommit, onMove }) {
  let pending = 0;          // whole days the current slide is heading to
  let dragPx = 0;           // live offset while a swipe is under way
  let animating = false;
  let swiping = false;
  let idleTimer = null;
  let fallbackTimer = null;

  const reduced = () => !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const colWidth = () => viewport.clientWidth / cols();

  function apply(transition) {
    const shift = -((buffer() + pending) * 100) / cols();
    strip.style.transition = transition || 'none';
    strip.style.transform = `translateX(calc(${shift}% + ${dragPx}px))`;
    onMove?.(visibleRange());
  }

  // Which slots (0-based, buffer included) are at least partly on screen now,
  // plus the ones a slide is heading to.
  function visibleRange() {
    const n = cols();
    const offsetCols = -dragPx / (colWidth() || 1);
    const from = Math.floor(buffer() + Math.min(0, pending) + offsetCols);
    const to = Math.ceil(buffer() + n + Math.max(0, pending) + offsetCols) - 1;
    return { from, to };
  }

  function settle() {
    clearTimeout(fallbackTimer);
    if (!animating) return;
    animating = false;
    const moved = pending;
    pending = 0;
    dragPx = 0;
    apply(null);
    // Read layout so the jump back is applied before the redraw is painted.
    void strip.offsetWidth;
    if (moved) onCommit(moved);
    else onMove?.(visibleRange());
  }

  function animate(transition, ms) {
    animating = true;
    apply(transition);
    clearTimeout(fallbackTimer);
    // transitionend does not fire when nothing moves; settle regardless.
    fallbackTimer = setTimeout(settle, ms + 80);
  }

  strip.addEventListener('transitionend', e => {
    if (e.target === strip && e.propertyName === 'transform') settle();
  });

  // Slide by n whole days. Calls made during a slide add up and carry on from
  // wherever the row is.
  function slideBy(n) {
    if (!n) return;
    if (swiping) finishSwipe(true);
    const total = pending + n;
    if (reduced() || Math.abs(total) > buffer()) {
      // Too far to slide through the buffer: jump straight there.
      clearTimeout(fallbackTimer);
      animating = false;
      pending = 0;
      dragPx = 0;
      apply(null);
      onCommit(total);
      return;
    }
    pending = total;
    animate(SLIDE, 500);
  }

  function finishSwipe(instant) {
    clearTimeout(idleTimer);
    swiping = false;
    const k = Math.round(-dragPx / colWidth());
    pending = k;
    dragPx = 0;
    if (instant || reduced()) {
      animating = true;
      settle();
    } else {
      animate(SNAP, 300);
    }
  }

  viewport.addEventListener('wheel', e => {
    if (e.ctrlKey) return; // pinch-zoom
    let dx = e.deltaX;
    let dy = e.deltaY;
    if (e.shiftKey && Math.abs(dx) < Math.abs(dy)) {
      dx = dy;
      dy = 0;
    }
    // Mostly vertical: leave it to the page, unless a swipe is already going.
    if (!swiping && Math.abs(dx) <= Math.abs(dy)) return;
    e.preventDefault();
    if (e.deltaMode === 1) dx *= 16;
    else if (e.deltaMode === 2) dx *= viewport.clientWidth;

    if (!swiping) {
      // Take over from any slide in progress at its finishing point.
      if (animating) {
        clearTimeout(fallbackTimer);
        animating = false;
        const moved = pending;
        pending = 0;
        apply(null);
        if (moved) onCommit(moved);
      }
      swiping = true;
    }

    dragPx -= dx;
    // Stay inside the drawn buffer: once a swipe has travelled most of it,
    // move the start date and carry on from the same place on screen.
    const w = colWidth();
    const limit = Math.max(1, buffer() - 1) * w;
    if (Math.abs(dragPx) > limit) {
      const k = Math.trunc(-dragPx / w);
      dragPx += k * w;
      apply(null);
      onCommit(k);
    }
    apply(null);
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => finishSwipe(false), SWIPE_IDLE_MS);
  }, { passive: false });

  return {
    slideBy,
    // Back to the resting position, e.g. after a jump or a change of columns.
    reset() {
      if (animating || swiping) return;
      pending = 0;
      dragPx = 0;
      apply(null);
    },
    cancel() {
      clearTimeout(idleTimer);
      clearTimeout(fallbackTimer);
      animating = false;
      swiping = false;
      pending = 0;
      dragPx = 0;
      apply(null);
    },
    isMoving: () => animating || swiping,
    // Days still to travel in the current slide (not yet committed).
    pendingDays: () => pending,
    visibleRange,
  };
}
