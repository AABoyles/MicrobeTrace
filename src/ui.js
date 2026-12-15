// @ts-check
// UI helpers: modals, search, tables, sortable lists, tooltips and toasts.
//
// Modals, the color options shortcut, search, tables and multi-select, sortable
// lists, editable names, tooltips, toasts, announcements, and names for
// icon-only buttons.
//
// An ES module (#323) that adds to MT: installX(MT, env), which createMT in common.js calls
// (#341). It uses these MT names from the other files at run time, through MT:
//   links-clusters.js: distanceMetrics
//   views.js: panelDock
// It reads the session and temp (and the layout) from env, which is self on the page and a
// fake in tests; the browser and library globals (document, Worker, d3, ...) it reads bare.
// The body of the installer is not indented, so that the diff of the change that wrapped it
// stays small.

// A column heading for a Tabulator table, shown as text (Tabulator reads a
// plain title as markup, and names come from the loaded files)

import { html } from './trusted.js';
import { dialog, showDialog, hideDialog, keepOnTop, openMenu } from './dialogs.js';

export function installUI(MT, env) {
// A value as text in markup. The app builds no HTML from strings any more: markup is made with
// the html tag from trusted.js, which puts values in as text (#486), and text is set with
// textContent (toasts, #398, and tooltips). What still calls this is the Files view, whose
// pending files' names are kept escaped (and WebMCP's tools that find them by name).
MT.escape = value => String(value).replace(/[&<>'"/\\]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;", "/": "&#x2F;", "\\": "&#x5C;" })[c]);

MT.columnTitle = (title, definition) => ({ ...definition, title, titleFormatter: () => document.createTextNode(title) });

MT.titleize = title => {
  let small = String(title).toLowerCase().replace(/_/g, " ");
  if (small === "null") return "(Empty)";
  if (small === "id" || small === " id") return "ID";
  for (const key in MT.distanceMetrics) {
    if (small === key.replace(/_/g, " ")) return MT.distanceMetrics[key].label;
  }
  if (small === "geo map") return "Map";
  if (small === "nn") return "Nearest Neighbor";
  return small.replace(/(?:^|\s|-)\S/g, c => c.toUpperCase());
};

// Fills a menu with an option per field: its value prefix + the field, its
// text label + the field's title. They're built as elements, not markup, so
// a field named by a loaded file (a session's, say) can't add any (#204).
//   none: a "None" option first; selected: the value(s) to select;
//   append: add to the options already there, rather than replace them
/** @param {any} select @param {any} fields @param {{ prefix?: string, label?: string, none?: boolean, selected?: any, append?: boolean }} [options] */
MT.fillSelect = (select, fields, { prefix = "", label = "", none = false, selected, append = false } = {}) => {
  const chosen = [].concat(selected === undefined ? [] : selected).map(String);
  const doc = select.ownerDocument;
  const add = (value, text) => {
    const option = doc.createElement("option");
    option.value = value;
    option.textContent = text;
    if (chosen.includes(value)) option.defaultSelected = option.selected = true;
    select.appendChild(option);
  };
  if (!append) select.replaceChildren();
  if (none) add("None", "None");
  (fields || []).forEach(field => add(prefix + field, label + MT.titleize(field)));
  return select;
};

// Whether the user asked their system for less motion (#191)
MT.reducedMotion = () => !!(env.matchMedia && env.matchMedia('(prefers-reduced-motion: reduce)').matches);

// Dialogs (src/dialogs.js, on the browser's <dialog>, #490): MT.dialog(element, options)
// gives an object with show, hide and toggle; showModal and hideModal open and close one by
// its id
MT.dialog = (el, options) => dialog(el, options);
MT.showModal = (id, options) => showDialog(document.getElementById(id), options);
MT.hideModal = id => hideDialog(document.getElementById(id));

// Opens the global settings at their Styling tab
const TAB_SHOW_DELAY_MS = 250;
MT.showColorOptions = () => {
  bootstrap.Tab.getOrCreateInstance(document.getElementById("style-tab")).show();
  // The modal opens once the Styling tab has been shown (the tab's transition takes a moment)
  setTimeout(() => MT.showModal("global-settings-modal"), TAB_SHOW_DELAY_MS);
};

// Search works once there are nodes to search
MT.enableSearch = enabled => {
  ['search', 'search-field'].forEach(id => { /** @type {HTMLInputElement} */ (document.getElementById(id)).disabled = !enabled; });
};

// Turns a <select multiple> into a searchable menu of removable choices (Tom
// Select). To change its options, destroy() it and make a new one. Its menu
// opens in the page body, so a panel's edge doesn't cut it off.
// A Tabulator table, with its ARIA tree mended: Tabulator puts its scrolling
// holder (focusable, so it can be scrolled with the keys) between the grid
// and its rows, and marks column groups with a role and an attribute ARIA
// doesn't have (and puts their columns' headers inside the group's)
MT.table = (element, options) => {
  // Tabulator writes its sort arrow and a text placeholder as markup; given
  // elements instead, it needs no HTML from strings (Trusted Types, #486)
  const arrow = () => Object.assign(document.createElement('div'), { className: 'tabulator-arrow' });
  let placeholder = options.placeholder;
  if (typeof placeholder === 'string') {
    placeholder = document.createElement('div');
    placeholder.textContent = options.placeholder;
  }
  const table = new Tabulator(element, { headerSortElement: arrow, ...options, ...(placeholder === undefined ? {} : { placeholder }) });
  // A view can be resized (its tab brought forward, say) between mounting and
  // its table being built, or after the table is destroyed. Tabulator's
  // redraw throws then; building lays the table out anyway, so skip it.
  let ready = false;
  table.on('tableBuilt', () => { ready = true; });
  const redraw = table.redraw.bind(table);
  table.redraw = force => ready && !table.destroyed ? redraw(force) : undefined;
  const mend = () => {
    const root = table.element, holder = root.querySelector(':scope > .tabulator-tableholder');
    root.removeAttribute('aria-owns');
    if (holder) {
      // (With no rows, as when nothing is listed, it's neither a group of
      // them nor worth a stop of its own: there's nothing to scroll)
      if (holder.querySelector('.tabulator-row')) {
        holder.setAttribute('role', 'rowgroup');
        holder.setAttribute('tabindex', '0');
      } else {
        holder.setAttribute('role', 'none');
        holder.removeAttribute('tabindex');
      }
      holder.querySelectorAll(':scope > .tabulator-table').forEach(body => body.setAttribute('role', 'none'));
    }
    // A group's title heads its columns, which sit beside it in the row
    root.querySelectorAll('[role="columngroup"]').forEach(group => {
      group.setAttribute('role', 'none');
      group.removeAttribute('aria-title');
      group.removeAttribute('aria-sort');
      const title = group.querySelector(':scope > .tabulator-col-content');
      if (title) title.setAttribute('role', 'columnheader');
    });
  };
  table.on('tableBuilt', mend);
  table.on('renderComplete', mend);
  return table;
};

/** @param {any} select @param {{ max?: number }} [options] */
MT.multiSelect = (select, { max } = {}) => {
  const label = select.labels && select.labels[0];
  const name = select.getAttribute('aria-label') || (label ? label.textContent.trim() : select.title);
  // Tom Select renders its options as markup unless its renders return
  // elements, and restores the select's markup when destroyed: given elements,
  // and the options put back by hand, it needs no HTML from strings beyond the
  // fixed few the default policy in trusted.js allows (Trusted Types, #486)
  const div = (text, className) => {
    const element = document.createElement('div');
    if (className) element.className = className;
    if (text != null) element.textContent = text;
    return element;
  };
  const options = Array.from(select.childNodes, node => node.cloneNode(true));
  const menu = new TomSelect(select, {
    plugins: ['remove_button'],
    maxItems: max || null,
    hideSelected: true,
    dropdownParent: 'body',
    render: {
      dropdown: () => div(),
      option: data => div(data.text),
      item: data => div(data.text),
      optgroup_header: data => div(data.label, 'optgroup-header'),
      option_create: data => div('Add ' + data.input + '…', 'create'),
      no_results: () => div('No results found', 'no-results'),
      loading: () => div(null, 'spinner')
    }
  });
  const destroy = menu.destroy.bind(menu);
  menu.destroy = () => {
    menu.revertSettings.innerHTML = '';
    destroy();
    select.replaceChildren(...options);
  };
  // Tom Select moves the label to its own field, leaving the original (kept
  // for forms, but still read out) without a name
  select.setAttribute('aria-label', name);
  if (!menu.control_input.hasAttribute('aria-labelledby')) menu.control_input.setAttribute('aria-label', name);
  return menu;
};

// A legend (#542): one of the floating tables that say what a view's colors, shapes and
// lines stand for. Each is a card in its view's panel dock (MT.panelDock), and this gives
// it a header: a grip to drag it by (or move it with the arrow keys), its title, the
// number of values, a button that folds it to its header, and an options button. With
// onTitle the title can be renamed (double-click it, or F2), and onTitle hears the new
// one (#295). The options button opens the page's dropdown menu (src/dialogs.js), so the
// menu opens in the top layer beside its button and inside the window, where the old one
// opened at the pointer and could run off the edge (#542). A right-click, the menu key or
// Shift+F10 on the card opens it too (#185). The menu's items say what they do with
// data-action: hide (onHide), rename (the value the menu was opened on, or the first),
// select (onSelect with that value's cell, or null when the menu wasn't opened on one),
// reset (back to its place in the dock), and counts or frequencies (onCounts or
// onFrequencies), which are checkboxes, ticked as checked(action) says. Returns a
// function that disconnects it.
/** @param {any} wrapper @param {any} menu @param {{ label?: string, onHide?: Function, onCounts?: Function, onFrequencies?: Function, onSelect?: Function, onTitle?: Function, checked?: (action: string) => boolean }} [options] */
MT.floatingTable = (wrapper, menu, { label = 'Legend', onHide, onCounts, onFrequencies, onSelect, onTitle, checked } = {}) => {
  const body = wrapper.querySelector('.legend-body');
  body.id = body.id || 'legend-body-' + (++legendCount);
  wrapper.classList.add('legend-card');
  wrapper.setAttribute('role', 'region');
  wrapper.setAttribute('aria-label', label);
  const head = html`<div class="legend-head">
    <button type="button" class="legend-grip draghandle" title="Drag to move it, or press the arrow keys" aria-label="Move the ${label.toLowerCase()}"><span class="bi bi-grip-vertical" aria-hidden="true"></span></button>
    <span class="legend-title"></span>
    <span class="legend-count"></span>
    <button type="button" class="legend-fold" aria-expanded="true" aria-controls="${body.id}" title="Fold" aria-label="Fold the ${label.toLowerCase()}"><span class="bi bi-chevron-down" aria-hidden="true"></span></button>
    <button type="button" class="floater-menu-button" data-bs-toggle="dropdown" aria-haspopup="menu" aria-expanded="false" title="Options (or right-click the legend)" aria-label="${label} options"><span class="bi bi-three-dots" aria-hidden="true"></span></button>
  </div>`.firstElementChild;
  wrapper.prepend(head);
  const [grip, title, , fold, button] = /** @type {HTMLElement[]} */ (Array.from(head.children));
  // The menu goes beside its button, where the page's dropdowns look for it
  menu.classList.add('legend-menu');
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', label + ' options');
  button.after(menu);
  menu.querySelectorAll('[data-action]').forEach(item => {
    const box = ['counts', 'frequencies'].includes(item.dataset.action);
    item.setAttribute('role', box ? 'menuitemcheckbox' : 'menuitem');
  });

  if (onTitle) {
    MT.renamable(title);
    title.addEventListener('focusout', () => {
      title.contentEditable = 'false';
      onTitle(title.textContent);
    });
  }

  // The value the menu was opened on, if any, and what had the focus then, which gets it
  // back when the menu closes (the page's menus give it to their button)
  let row = null, opener = null;
  const open = (from, focus) => {
    row = from && from.closest ? from.closest('[data-value]') : null;
    opener = from && from !== wrapper && wrapper.contains(from) && from.matches(':focus') ? from : null;
    openMenu(button, focus);
  };
  button.addEventListener('click', () => { row = opener = null; });
  // From the keyboard, the menu takes the focus (a click on the button only opens it)
  button.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    row = opener = null;
    openMenu(button, 'first');
  });
  menu.addEventListener('menu-hidden', () => {
    const back = opener;
    opener = null;
    // (After the menu's own return of the focus, and an item's action)
    if (back) setTimeout(() => {
      if (back.isConnected && back.getClientRects().length && document.activeElement === button) back.focus();
    }, 0);
  });
  wrapper.addEventListener('contextmenu', e => {
    if (menu.contains(e.target)) return;
    e.preventDefault();
    open(e.target, 'first');
  });
  wrapper.addEventListener('keydown', e => {
    if (menu.contains(e.target)) return;
    if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
      e.preventDefault();
      open(e.target, 'first');
    }
  });
  menu.addEventListener('menu-show', () => {
    menu.querySelectorAll('[role="menuitemcheckbox"]').forEach(item => {
      item.setAttribute('aria-checked', String(!!(checked && checked(item.dataset.action))));
    });
  });
  menu.addEventListener('click', e => {
    const item = e.target.closest('[data-action]');
    if (!item) return;
    e.preventDefault();
    const action = item.dataset.action;
    const cell = row && row.isConnected ? row : null;
    if (action === 'hide') {
      if (onHide) onHide();
    } else if (action === 'rename') {
      // (Once the menu has closed and given the focus back, or that would end the rename)
      const target = cell || wrapper.querySelector('[data-value]');
      if (target) setTimeout(() => target.dispatchEvent(new Event('mt-rename')), 0);
    } else if (action === 'reset') {
      move(0, 0, true);
    } else if (action === 'counts' && onCounts) {
      onCounts();
    } else if (action === 'frequencies' && onFrequencies) {
      onFrequencies();
    } else if (action === 'select' && onSelect) {
      onSelect(cell);
    }
  });

  // Folded, it's just its header
  fold.addEventListener('click', () => {
    const folded = !wrapper.classList.contains('folded');
    wrapper.classList.toggle('folded', folded);
    fold.setAttribute('aria-expanded', String(!folded));
    fold.title = folded ? 'Unfold' : 'Fold';
    fold.setAttribute('aria-label', (folded ? 'Unfold the ' : 'Fold the ') + label.toLowerCase());
  });

  // Moved by its grip, from its place in the dock (which Reset Position puts it back in)
  let offset = [0, 0];
  const move = (x, y, absolute = false) => {
    offset = absolute ? [x, y] : [offset[0] + x, offset[1] + y];
    wrapper.style.translate = offset[0] || offset[1] ? offset[0] + 'px ' + offset[1] + 'px' : '';
    wrapper.classList.toggle('moved', !!(offset[0] || offset[1]));
  };
  grip.addEventListener('pointerdown', /** @param {PointerEvent} e */ e => {
    if (e.button !== 0) return;
    e.preventDefault();
    grip.setPointerCapture(e.pointerId);
    wrapper.classList.add('dragging');
    const drag = /** @param {PointerEvent} e */ e => move(e.movementX, e.movementY);
    grip.addEventListener('pointermove', drag);
    grip.addEventListener('pointerup', () => {
      grip.removeEventListener('pointermove', drag);
      wrapper.classList.remove('dragging');
    }, { once: true });
  });
  const steps = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  grip.addEventListener('keydown', /** @param {KeyboardEvent} e */ e => {
    if (!steps[e.key]) return;
    e.preventDefault();
    e.stopPropagation();
    const step = e.shiftKey ? 50 : 10;
    move(steps[e.key][0] * step, steps[e.key][1] * step);
  });
  return () => {};
};
let legendCount = 0;

