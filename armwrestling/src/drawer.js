/**
 * The bottom sheet as a drawer: pull its handle down and it slides away to a
 * peek (the verdict in a match, the rep's phase and timeline in an exercise),
 * pull it up or tap the handle and it comes back. The camera reframes to the
 * room it leaves (main.js, layout). While a slider is dragged, the sheet goes
 * see-through except for that slider, so the arms can be watched as they move.
 */

const SNAP = 40; // px of pull that decides a flick
const SETTLE = 320; // ms: a little longer than the slide in app.css
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * `peek()` is how many pixels of the sheet stay up when it is down;
 * `onChange()` runs when it has settled.
 */
export function createDrawer({ sheet, handle, peek, onChange }) {
  let down = false;
  let drag = null;
  const travel = () => Math.max(0, sheet.offsetHeight - peek());
  const place = (y, moving) => {
    sheet.classList.toggle('is-dragging', moving);
    sheet.style.setProperty('--drawer-y', `${Math.round(y)}px`);
  };
  let settle = 0;
  const set = (value) => {
    down = value;
    sheet.classList.toggle('is-down', down);
    handle.setAttribute('aria-expanded', String(!down));
    handle.setAttribute('aria-label', down ? 'Развернуть панель' : 'Свернуть панель');
    place(down ? travel() : 0, false);
    // A drag may already have put it there, so no transition is sure to end: wait it out instead.
    clearTimeout(settle);
    settle = setTimeout(onChange, SETTLE);
  };

  handle.addEventListener('pointerdown', (e) => {
    drag = { y: e.clientY, t: performance.now(), from: down ? travel() : 0, moved: false };
    handle.setPointerCapture(e.pointerId);
  });
  handle.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dy = e.clientY - drag.y;
    if (Math.abs(dy) > 4) drag.moved = true;
    if (drag.moved) place(clamp(drag.from + dy, 0, travel()), true);
  });
  const end = (e) => {
    if (!drag) return;
    const dy = e.clientY - drag.y;
    const speed = dy / Math.max(1, performance.now() - drag.t); // px per ms
    if (!drag.moved) set(!down);
    else if (dy > SNAP || speed > 0.5) set(true);
    else if (dy < -SNAP || speed < -0.5) set(false);
    else set(down);
    drag = null;
  };
  handle.addEventListener('pointerup', end);
  handle.addEventListener('pointercancel', end);

  return {
    get down() {
      return down;
    },
    set,
    /** Keep the peek right after the sheet's content changes height. */
    refresh() {
      if (down) place(travel(), false);
    },
  };
}

/** See-through while `input` is dragged: everything on `sheet` fades but `keep`. */
export function scrubbing(sheet, input, keep) {
  const on = () => {
    sheet.classList.add('is-scrubbing');
    keep.classList.add('is-kept');
  };
  const off = () => {
    sheet.classList.remove('is-scrubbing');
    keep.classList.remove('is-kept');
  };
  input.addEventListener('pointerdown', on);
  input.addEventListener('pointerup', off);
  input.addEventListener('pointercancel', off);
  input.addEventListener('change', off);
  input.addEventListener('blur', off);
}
