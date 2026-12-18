// @ts-check
// The app's tables: the Table, Aggregation, Cluster Growth, Cluster Changes and
// Conflicts views, and File > Recall's list of stashes. A native <table>, so it has a table's
// roles without mending, and builds its markup from elements (Trusted Types, #486).
//
// What it does:
//   - a column's header sorts by it (ascending, then descending), empty values last;
//   - columns are as wide as their contents (fit: 'content', the last taking what's left) or
//     share the width out (fit: 'fill'), and can be dragged wider or narrower;
//   - a table that lets them (onColumnsMove) has columns that can be moved: a header dragged
//     along the row, or Alt+Left and Alt+Right on its button, moves its column among those
//     beside it (a group's columns within the group);
//   - in a scrolling table, only the rows in sight are drawn, so a million links open as
//     quickly as a hundred (#417);
//   - rows a view pins (the selected nodes, say) are kept at the top, and stay in sight as
//     the rest scroll when there are only a few;
//   - footer rows (a total, say) come after the rest, unsorted, and stay in sight at the bottom;
//   - rows a view can click are a grid, reached with Tab and moved through with the arrow
//     keys: Space clicks a row, Enter opens it (as a double click does).
//
// A leaf module: it imports nothing and sets no globals. tableOf(element) finds the table
// drawn in an element, for tests and tools.

/**
 * @typedef {object} Column
 * @property {string} title Shown as text
 * @property {string} [field] The row's property it shows
 * @property {Column[]} [columns] A group: its title heads these columns
 * @property {(value: any, row: any) => (Node | string | null | undefined)} [format] A cell's
 *   content, as a Node or text. By default a value is shown as text, a list joined with commas.
 * @property {false | ((a: any, b: any) => number)} [sort] false: not sortable; or how two
 *   (non-empty) values compare. By default numbers sort as numbers and text naturally (2 before 10).
 * @property {'right'} [align]
 * @property {string} [className] Classes for its cells
 * @property {number} [width] A fixed width, in pixels
 * @property {(value: any, row: any) => string} [tooltip] A cell's tooltip
 * @property {(cell: HTMLTableCellElement, row: any) => void} [paint] Styles each of the column's
 *   cells as it is drawn, and its header (with row null): a column of a color, say
 * @property {boolean} [movable] false: the column stays where it is (in a table whose columns
 *   move). Groups themselves don't move; their columns move within them.
 */

/**
 * @typedef {object} TableOptions
 * @property {Column[]} [columns]
 * @property {any[]} [rows]
 * @property {'content' | 'fill'} [fit] Columns as wide as their contents (the default), the last
 *   taking what's left; or shared out to fill the width
 * @property {string} [maxHeight] The table scrolls beyond this (a CSS length): only a scrolling
 *   table draws just the rows in sight
 * @property {string | Node} [placeholder] Shown when there are no rows
 * @property {{ field: string, dir: 'asc' | 'desc' }} [sort] The sort to start with
 * @property {(row: any) => boolean} [pinned] Rows kept at the top
 * @property {any[]} [footer] Rows after the rest, whatever the sort (a total row, say)
 * @property {(row: any) => boolean} [isSelected] Rows marked as selected
 * @property {(tr: HTMLTableRowElement, row: any) => void} [decorate] Styles a row as it is drawn
 * @property {(event: Event, row: any) => void} [onRowClick]
 * @property {(row: any) => void} [onRowActivate] On a double click, or Enter
 * @property {boolean} [resizable] Whether columns can be resized (they can by default)
 * @property {(fields: string[]) => void} [onColumnsMove] Columns can be moved, and this hears
 *   the fields of the columns shown in their new order
 * @property {string} [label] The table's accessible name
 */

// Below this many rows, every row is drawn
const VIRTUAL_MIN = 200;
// Rows drawn beyond those in sight, above and below, so a scroll shows no gap
const OVERSCAN = 20;
// What a row is taken to be before one is measured, and how many fill a table not yet shown
const ROW_HEIGHT = 30, ROWS_UNSEEN = 40;
const MIN_WIDTH = 40;

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
export const isEmpty = value => value == null || value === '' || (typeof value === 'number' && Number.isNaN(value));