// A legend's title and its number of values, as its table is drawn. The title isn't
// written over while it's being renamed.
/** @param {any} wrapper @param {string} title @param {number} count */
MT.legendHead = (wrapper, title, count) => {
  const head = wrapper.querySelector('.legend-head');
  if (!head) return;
  const name = head.querySelector('.legend-title');
  if (!name.isContentEditable) name.textContent = title;
  head.querySelector('.legend-count').textContent = count === 1 ? '1 value' : count + ' values';
};

// A legend table's column heading that sorts it (#542): the heading is the button, its
// arrow shows only on the column it's sorted by (and, faintly, on hover), and the cell
// says which way for assistive technology. sort is 'ASC', 'DESC' or ''.
/** @param {string} text @param {string} sort @param {Function} onSort */
MT.sortHeader = (text, sort, onSort) => {
  const th = html`<th scope="col"><button type="button" class="legend-sort">${text}<span class="bi" aria-hidden="true"></span></button></th>`.firstElementChild;
  th.setAttribute('aria-sort', sort === 'ASC' ? 'ascending' : sort === 'DESC' ? 'descending' : 'none');
  th.querySelector('.bi').classList.add(sort === 'ASC' ? 'bi-arrow-up' : 'bi-arrow-down');
  th.querySelector('button').addEventListener('click', () => onSort());
  return th;
};

