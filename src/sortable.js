// @ts-check
// Lists and table rows that can be put in another order (#562): dragged, by the item or by its
// handle, or moved a place at a time with Alt+Up and Alt+Down on anything focused in an item.
// Built like the table's column moves (src/table.js): pointer events, a drag only once the
// pointer strays further than a click does, and the click that ends a drag swallowed. The item
// being dragged moves among the others as the pointer passes their middles, so it is its own
// placeholder, the size it is, and shows where it will land. Escape, or a cancelled pointer,
// puts it back.
//
// The items are found when they are used, so items added later need nothing done. Nothing is
// given a role: a table's rows and a list's items are what they are (a11y.spec.js).

const INTERACTIVE = 'input, select, textarea, [contenteditable="true"], [contenteditable=""]';

/**
 * Where a dragged item goes (#616, moved out of the pointer handler so it can be tested): the
 * index, among the other items, of the first whose middle is below the pointer, or -1 when the
 * pointer is past them all (the item goes last)
 * @param {{ top: number, height: number }[]} rects The other items' boxes, in order
 * @param {number} y The pointer's vertical position
 */
export function dropIndex(rects, y) {
  return rects.findIndex(r => y < r.top + r.height / 2);
}

/**
 * @typedef {object} SortableOptions
 * @property {string} [items] the items' selector, matched among the container's children (all of them, if left out)
 * @property {string} [handle] a selector for the part of an item that drags it (the whole item, if left out)
 * @property {(item: HTMLElement, from: number, to: number) => void} [onMove] after an item has moved
 * @property {(item: HTMLElement) => string} [label] what an item is called, for the announcement
 * @property {(message: string) => void} [announce] tells assistive technology where an item went
 */

/**
 * @param {HTMLElement} container the items' parent
 * @param {SortableOptions} [options]
 * @returns {{ move: (item: HTMLElement, by: number) => boolean, destroy: () => void }}
 */
export function sortable(container, options = {}) {
  const { items: selector, handle, onMove, label, announce } = options;
  /** @returns {HTMLElement[]} */
  const itemsOf = () => /** @type {HTMLElement[]} */ (Array.from(container.children)).filter(el => !selector || el.matches(selector));
  /** @param {EventTarget | null} target */
  const itemAt = target => {
    if (!(target instanceof Element)) return null;
    let el = target;
    while (el.parentElement && el.parentElement !== container) el = el.parentElement;
    return el.parentElement === container && el instanceof HTMLElement && (!selector || el.matches(selector)) ? el : null;
  };

  /** @param {HTMLElement} item @param {number} from */
  const moved = (item, from) => {
    const all = itemsOf(), to = all.indexOf(item);
    if (to === from) return;
    if (onMove) onMove(item, from, to);
    if (announce) announce(`${label ? label(item) : (item.textContent || '').trim()} moved to position ${to + 1} of ${all.length}.`);
  };

  // One place up (by -1) or down (by 1). The neighbor moves, not the item, so what has the
  // focus in the item keeps it.
  /** @param {HTMLElement} item @param {number} by */
  function move(item, by) {
    const all = itemsOf(), from = all.indexOf(item), other = all[from + by];
    if (from < 0 || !other) return false;
    if (by < 0) item.after(other); else item.before(other);
    moved(item, from);
    return true;
  }

  /** @param {KeyboardEvent} event */
  const onKey = event => {
    if (!event.altKey || event.ctrlKey || event.metaKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
    const item = itemAt(event.target);
    if (!item) return;
    event.preventDefault();
    move(item, event.key === 'ArrowUp' ? -1 : 1);
  };

  // (Named for assistive technology where the focus goes, in an item added at any time)
  /** @param {FocusEvent} event */
  const onFocus = event => {
    const target = event.target;
    if (target instanceof HTMLElement && itemAt(target) && !target.hasAttribute('aria-keyshortcuts')) target.setAttribute('aria-keyshortcuts', 'Alt+ArrowUp Alt+ArrowDown');
  };

  /** @param {PointerEvent} event */
  const onDown = event => {
    if (event.button !== 0 || !(event.target instanceof Element)) return;
    const item = itemAt(event.target);
    if (!item) return;
    if (handle) {
      const grip = event.target.closest(handle);
      if (!grip || !item.contains(grip)) return;
    } else if (event.target.closest(INTERACTIVE)) {
      // (A menu, a box or a name being typed keeps the pointer for itself)
      return;
    }
    const startY = event.clientY, from = itemsOf().indexOf(item), next = item.nextSibling;
    let dragging = false;
    /** @param {PointerEvent} e */
    const drag = e => {
      if (!dragging && Math.abs(e.clientY - startY) < 6) return;
      if (!dragging) {
        dragging = true;
        item.classList.add('mt-sort-dragging');
        container.classList.add('mt-sorting');
        const selection = document.getSelection();
        if (selection) selection.removeAllRanges();
      }
      e.preventDefault();
      // The place: before the first other item whose middle is below the pointer
      const others = itemsOf().filter(el => el !== item);
      const at = dropIndex(others.map(el => el.getBoundingClientRect()), e.clientY);
      const before = at < 0 ? undefined : others[at];
      if (before) { if (item.nextElementSibling !== before) before.before(item); }
      else if (others.length) { const last = others[others.length - 1]; if (last.nextElementSibling !== item) last.after(item); }
    };
    /** @param {Event} e */
    const end = e => {
      document.removeEventListener('pointermove', drag);
      document.removeEventListener('pointerup', end);
      document.removeEventListener('pointercancel', end);
      document.removeEventListener('keydown', escape, true);
      if (!dragging) return;
      item.classList.remove('mt-sort-dragging');
      container.classList.remove('mt-sorting');
      // (The click that ends a drag doesn't press what it ends on)
      /** @param {Event} c */
      const swallow = c => { c.stopPropagation(); c.preventDefault(); };
      container.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => container.removeEventListener('click', swallow, { capture: true }), 0);
      if (e.type === 'pointerup') moved(item, from);
      else container.insertBefore(item, next && next.parentNode === container ? next : null);
    };
    /** @param {KeyboardEvent} e */
    const escape = e => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      end(e);
    };
    // (The document hears the pointer wherever it goes on the page)
    document.addEventListener('pointermove', drag);
    document.addEventListener('pointerup', end);
    document.addEventListener('pointercancel', end);
    document.addEventListener('keydown', escape, true);
  };

  container.addEventListener('pointerdown', onDown);
  container.addEventListener('keydown', onKey);
  container.addEventListener('focusin', onFocus);
  return {
    move,
    destroy() {
      container.removeEventListener('pointerdown', onDown);
      container.removeEventListener('keydown', onKey);
      container.removeEventListener('focusin', onFocus);
    }
  };
}