/**
 * Black or white text, whichever stands out more from a background (by WCAG's contrast ratio,
 * which always leaves one of them at 4.5:1 or more)
 * @param {{ r: number, g: number, b: number }} color
 */
export function textOn({ r, g, b }) {
  const linear = c => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const lightness = 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
  return (lightness + 0.05) / 0.05 >= 1.05 / (lightness + 0.05) ? '#000000' : '#ffffff';
}

/** The default order: numbers as numbers, anything else as text in natural order. */
export function compareValues(a, b) {
  if (typeof a === 'number' && typeof b === 'number') return a < b ? -1 : a > b ? 1 : 0;
  return collator.compare(Array.isArray(a) ? a.join(', ') : String(a), Array.isArray(b) ? b.join(', ') : String(b));
}

/**
 * The direction a click on a column's header sorts it in: ascending, then descending
 * @param {{ field: string, dir: 'asc' | 'desc' } | null} sortBy The sort now
 * @param {string | undefined} field
 * @returns {'asc' | 'desc'}
 */
export function nextSortDir(sortBy, field) {
  return sortBy && sortBy.field === field && sortBy.dir === 'asc' ? 'desc' : 'asc';
}

/**
 * The rows sorted by a column (a copy; no column, no sort), empty values last either way
 * (#616, moved out of createTable so it can be tested without a page)
 * @param {any[]} data
 * @param {Column | undefined} column The column to sort by
 * @param {{ field: string, dir: 'asc' | 'desc' } | null} sortBy
 */
export function sortRows(data, column, sortBy) {
  const order = data.slice();
  if (column && sortBy) {
    const compare = typeof column.sort === 'function' ? column.sort : compareValues;
    const dir = sortBy.dir === 'desc' ? -1 : 1, field = column.field;
    order.sort((a, b) => {
      const x = a[field], y = b[field];
      const ex = isEmpty(x), ey = isEmpty(y);
      // (Empty values go last, either way)
      if (ex || ey) return Number(ex) - Number(ey);
      return dir * compare(x, y);
    });
  }
  return order;
}

/**
 * Pinned rows go first. A few stay in sight as the rest scroll (`pins`); more than `room` would
 * hide the rest, so then they lead the rows instead.
 * @param {any[]} order
 * @param {((row: any) => boolean) | undefined} isPinned
 * @param {number} room How many pinned rows fit
 * @returns {{ pins: any[], rest: any[] }}
 */
export function splitPinned(order, isPinned, room) {
  if (!isPinned) return { pins: [], rest: order };
  const pinned = [], others = [];
  order.forEach(row => (isPinned(row) ? pinned : others).push(row));
  if (pinned.length && pinned.length <= room) return { pins: pinned, rest: others };
  return { pins: [], rest: pinned.length ? pinned.concat(others) : order };
}

/** How many pinned rows fit in a third of a table `height` tall (3 before it is shown) */
export const pinRoom = (height, rowHeight) => height ? Math.floor(height / 3 / rowHeight) : 3;

/**
 * The main rows to draw, by index: those in sight with OVERSCAN to spare, or all of them
 * @param {{ virtual: boolean, count: number, scrollTop: number, above: number, height: number, rowHeight: number }} view
 *   `above` is the header and pinned rows, which the scroll offset includes
 */
export function rowWindow({ virtual, count, scrollTop, above, height, rowHeight }) {
  if (!virtual) return { start: 0, end: count };
  const top = Math.max(0, scrollTop - above);
  const seen = height ? Math.ceil(height / rowHeight) : ROWS_UNSEEN;
  const first = Math.floor(top / rowHeight);
  return { start: Math.max(0, first - OVERSCAN), end: Math.min(count, first + seen + OVERSCAN) };
}

/**
 * Where a header dragged to `x` is let go: the index of the first column whose middle is right
 * of the pointer (the count if none), and the index the dragged column `from` ends at
 * @param {({ left: number, width: number } | null)[]} boxes The columns' headers, if drawn
 * @param {number} x
 * @param {number} from
 */
export function dropPlace(boxes, x, from) {
  let before = boxes.findIndex(h => h && x < h.left + h.width / 2);
  if (before < 0) before = boxes.length;
  return { before, to: before > from ? before - 1 : before };
}