// A legend row's swatch (#542): a button in the value's color and transparency, which
// opens the color popover. color and alpha are read each time, as they change.
/** @param {{ value: string, color: () => string, alpha: () => number, palette: () => string[], onColor: (color: string) => void, onAlpha: (alpha: number) => void }} options */
MT.legendSwatch = ({ value, color, alpha, palette, onColor, onAlpha }) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'legend-swatch';
  const paint = () => {
    // (Set as properties: the color comes from the session, and anything that isn't one
    // is ignored)
    button.style.backgroundColor = color();
    button.style.opacity = String(alpha());
  };
  paint();
  button.setAttribute('aria-haspopup', 'dialog');
  button.addEventListener('click', () => MT.colorPopover(button, {
    title: 'Color for ' + value, color: color(), alpha: alpha(), palette: palette(),
    onColor: c => { onColor(c); paint(); },
    onAlpha: a => { onAlpha(a); paint(); }
  }));
  return button;
};

// The legends' popover, which chooses a value's color and transparency, or its shape: one
// at a time, beside what opened it and inside the window, and closed (with the focus given
// back) by Escape or a click elsewhere. It takes the place of each row's transparency
// button, the slider that came up for it, and the shape table's drop-down lists (#542).
let popover = null, popoverOpener = null;
const legendPopover = (opener, heading) => {
  if (!popover) {
    popover = document.createElement('div');
    popover.className = 'legend-popover';
    popover.setAttribute('role', 'dialog');
    popover.popover = 'auto';
    popover.addEventListener('toggle', e => {
      if (/** @type {any} */ (e).newState !== 'closed') return;
      const back = popoverOpener;
      popoverOpener = null;
      if (back && back.isConnected && (!document.activeElement || document.activeElement === document.body || popover.contains(document.activeElement))) back.focus();
    });
    document.body.appendChild(popover);
  }
  if (popover.matches(':popover-open')) popover.hidePopover();
  popoverOpener = opener;
  const title = document.createElement('div');
  title.className = 'legend-popover-title';
  title.id = 'legend-popover-title';
  title.textContent = heading;
  popover.setAttribute('aria-labelledby', title.id);
  popover.replaceChildren(title);
  return popover;
};
// Beside the legend that opened it, on the side with room, and level with its row
const placePopover = (opener, element) => {
  element.showPopover();
  const anchor = opener.getBoundingClientRect(), card = (opener.closest('.legend-card') || opener).getBoundingClientRect();
  const box = element.getBoundingClientRect(), gap = 8;
  let left = card.left - box.width - gap;
  if (left < gap) left = Math.min(card.right + gap, innerWidth - box.width - gap);
  const top = Math.max(gap, Math.min(anchor.top - 12, innerHeight - box.height - gap));
  element.style.left = Math.max(gap, left) + 'px';
  element.style.top = top + 'px';
};