/**
 * The row the keys move to from row `index` of `count`, clamped; undefined for any other key
 * @param {string} key
 * @param {number} index
 * @param {number} count
 * @param {number} page Rows in a page
 */
export function keyTarget(key, index, count, page) {
  const moves = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: count - 1, PageDown: index + page, PageUp: index - page };
  // Own keys only, so an inherited name such as toString is not a move (#616)
  const to = Object.hasOwn(moves, key) ? moves[key] : undefined;
  return to === undefined ? undefined : Math.max(0, Math.min(count - 1, to));
}

/**
 * Column widths given the contents' widths: dragged and fixed widths win; with `fit` 'content'
 * the last column takes what's left, and with 'fill' the rest share the room out
 * @param {{ natural: number[], dragged: (number | undefined)[], fixed: (number | undefined)[], room: number, fit: 'content' | 'fill' }} args
 */
export function fitWidths({ natural, dragged, fixed, room, fit }) {
  const widths = natural.map((n, i) => dragged[i] ?? fixed[i] ?? Math.ceil(n));
  const set = natural.map((_, i) => dragged[i] !== undefined || fixed[i] !== undefined);
  const sum = widths.reduce((a, b) => a + b, 0);
  if (room && sum < room && fit === 'content') {
    // The last column takes what's left
    widths[widths.length - 1] += room - sum;
  } else if (room && sum !== room && fit === 'fill') {
    // Columns not set by hand share out the width, in proportion to their contents
    const fixedSum = widths.reduce((a, w, i) => a + (set[i] ? w : 0), 0);
    const free = sum - fixedSum;
    if (free > 0) {
      const scale = Math.max(0, room - fixedSum) / free;
      widths.forEach((w, i) => { if (!set[i]) widths[i] = Math.max(MIN_WIDTH, Math.floor(w * scale)); });
    }
  }
  return widths;
}

const tables = new WeakMap();
/** The table drawn in an element (the one given to createTable, or its scroller). */
export const tableOf = element => tables.get(element) || null;

const make = (tag, className) => {
  const element = document.createElement(tag);
  if (className) element.className = className;
  return element;
};
export const text = value => value == null ? '' : Array.isArray(value) ? value.join(', ') : String(value);

/**
 * Draws a table in an element.
 * @param {Element | string} where The element, or a selector for it
 * @param {TableOptions} [options]
 */
export function createTable(where, options = {}) {
  const host = typeof where === 'string' ? document.querySelector(where) : where;
  const fit = options.fit || 'content';
  const resizable = options.resizable !== false;
  const interactive = !!(options.onRowClick || options.onRowActivate);
  const movable = !!options.onColumnsMove;

  const scroller = make('div', 'mt-table');
  if (options.maxHeight) {
    // (A table that scrolls can be scrolled with the keys)
    scroller.tabIndex = 0;
    scroller.style.maxHeight = options.maxHeight;
    scroller.classList.add('mt-table-scrolls');
  }
  if (!options.decorate) scroller.classList.add('mt-table-tinted');
  if (movable) scroller.classList.add('mt-table-movable');
  const table = make('table');
  if (interactive) table.setAttribute('role', 'grid');
  if (options.label) table.setAttribute('aria-label', options.label);
  const colgroup = make('colgroup'), head = make('thead');
  const pinnedBody = make('tbody', 'mt-table-pinned'), body = make('tbody'), foot = make('tfoot');
  table.append(colgroup, head, pinnedBody, body, foot);
  let footer = options.footer || [];
  const placeholder = make('p', 'mt-table-placeholder');
  placeholder.hidden = true;
  if (options.placeholder != null) placeholder.append(options.placeholder);
  scroller.append(table, placeholder);
  host.append(scroller);

  /** @type {Column[]} */
  let columns = [];
  /** @type {Column[]} */
  let leaves = [];
  /** @type {HTMLTableCellElement[]} */
  let leafHeaders = [];
  let headRows = 1;
  let data = [], order = [], pins = [], rest = [];
  let sortBy = options.sort ? { ...options.sort } : null;
  // Widths: as measured from the contents, and as the user dragged them
  let natural = null;
  const dragged = new Map();
  let rowHeight = ROW_HEIGHT, measuredRow = false;
  let range = { start: 0, end: 0 };
  // The row Tab comes to: the one last focused or clicked, or else the first drawn
  let focused = null;
  const rowOf = new WeakMap();
  let destroyed = false;

  const virtual = () => !!options.maxHeight && rest.length > VIRTUAL_MIN;
  const shown = () => pins.concat(rest);

  // The header: a row of the columns, or two when some are grouped
  function drawHead() {
    head.replaceChildren();
    colgroup.replaceChildren();
    headerOf.clear();
    leaves = columns.flatMap(c => c.columns ? c.columns : [c]);
    leafHeaders = [];
    const grouped = columns.some(c => c.columns);
    headRows = grouped ? 2 : 1;
    const top = make('tr'), bottom = grouped ? make('tr') : null;
    columns.forEach(column => {
      if (column.columns) {
        const th = make('th', 'mt-table-group');
        th.scope = 'colgroup';
        th.colSpan = column.columns.length;
        th.textContent = column.title;
        top.append(th);
        column.columns.forEach(leaf => bottom.append(leafHeader(leaf)));
      } else {
        const th = leafHeader(column);
        if (grouped) th.rowSpan = 2;
        top.append(th);
      }
    });
    // (In document order, the order of the columns)
    leafHeaders = leaves.map(leaf => headerOf.get(leaf));
    head.append(top);
    if (bottom) head.append(bottom);
    leaves.forEach(() => colgroup.append(make('col')));
    showSort();
  }

  const headerOf = new Map();
  function leafHeader(column) {
    const th = make('th');
    th.scope = 'col';
    if (column.align === 'right') th.classList.add('mt-right');
    if (column.sort !== false) {
      const button = make('button', 'mt-table-sort');
      button.type = 'button';
      const label = make('span', 'mt-table-title');
      label.textContent = column.title;
      const arrow = make('span', 'mt-table-arrow');
      arrow.setAttribute('aria-hidden', 'true');
      button.append(label, arrow);
      button.addEventListener('click', () => {
        api.sort(column.field, nextSortDir(sortBy, column.field));
      });
      th.append(button);
    } else {
      const label = make('span', 'mt-table-title');
      label.textContent = column.title;
      th.append(label);
    }
    if (resizable && column.width === undefined) th.append(resizer(column));
    if (movable && column.movable !== false) mover(th, column);
    if (column.paint) column.paint(th, null);
    headerOf.set(column, th);
    return th;
  }

  // The list a column is in: the table's columns, or its group's
  const siblingsOf = column => columns.includes(column) ? columns : (columns.find(c => c.columns && c.columns.includes(column)) || { columns: [] }).columns;

  // Moves a column to a place among those beside it (its index once it has left its old one),
  // keeping the widths the columns have, and tells the view
  function moveColumn(column, to) {
    const siblings = siblingsOf(column), from = siblings.indexOf(column);
    to = Math.max(0, Math.min(siblings.length - 1, to));
    if (from < 0 || from === to) return false;
    const widths = natural ? new Map(leaves.map((leaf, i) => [leaf, natural[i]])) : null;
    siblings.splice(from, 1);
    siblings.splice(to, 0, column);
    drawHead();
    if (widths) natural = leaves.map(leaf => widths.get(leaf));
    draw();
    applyWidths();
    options.onColumnsMove(leaves.map(leaf => leaf.field));
    return true;
  }

  // A header dragged along the row (further than a click strays) moves its column to where it
  // is let go, a bar marking the place on the way; a click still sorts. Alt+Left and Alt+Right
  // on its button move it one place.
  function mover(th, column) {
    th.classList.add('mt-table-move');
    const button = th.querySelector('.mt-table-sort');
    if (button) {
      button.setAttribute('aria-keyshortcuts', 'Alt+ArrowLeft Alt+ArrowRight');
      button.addEventListener('keydown', event => {
        const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
        if (!event.altKey || !step) return;
        event.preventDefault();
        if (moveColumn(column, siblingsOf(column).indexOf(column) + step)) {
          const moved = headerOf.get(column).querySelector('.mt-table-sort');
          if (moved) moved.focus();
        }
      });
    }
    th.addEventListener('pointerdown', event => {
      if (event.button !== 0 || (event.target instanceof Element && event.target.closest('.mt-table-resizer'))) return;
      const startX = event.clientX;
      let dragging = false, to = -1;
      const marks = () => head.querySelectorAll('.mt-table-drop-before, .mt-table-drop-after').forEach(el => el.classList.remove('mt-table-drop-before', 'mt-table-drop-after'));
      const move = e => {
        if (!dragging && Math.abs(e.clientX - startX) < 6) return;
        if (!dragging) {
          dragging = true;
          th.classList.add('mt-table-dragging');
        }
        e.preventDefault();
        // The place: before the first column beside it whose middle is right of the pointer
        const siblings = siblingsOf(column), headers = siblings.map(c => headerOf.get(c) || null);
        const from = siblings.indexOf(column);
        const place = dropPlace(headers.map(h => h && h.getBoundingClientRect()), e.clientX, from);
        const before = place.before;
        to = place.to;
        marks();
        if (to === from) return;
        if (before < siblings.length) headers[before].classList.add('mt-table-drop-before');
        else headers[siblings.length - 1].classList.add('mt-table-drop-after');
      };
      const up = e => {
        document.removeEventListener('pointermove', move);
        document.removeEventListener('pointerup', up);
        document.removeEventListener('pointercancel', up);
        if (!dragging) return;
        th.classList.remove('mt-table-dragging');
        marks();
        // (The click that ends a drag doesn't sort)
        const swallow = e => { e.stopPropagation(); e.preventDefault(); };
        head.addEventListener('click', swallow, { capture: true, once: true });
        setTimeout(() => head.removeEventListener('click', swallow, { capture: true }), 0);
        if (to >= 0 && e.type === 'pointerup') moveColumn(column, to);
      };
      // (The document hears the pointer wherever it goes on the page)
      document.addEventListener('pointermove', move);
      document.addEventListener('pointerup', up);
      document.addEventListener('pointercancel', up);
    });
  }

  function showSort() {
    leaves.forEach(leaf => {
      const th = headerOf.get(leaf);
      if (sortBy && leaf.field === sortBy.field) th.setAttribute('aria-sort', sortBy.dir === 'asc' ? 'ascending' : 'descending');
      else th.removeAttribute('aria-sort');
    });
  }

  // A handle at a header's right edge: dragged, it sets the column's width; double-clicked,
  // the column goes back to fitting its contents
  function resizer(column) {
    const handle = make('span', 'mt-table-resizer');
    handle.setAttribute('aria-hidden', 'true');
    handle.addEventListener('pointerdown', event => {
      event.preventDefault();
      const i = leaves.indexOf(column);
      const start = event.clientX, from = colgroup.children[i].getBoundingClientRect().width || headerOf.get(column).offsetWidth;
      handle.setPointerCapture(event.pointerId);
      const move = e => {
        dragged.set(column, Math.max(MIN_WIDTH, Math.round(from + e.clientX - start)));
        applyWidths();
      };
      const up = () => {
        handle.removeEventListener('pointermove', move);
        handle.removeEventListener('pointerup', up);
        handle.removeEventListener('pointercancel', up);
      };
      handle.addEventListener('pointermove', move);
      handle.addEventListener('pointerup', up);
      handle.addEventListener('pointercancel', up);
    });
    handle.addEventListener('dblclick', () => {
      dragged.delete(column);
      applyWidths();
    });
    // (A click on the handle doesn't sort)
    handle.addEventListener('click', event => event.stopPropagation());
    return handle;
  }

  // The rows in order: sorted when a sort is chosen, as given otherwise
  function arrange() {
    const column = sortBy && leaves.find(c => c.field === sortBy.field);
    order = sortRows(data, column, sortBy);
    pin();
  }

  function pin() {
    ({ pins, rest } = splitPinned(order, options.pinned, pinRoom(scroller.clientHeight, rowHeight)));
  }

  function drawRow(row, index) {
    const tr = make('tr');
    rowOf.set(tr, row);
    tr.dataset.index = String(index);
    if (index % 2) tr.classList.add('mt-odd');
    if (virtual()) tr.setAttribute('aria-rowindex', String(headRows + index + 1));
    if (interactive) tr.tabIndex = row === focused ? 0 : -1;
    tr.append(...cells(row));
    restyle(tr);
    return tr;
  }

  // A row's cells, a column each
  function cells(row) {
    return leaves.map(column => {
      const td = make('td');
      if (column.field !== undefined) td.dataset.field = column.field;
      if (column.align === 'right') td.classList.add('mt-right');
      if (column.className) td.classList.add(...column.className.split(/\s+/).filter(Boolean));
      const value = column.field === undefined ? undefined : row[column.field];
      const content = column.format ? column.format(value, row) : text(value);
      if (content != null) td.append(content);
      if (column.tooltip) {
        const tip = column.tooltip(value, row);
        if (tip) td.title = tip;
      }
      if (column.paint) column.paint(td, row);
      return td;
    });
  }

  // The footer's rows, drawn whole
  function drawFoot() {
    foot.replaceChildren(...footer.map((row, i) => {
      const tr = make('tr');
      if (virtual()) tr.setAttribute('aria-rowindex', String(headRows + data.length + i + 1));
      tr.append(...cells(row));
      return tr;
    }));
  }

  // A row's selection and the view's styling of it, which change as rows are chosen
  function restyle(tr) {
    const row = rowOf.get(tr);
    // (Only a grid's rows can be selected, in ARIA)
    if (interactive && options.isSelected) tr.setAttribute('aria-selected', String(!!options.isSelected(row)));
    if (options.decorate) options.decorate(tr, row);
  }
  const drawnRows = () => /** @type {HTMLTableRowElement[]} */ (Array.from(table.querySelectorAll('tbody tr:not(.mt-table-spacer)')));

  // Rows drawn again lose the focus a row had: it goes back to the same row, if it is still
  // drawn. One row is always reached with Tab.
  function keepingFocus(fn) {
    const active = document.activeElement;
    const had = interactive && active instanceof HTMLTableRowElement && table.contains(active);
    fn();
    if (!interactive) return;
    const rows = drawnRows();
    const tr = rows.find(r => rowOf.get(r) === focused) || null;
    if (tr && had && document.activeElement !== tr) tr.focus({ preventScroll: true });
    if (!tr && rows.length) rows[0].tabIndex = 0;
  }

  const spacer = height => {
    const tr = make('tr', 'mt-table-spacer');
    tr.setAttribute('aria-hidden', 'true');
    const td = make('td');
    td.colSpan = Math.max(1, leaves.length);
    td.style.height = height + 'px';
    tr.append(td);
    return tr;
  };

  // The main rows in sight (with some to spare), or all of them in a table that doesn't scroll
  function windowOf() {
    return rowWindow({ virtual: virtual(), count: rest.length, scrollTop: scroller.scrollTop, above: head.offsetHeight + pinnedBody.offsetHeight, height: scroller.clientHeight, rowHeight });
  }

  function drawPins() {
    keepingFocus(() => pinnedBody.replaceChildren(...pins.map((row, i) => drawRow(row, i))));
    stick();
  }

  // The pinned rows sit below the header, and a row given the focus scrolls into sight below both
  function stick() {
    pinnedBody.style.top = head.offsetHeight + 'px';
    scroller.style.scrollPaddingTop = head.offsetHeight + pinnedBody.offsetHeight + 'px';
  }

  function drawBody(force) {
    const next = windowOf();
    if (!force && next.start === range.start && next.end === range.end) return;
    range = next;
    const rows = [];
    if (range.start) rows.push(spacer(range.start * rowHeight));
    for (let i = range.start; i < range.end; i++) rows.push(drawRow(rest[i], pins.length + i));
    if (range.end < rest.length) rows.push(spacer((rest.length - range.end) * rowHeight));
    keepingFocus(() => body.replaceChildren(...rows));
    // The height of a row, once one is drawn and shown: the spacers stand for the rows not drawn
    if (!measuredRow) {
      const first = body.querySelector('tr:not(.mt-table-spacer)');
      const height = first ? first.getBoundingClientRect().height : 0;
      if (height) {
        measuredRow = true;
        if (Math.abs(height - rowHeight) > 0.5) {
          rowHeight = height;
          if (virtual()) drawBody(true);
        }
      }
    }
  }

  function draw() {
    if (virtual()) table.setAttribute('aria-rowcount', String(headRows + data.length + footer.length));
    else table.removeAttribute('aria-rowcount');
    placeholder.hidden = data.length > 0;
    drawFoot();
    drawPins();
    drawBody(true);
  }

  // The widths the contents take, as the header and the rows drawn give them (a table not yet
  // shown has none, and is measured when it is)
  function measure() {
    table.style.tableLayout = 'auto';
    table.style.width = '';
    Array.from(colgroup.children).forEach(col => { /** @type {HTMLElement} */ (col).style.width = ''; });
    const widths = leafHeaders.map(th => th.getBoundingClientRect().width);
    natural = widths.some(w => w > 0) ? widths : null;
  }

  function applyWidths() {
    if (!natural) measure();
    if (!natural) return;
    const room = scroller.clientWidth;
    const widths = fitWidths({ natural, dragged: leaves.map(column => dragged.get(column)), fixed: leaves.map(column => column.width), room, fit });
    Array.from(colgroup.children).forEach((col, i) => { /** @type {HTMLElement} */ (col).style.width = widths[i] + 'px'; });
    table.style.tableLayout = 'fixed';
    table.style.width = widths.reduce((a, b) => a + b, 0) + 'px';
  }

  // Draws everything again: after new rows or columns, measuring the columns afresh
  function rebuild() {
    if (destroyed) return;
    arrange();
    natural = null;
    draw();
    applyWidths();
    // (The widths may change the header's height)
    stick();
  }

  let frame = 0;
  const later = fn => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => { if (!destroyed) fn(); });
  };
  scroller.addEventListener('scroll', () => { if (virtual()) later(() => drawBody(false)); }, { passive: true });
  // A new size (or being shown at last, as a dialog opens) changes the widths and the rows in
  // sight. Redrawn on the next frame, outside the observer's delivery, which a redraw that
  // changes the size again would interrupt (#177).
  let lastSize = '';
  const resized = new ResizeObserver(() => {
    const size = scroller.clientWidth + 'x' + scroller.clientHeight;
    if (size === lastSize) return;
    lastSize = size;
    later(() => api.redraw());
  });
  resized.observe(scroller);

  // Rows that can be clicked: by the pointer, and by the keys
  const rowAt = target => {
    const tr = target instanceof Element ? target.closest('tr') : null;
    return tr && tr.parentElement !== head && rowOf.has(tr) ? /** @type {HTMLTableRowElement} */ (tr) : null;
  };
  const focusOn = tr => {
    focused = rowOf.get(tr);
    drawnRows().forEach(other => { if (other !== tr) other.tabIndex = -1; });
    tr.tabIndex = 0;
  };
  if (interactive) {
    table.addEventListener('click', event => {
      const tr = rowAt(event.target);
      if (!tr) return;
      focusOn(tr);
      if (options.onRowClick) options.onRowClick(event, rowOf.get(tr));
    });
    table.addEventListener('dblclick', event => {
      const tr = rowAt(event.target);
      if (tr && options.onRowActivate) options.onRowActivate(rowOf.get(tr));
    });
    table.addEventListener('keydown', event => {
      const tr = rowAt(event.target);
      if (!tr || event.target !== tr) return;
      const index = Number(tr.dataset.index), count = pins.length + rest.length;
      const page = Math.max(1, Math.floor(scroller.clientHeight / rowHeight) - 1);
      const to = keyTarget(event.key, index, count, page);
      if (to !== undefined) {
        event.preventDefault();
        focusRow(to);
      } else if (event.key === ' ' || event.key === 'Enter') {
        // (The row clicked keeps the focus, wherever it moves)
        focusOn(tr);
        event.preventDefault();
        if (event.key === 'Enter' && options.onRowActivate) options.onRowActivate(rowOf.get(tr));
        else if (options.onRowClick) options.onRowClick(event, rowOf.get(tr));
      }
    });
  }

  // Moves the focus to a row, scrolling it into sight (and drawing it) first
  function focusRow(index) {
    focused = index < pins.length ? pins[index] : rest[index - pins.length];
    const i = index - pins.length;
    if (i >= 0 && virtual() && (i < range.start || i >= range.end)) {
      const top = head.offsetHeight + pinnedBody.offsetHeight + i * rowHeight;
      scroller.scrollTop = i < range.start ? top - head.offsetHeight - pinnedBody.offsetHeight : top - scroller.clientHeight + rowHeight;
      drawBody(false);
    }
    const tr = drawnRows().find(r => rowOf.get(r) === focused);
    if (!tr) return;
    focusOn(tr);
    tr.focus();
  }

  // Scrolls a row into sight without moving the focus (#654): to the middle of the scroller when
  // it is out of sight, not at all when it is in sight already. Returns whether it is drawn.
  function reveal(item) {
    const index = shown().indexOf(item);
    if (index < 0) return false;
    const i = index - pins.length;
    const above = head.offsetHeight + pinnedBody.offsetHeight;
    if (i >= 0 && virtual() && (i < range.start || i >= range.end)) {
      scroller.scrollTop = Math.max(0, i * rowHeight - (scroller.clientHeight - above) / 2);
      drawBody(false);
    }
    const tr = drawnRows().find(r => rowOf.get(r) === item);
    if (!tr) return false;
    // (Pinned rows stay in sight below the header)
    if (i >= 0) {
      const top = tr.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop, bottom = top + tr.offsetHeight;
      if (top < scroller.scrollTop + above || bottom > scroller.scrollTop + scroller.clientHeight) {
        scroller.scrollTop = Math.max(0, top - above - (scroller.clientHeight - above - tr.offsetHeight) / 2);
      }
    }
    return true;
  }

  const api = {
    /** The scrolling element the table is drawn in */
    element: scroller,
    /** The columns shown (a group's, in place of the group) */
    get columns() { return leaves.slice(); },
    /** The rows, in the order shown (pinned ones first) */
    get rows() { return shown(); },
    /** The sort chosen, if any */
    get sorted() { return sortBy ? { ...sortBy } : null; },
    /** New columns, and new rows with them if given (drawn once, not twice) @param {Column[]} next @param {any[]} [rows] */
    setColumns(next, rows) {
      columns = next || [];
      if (rows) data = rows;
      if (sortBy && !columns.flatMap(c => c.columns || [c]).some(c => c.field === sortBy.field)) sortBy = null;
      dragged.clear();
      drawHead();
      rebuild();
    },
    /** The footer's rows, shown after the rest whatever the sort @param {any[]} rows */
    setFooter(rows) {
      footer = rows || [];
      drawFoot();
      // (Measured again: a total may be wider than the cells above it)
      natural = null;
      applyWidths();
    },
    /** @param {any[]} next */
    setRows(next) {
      data = next || [];
      rebuild();
    },
    /**
     * Sorts by a column, or not at all (no field)
     * @param {string} [field] @param {'asc' | 'desc'} [dir]
     */
    sort(field, dir = 'asc') {
      sortBy = field ? { field, dir } : null;
      showSort();
      arrange();
      draw();
    },
    /** Scrolls a row into sight, if it is shown @param {any} item @returns {boolean} whether it is */
    reveal,
    /**
     * Shows the rows' pinning, selection and styling again, as they may have changed. The rows
     * drawn are restyled where they are unless the rows pinned have changed, so a row clicked
     * twice (a double click) is the same element both times.
     */
    refresh() {
      if (destroyed) return;
      const before = pins;
      pin();
      if (pins.length === before.length && pins.every((row, i) => row === before[i]) && !(options.pinned && !pins.length)) drawnRows().forEach(restyle);
      else draw();
    },
    /**
     * Fits the table to its room again (it does so itself as its size changes). `remeasure`
     * measures the columns afresh, as after the text size changes.
     */
    redraw(remeasure = false) {
      if (destroyed) return;
      if (remeasure) {
        natural = null;
        measuredRow = false;
      }
      pin();
      draw();
      applyWidths();
      stick();
    },
    destroy() {
      destroyed = true;
      cancelAnimationFrame(frame);
      resized.disconnect();
      scroller.remove();
      tables.delete(host);
      tables.delete(scroller);
    }
  };

  tables.set(host, api);
  tables.set(scroller, api);
  if (options.columns) {
    columns = options.columns;
    drawHead();
  }
  data = options.rows || [];
  rebuild();
  return api;
}