/** @param {any} opener @param {{ title: string, color: string, alpha: number, palette: string[], onColor: (color: string) => void, onAlpha: (alpha: number) => void }} options */
MT.colorPopover = (opener, { title, color, alpha, palette, onColor, onAlpha }) => {
  const element = legendPopover(opener, title);
  const hex = value => {
    const c = typeof d3 !== 'undefined' ? d3.color(value) : null;
    return c ? c.formatHex() : '#000000';
  };
  const swatches = document.createElement('div');
  swatches.className = 'legend-palette';
  const chosen = () => swatches.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.color === hex(custom.value))));
  [...new Set(palette.map(hex))].forEach(c => {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.color = c;
    b.style.backgroundColor = c;
    b.setAttribute('aria-label', c);
    b.title = c;
    b.addEventListener('click', () => {
      custom.value = c;
      chosen();
      onColor(c);
    });
    swatches.append(b);
  });
  const fields = html`<label class="legend-field"><span>Custom color</span><input type="color"></label>
    <label class="legend-field"><span>Opacity</span><output></output></label>
    <input type="range" class="form-range" min="0" max="1" step="0.05" aria-label="Opacity">`;
  const custom = /** @type {HTMLInputElement} */ (fields.querySelector('input[type="color"]'));
  const range = /** @type {HTMLInputElement} */ (fields.querySelector('input[type="range"]'));
  const output = fields.querySelector('output');
  custom.value = hex(color);
  range.value = String(alpha);
  const percent = () => { output.textContent = Math.round(parseFloat(range.value) * 100) + '%'; };
  percent();
  custom.addEventListener('change', () => { chosen(); onColor(custom.value); });
  range.addEventListener('input', percent);
  range.addEventListener('change', () => onAlpha(parseFloat(range.value)));
  element.append(swatches, fields);
  chosen();
  placePopover(opener, element);
  /** @type {HTMLElement} */ (swatches.querySelector('[aria-pressed="true"]') || custom).focus();
  return element;
};

// The same popover for a shape: a button for each, drawn, named by shapes' labels
/** @param {any} opener @param {{ title: string, shape: string, shapes: { value: string, label: string }[], onShape: (shape: string) => void }} options */
MT.shapePopover = (opener, { title, shape, shapes, onShape }) => {
  const element = legendPopover(opener, title);
  const grid = document.createElement('div');
  grid.className = 'legend-shapes';
  shapes.forEach(({ value, label }) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('aria-label', label);
    b.title = label;
    b.setAttribute('aria-pressed', String(value === shape));
    b.append(MT.shapeGlyph(value));
    b.addEventListener('click', () => {
      grid.querySelectorAll('button').forEach(other => other.setAttribute('aria-pressed', String(other === b)));
      onShape(value);
    });
    grid.append(b);
  });
  element.append(grid);
  placePopover(opener, element);
  /** @type {HTMLElement} */ (grid.querySelector('[aria-pressed="true"]') || grid.querySelector('button')).focus();
  return element;
};

// A shape (one of d3's symbols, by name, as the Shape setting has them) drawn small, for
// the shape legend and its popover
/** @param {string} name */
MT.shapeGlyph = name => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '-8 -8 16 16');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('aria-hidden', 'true');
  const path = svg.appendChild(document.createElementNS('http://www.w3.org/2000/svg', 'path'));
  const type = typeof d3 !== 'undefined' && (d3[name] || d3.symbolCircle);
  if (type) path.setAttribute('d', d3.symbol().type(type).size(80)());
  path.setAttribute('fill', 'currentColor');
  return svg;
};

// A legend value you can rename (#185): double-click it, or focus it and press
// F2 or Enter (or choose Rename in the table's menu). Enter keeps the new
// name and Escape puts the old one back; the caller keeps the name on focusout.
MT.renamable = cell => {
  let before = '';
  const start = () => {
    before = cell.textContent;
    cell.contentEditable = true;
    cell.focus();
    getSelection().selectAllChildren(cell);
  };
  cell.tabIndex = 0;
  cell.title = 'Double-click to rename';
  cell.setAttribute('aria-keyshortcuts', 'F2 Enter');
  cell.addEventListener('dblclick', start);
  cell.addEventListener('mt-rename', start);
  cell.addEventListener('keydown', e => {
    const editing = cell.isContentEditable;
    if (!editing && (e.key === 'F2' || e.key === 'Enter')) {
      e.preventDefault();
      start();
    } else if (editing && (e.key === 'Enter' || e.key === 'Escape')) {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') cell.textContent = before;
      cell.blur();
      cell.focus();
    }
  });
  return start;
};

// Names a legend row's controls for the value it's for, as in "G0 color" and "G0 shape"
MT.nameRow = (row, value) => {
  const swatch = row.querySelector('.legend-swatch'), shape = row.querySelector('.legend-shape');
  if (swatch) swatch.setAttribute('aria-label', value + ' color');
  if (shape) shape.setAttribute('aria-label', value + ' shape');
};

// html5sortable, without the roles it gives the list and its items: it marks
// them as a listbox's options, which they aren't (a table's rows, a list of
// menus), and hides from assistive technology the controls inside them.
MT.sortable = (element, options) => {
  // A table's placeholder row, which html5sortable would write as markup
  // (Trusted Types, #486)
  if (options && typeof options === 'object' && !options.placeholder && /^(TABLE|TBODY)$/.test(element.tagName)) {
    const row = document.createElement('tr'), cell = row.appendChild(document.createElement('td'));
    cell.colSpan = 100;
    options = { ...options, placeholder: row };
  }
  const result = sortable(element, options);
  if (options !== 'destroy') {
    element.removeAttribute('aria-dropeffect');
    element.querySelectorAll('[role="option"][aria-grabbed]').forEach(item => {
      item.removeAttribute('role');
      item.removeAttribute('aria-grabbed');
    });
  }
  return result;
};

// Shows the shared tooltip at a mouse event, or hides it (content == null).
// The content is text, an array of lines of text, or a Node the caller built:
// tooltips show IDs and values, which are loaded data (#486).
MT.tooltip = (content, event) => {
  const tooltip = document.getElementById('tooltip');
  if (content == null) {
    tooltip.style.opacity = '0';
    tooltip.style.zIndex = '-1';
    return;
  }
  if (content instanceof Node) tooltip.replaceChildren(content);
  else if (Array.isArray(content)) tooltip.replaceChildren(...content.flatMap((line, i) => i ? [document.createElement('br'), String(line)] : [String(line)]));
  else tooltip.textContent = content;
  tooltip.style.left = (event.clientX + 8) + 'px';
  tooltip.style.top = (event.clientY + 18) + 'px';
  tooltip.style.zIndex = '1001';
  tooltip.style.opacity = '1';
};

// Shows the parts of a page that need the internet
MT.showOnline = element => element.querySelectorAll(".ifOnline").forEach(el => {
  el.style.display = el.classList.contains("row") ? "flex" : "block";
});

(function () {

  var container;
  var nextId = 0;

  function init() {
    container = document.getElementById('mt-toast-container');
    if (!container) {
      container = document.createElement('div');
      container.id = 'mt-toast-container';
      container.className = 'mt-toast-container position-fixed bottom-0 end-0 p-3';
      container.style.zIndex = '9999';
      document.body.appendChild(container);
      // (Above an open dialog, and usable there: an Undo may be for something done in it, #490)
      keepOnTop(container);
    }
  }

  // The message is text, or a Node (an element or a DocumentFragment) the
  // caller built, which is appended as it is: toasts show field names, file
  // names and error messages, which are loaded data, and no toast makes HTML
  // from a string (#398, #495). options.action names the button a toast with a callback shows (default
  // "Open"). A toast with a callback is an offer the user may want to take
  // after reading, so it stays until dismissed (WCAG 2.2.1); other toasts
  // time out, but not while the pointer or focus is in them (Bootstrap holds
  // the timer then).
  function show(message, type, duration, callback, options) {
    init();
    if (!duration && duration !== 0) duration = 5000;
    if (callback) duration = 0;

    var id = 'mt-toast-' + (++nextId);
    var bgClass = {
      success: 'bg-success text-white',
      danger: 'bg-danger text-white',
      warning: 'bg-warning text-dark',
      // (Dark text: white on Bootstrap's cyan fails the contrast the audit checks)
      info: 'bg-info text-dark'
    }[type] || 'bg-secondary text-white';
    var light = !/text-dark/.test(bgClass);

    var el = document.createElement('div');
    el.id = id;
    el.className = 'toast toast-custom ' + bgClass;
    el.setAttribute('role', 'alert');
    el.setAttribute('aria-atomic', 'true');
    el.setAttribute('data-bs-delay', duration);
    // Built from elements rather than markup, so that no string becomes HTML (#486)
    const make = (tag, className) => {
      const node = document.createElement(tag);
      node.className = className;
      return node;
    };
    const inner = el.appendChild(make('div', 'toast-inner'));
    const body = inner.appendChild(make('div', 'toast-body'));
    body.setAttribute('data-bs-dismiss', 'toast');
    const actions = inner.appendChild(make('div', 'toast-actions'));
    if (callback) {
      const action = actions.appendChild(make('button', 'btn btn-sm ' + (light ? 'btn-light' : 'btn-dark') + ' toast-action'));
      action.type = 'button';
      action.setAttribute('data-bs-dismiss', 'toast');
    }
    const close = actions.appendChild(make('button', 'btn-close' + (light ? ' btn-close-white' : '') + ' toast-close'));
    close.type = 'button';
    close.setAttribute('data-bs-dismiss', 'toast');
    close.setAttribute('aria-label', 'Dismiss notification');
    if (message instanceof Node) body.appendChild(message);
    else body.textContent = message;
    if (callback) el.querySelector('.toast-action').textContent = (options && options.action) || 'Open';
    container.appendChild(el);

    var bsToast = new bootstrap.Toast(el, { autohide: duration > 0 });
    var callbackFired = false, clicked = false;
    // The message and the action button dismiss the toast, and the callback
    // is told whether that is why it closed, as alertify's was; the close
    // button is a dismissal that isn't an answer
    el.addEventListener('click', function (e) { clicked = !/** @type {Element} */ (e.target).closest('.toast-close'); });
    el.addEventListener('hidden.bs.toast', function () {
      if (callback && !callbackFired) {
        callbackFired = true;
        var shouldClose = callback(clicked);
        if (shouldClose === false) {
          bsToast.show(); // re-show if callback returned false (alertify compat)
        }
      }
    });

    bsToast.show();
  }

  // Simple alertify-compatible API: success, error, warning
  function createSimple(type) {
    return function (message, duration, callback, options) {
      // (Anything but a Node is shown as text, #495)
      if (!(message instanceof Node)) message = '' + message;
      // Normalize arguments like alertify does
      // alertify signatures:
      //   warning(message, callback)        → duration is the callback (no autohide)
      //   warning(message, 10, callback)    → duration is seconds, then callback
      //   warning(message, 3000)             → duration is ms, no callback
      if (typeof duration === 'function') {
        // message + callback only, no autohide
        show(message, type, 0, duration, callback);
      } else if (typeof duration === 'number') {
        // Could be ms (large number like 3000) or seconds (small number like 10)
        // alertify uses seconds, so treat as seconds → ms
        if (duration < 60000) {
          // Likely seconds: convert to ms
          show(message, type, duration * 1000, callback, options);
        } else {
          // Already in ms, no callback
          show(message, type, duration, undefined, options);
        }
      } else {
        show(message, type, 0, duration, callback);
      }
    };
  }

  MT.toast = show;
  MT.toast.success = createSimple('success');
  MT.toast.error = createSimple('danger');
  MT.toast.warning = createSimple('warning');
  MT.toast.info = createSimple('info');
})();

// Announcements: the one polite live region (#mt-status), for what changes
// without moving focus (search results, selection). Repeats are announced
// again, and a burst of changes is announced once, as its last.
(function () {
  var timer;
  MT.announce = function (message) {
    clearTimeout(timer);
    timer = setTimeout(function () {
      var region = document.getElementById('mt-status');
      if (!region) return;
      region.textContent = '';
      // (Emptied first, in its own turn, so an unchanged message is a change)
      setTimeout(function () { region.textContent = message; }, 50);
    }, 400);
  };
})();

// Icon-only buttons (a gear, a camera) have a title and nothing else: that is
// a name for the accessibility tree, but only on hover. Each gets an
// aria-label from its title, its icon is hidden from assistive technology,
// and its name shows beside it while it has keyboard focus (Escape hides it).
// Done for whatever is in the page, and for what is added to it later.
(function () {
  var tip;
  var hideTip = function () { if (tip) tip.hidden = true; };
  MT.nameIconButtons = function (root) {
    (root || document).querySelectorAll('button[title], a[role="button"][title], a.btn[title]').forEach(function (el) {
      if (el.dataset.mtName) return;
      var title = el.getAttribute('title').trim();
      if (!title || el.textContent.trim()) return; // has a name in its text
      if (!el.hasAttribute('aria-label') && !el.hasAttribute('aria-labelledby')) el.setAttribute('aria-label', title);
      el.dataset.mtName = title;
      el.querySelectorAll('.bi, .fa, .fas, .far, [class*="bi-"]').forEach(function (icon) { icon.setAttribute('aria-hidden', 'true'); });
    });
  };
  document.addEventListener('focusin', function (e) {
    var target = /** @type {Element} */ (e.target);
    var el = target.closest && target.closest('[data-mt-name]');
    if (!el) return hideTip();
    var visible = false;
    try { visible = el.matches(':focus-visible'); } catch { visible = true; }
    if (!visible) return hideTip();
    if (!tip) {
      tip = document.createElement('div');
      tip.id = 'mt-focus-tip';
      tip.setAttribute('role', 'tooltip');
      document.body.appendChild(tip);
    }
    tip.textContent = /** @type {HTMLElement} */ (el).dataset.mtName;
    tip.hidden = false;
    var box = el.getBoundingClientRect();
    var below = box.bottom + 6;
    tip.style.top = (below + tip.offsetHeight > window.innerHeight ? Math.max(0, box.top - tip.offsetHeight - 6) : below) + 'px';
    tip.style.left = Math.max(0, Math.min(box.left, window.innerWidth - tip.offsetWidth - 4)) + 'px';
  });
  document.addEventListener('focusout', hideTip);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') hideTip(); });
  var pending = false;
  var sweep = function () {
    if (pending) return;
    pending = true;
    requestAnimationFrame(function () { pending = false; MT.nameIconButtons(document); });
  };
  MT.nameIconButtons(document);
  // Only in a browser: the unit tests load this file in Node, without a DOM
  if (typeof MutationObserver === 'function' && document.body) {
    new MutationObserver(sweep).observe(document.body, { childList: true, subtree: true });
  }
})();
}
