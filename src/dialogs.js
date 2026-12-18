// @ts-check
// Dialogs and menus on the browser's own <dialog> and popover, in place of Bootstrap's
// Modal and Dropdown (#490).
//
// Dialogs. Each is a <dialog class="modal fade"> holding Bootstrap's .modal-dialog >
// .modal-content markup, which keeps their look. The two kinds in CONTRIBUTING.md:
// - action dialogs (the default) open with showModal(): the browser puts them in the top
//   layer (no z-index to manage), dims the page with ::backdrop, makes the rest of the page
//   inert, keeps the focus inside and closes on Escape;
// - dialogs marked data-nonmodal (the live settings dialogs, and the loading dialog) open
//   with show(): the page behind stays in use, and Escape closes them here.
// Either kind gets the class `show` while it is open (the fade, and what tests and other
// code look for), and these events, which replace Bootstrap's show.bs.modal and the rest:
//   dialog-show (cancelable), dialog-shown (once faded in), dialog-hide (cancelable),
//   dialog-hidden (once gone).
// A click on [data-bs-toggle="modal"][data-bs-target] opens one, and on
// [data-bs-dismiss="modal"] closes the one it is in. Bootstrap's JavaScript is gone, so this
// file is the code reading those attributes: they keep Bootstrap's names because the markup and
// the views (views.js rename data-bs-target with their IDs) were written for it, and the
// remaining parts (tabs, collapses) use the same names. Clicking the dimmed page
// closes an action dialog unless its backdrop is 'static'; keyboard: false keeps it open
// on Escape. Closing gives the focus back to what opened the dialog (to a menu's button
// when that was one of its items).
//
// Menus. A [data-bs-toggle="dropdown"] button opens the .dropdown-menu beside it, as a
// manual popover: in the top layer, so no view or dialog clips or covers it, placed under
// its button by CSS anchor positioning where the browser has it and by script where not.
// Inside the folded navbar of a narrow window (#275) a menu opens in place instead,
// pushing the next menus down. The keys are Bootstrap's: Enter or Space on the button
// toggles the menu, the down and up arrows on it open the menu at its first or last item,
// the arrows move between items (without wrapping), Escape closes it and gives the focus
// back to the button, and tabbing out or clicking elsewhere closes it. A click on an item
// closes the menu too, unless the button has data-bs-auto-close="outside". The menu gets
// the class `show` while open, a menu-show event (cancelable) before it opens, and a
// menu-hidden event once it has closed.
//
// What each browser gets: <dialog> (showModal, ::backdrop, inert) and popover are in every
// current browser. Anchor positioning is in Chromium and Safari 26; elsewhere (Firefox
// before it ships there) the menu is placed by script. Where popover is missing (older
// browsers), a menu opens as Bootstrap's did, absolutely positioned under its button.
// closedby="none" (no Escape) is used where supported; a cancelled Escape keydown does
// the same elsewhere.
//
// Dialogs kept out of index.html (#663). The global dialogs only needed once they are open
// (Save, Share, Stash, Recall, Help, ...) are files of their own, src/fragments/ID.html, fetched
// the first time one opens and kept in the page from then on. openDialog(id) opens one, loaded
// first if it has to be; the [data-bs-toggle="modal"] buttons that name one load it too; and
// whenDialog(id, wire) runs the code that wires a dialog's controls once it is in the page,
// at once if it is already there. Their markup is fetched ahead once the page is idle
// (prefetchDialogs), and the service worker keeps them with the app shell (scripts/build-sw.js),
// so they open with no connection, as they did in index.html.
//
// It touches the document only when installDialogs is called (index.js), or a dialog is loaded.
import { fetchFragmentHTML } from './trusted.js';

const doc = () => globalThis.document;

// The longest transition on the dialog or its box, so dialog-shown and dialog-hidden come
// once the fade has ended (none under prefers-reduced-motion, src/css/generic.css)
const transitionMs = el => {
  let longest = 0;
  for (const part of [el, el.querySelector('.modal-dialog')]) {
    if (!part) continue;
    const style = getComputedStyle(part);
    const times = value => String(value || '0s').split(',').map(s => parseFloat(s) * (/ms\s*$/.test(s) ? 1 : 1000) || 0);
    const durations = times(style.transitionDuration), delays = times(style.transitionDelay);
    durations.forEach((d, i) => { longest = Math.max(longest, d + (delays[i % delays.length] || 0)); });
  }
  return longest;
};

const visible = el => !!el && el.isConnected && el.getClientRects().length > 0;
const nonModal = el => el.hasAttribute('data-nonmodal');

// ---------------------------------------------------------------------------------------------
// Dialogs

const dialogStates = new WeakMap();
const modalStack = []; // the modal dialogs open, the topmost last
const onTop = new Map(); // element -> the parent it goes back to

// Elements that must stay in use whatever dialog is open (the toasts, whose Undo may be for
// something done in the dialog): a modal dialog makes the rest of the page inert, so they
// move into the topmost one while any is open, and back when none is
const placeOnTop = () => {
  // (A dialog taken out of the page while open, with its view, is no place to go)
  for (let i = modalStack.length - 1; i >= 0; i--) if (!modalStack[i].isConnected || !modalStack[i].open) modalStack.splice(i, 1);
  const top = modalStack[modalStack.length - 1];
  onTop.forEach((home, el) => {
    // (Gone with such a dialog: whoever made it makes another)
    if (!el.isConnected) return onTop.delete(el);
    const parent = top || home;
    if (el.parentNode !== parent) parent.appendChild(el);
  });
};

/** Keeps an element (in the page's body) usable above any modal dialog */
export function keepOnTop(el) {
  if (!onTop.has(el)) onTop.set(el, el.parentNode || doc().body);
  placeOnTop();
}

const stateOf = el => {
  let state = dialogStates.get(el);
  if (state) return state;
  state = { phase: 'closed', timer: 0, opener: null, backdrop: true, keyboard: true, downOnSelf: false };
  dialogStates.set(el, state);
  // Escape on a modal dialog: the browser's cancel, faded out here like any close
  el.addEventListener('cancel', e => {
    e.preventDefault();
    if (state.keyboard) hideDialog(el);
  });
  el.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || e.defaultPrevented || state.phase === 'closed') return;
    // (Cancelling the keydown stops the browser's close request, where closedby isn't known)
    if (!state.keyboard) e.preventDefault();
    else if (nonModal(el)) {
      // (Not on to the page's Escape, which would close a view's pane too)
      e.preventDefault();
      e.stopPropagation();
      hideDialog(el);
    }
  });
  // Closed some other way (a form's method="dialog", or the browser closing it). The event
  // comes a moment after the close, so a dialog opened again since is left open.
  el.addEventListener('close', () => { if (state.phase !== 'closed' && !el.open) finishHide(el, state); });
  // A click on the dimmed page around the box (which lands on the dialog itself, as it
  // fills the window) closes it, if it began there: a drag out of a field doesn't
  el.addEventListener('mousedown', e => { state.downOnSelf = e.target === el; });
  el.addEventListener('click', e => {
    const fromBackdrop = e.target === el && state.downOnSelf;
    state.downOnSelf = false;
    if (!fromBackdrop || nonModal(el) || !isDialogOpen(el)) return;
    if (state.backdrop === 'static') {
      // Bootstrap's nudge: this one has to be answered
      el.classList.add('modal-static');
      setTimeout(() => el.classList.remove('modal-static'), 300);
    } else {
      hideDialog(el);
    }
  });
  return state;
};

// What the focus goes back to: the control that opened the dialog, or the button of
// the menu whose item did
const openerOf = active => {
  if (!active || active === doc().body) return null;
  const menu = active.closest && active.closest('.dropdown-menu');
  return (menu && menuToggles.get(menu)) || active;
};

/**
 * Opens a dialog. options.backdrop 'static' keeps it open on a click outside;
 * options.keyboard false keeps it open on Escape. The data-backdrop and data-keyboard
 * attributes say the same in markup.
 */
export function showDialog(el, options = {}) {
  if (!el) return;
  const state = stateOf(el);
  if (state.phase === 'open' || state.phase === 'opening') return;
  // Opened again while fading out (Save, right after saving): it is gone at once, then back
  if (state.phase === 'closing') finishHide(el, state);
  if (!el.dispatchEvent(new CustomEvent('dialog-show', { cancelable: true }))) return;
  state.backdrop = options.backdrop != null ? options.backdrop : (el.dataset.backdrop || true);
  state.keyboard = options.keyboard != null ? !!options.keyboard : el.dataset.keyboard !== 'false';
  // (options.opener: what had the focus when the dialog was asked for, before it was fetched)
  state.opener = openerOf(options.opener || doc().activeElement);
  closeMenu(false);
  if (state.keyboard) el.removeAttribute('closedby');
  else el.setAttribute('closedby', 'none');
  if (nonModal(el)) el.show();
  else {
    el.showModal();
    modalStack.push(el);
    placeOnTop();
  }
  // (Read a size, so the fade starts from transparent)
  void el.offsetWidth;
  el.classList.add('show');
  state.phase = 'opening';
  state.timer = setTimeout(() => shown(el, state), transitionMs(el));
}

function shown(el, state) {
  clearTimeout(state.timer);
  state.phase = 'open';
  el.dispatchEvent(new CustomEvent('dialog-shown'));
}

/** Closes a dialog, fading it out first */
export function hideDialog(el) {
  if (!el) return;
  const state = dialogStates.get(el);
  if (!state || state.phase === 'closed' || state.phase === 'closing') return;
  if (!el.dispatchEvent(new CustomEvent('dialog-hide', { cancelable: true }))) return;
  // Closed before it finished opening: what waits for it to be shown still hears it was
  if (state.phase === 'opening') shown(el, state);
  state.phase = 'closing';
  el.classList.remove('show');
  state.timer = setTimeout(() => finishHide(el, state), transitionMs(el));
}

function finishHide(el, state) {
  clearTimeout(state.timer);
  state.phase = 'closed';
  el.classList.remove('show');
  const focused = doc().activeElement;
  const hadFocus = !focused || focused === doc().body || el.contains(focused);
  if (el.open) el.close();
  const at = modalStack.indexOf(el);
  if (at >= 0) {
    modalStack.splice(at, 1);
    placeOnTop();
  }
  const opener = state.opener;
  state.opener = null;
  if (hadFocus) {
    if (visible(opener)) opener.focus();
  } else if (focused && focused.isConnected && doc().activeElement !== focused) {
    // The focus had already gone on (to the next dialog): the browser's own return of
    // the focus, on close, doesn't take it back
    /** @type {HTMLElement} */ (focused).focus();
  }
  el.dispatchEvent(new CustomEvent('dialog-hidden'));
}

/** Whether a dialog is open (or opening) */
export const isDialogOpen = el => {
  const state = el && dialogStates.get(el);
  return !!state && (state.phase === 'open' || state.phase === 'opening');
};

/** An object like Bootstrap's Modal instance, for the code that kept one */
export const dialog = (el, options) => ({
  show: () => showDialog(el, options),
  hide: () => hideDialog(el),
  toggle: () => (isDialogOpen(el) ? hideDialog(el) : showDialog(el, options))
});

// ---------------------------------------------------------------------------------------------
// Menus

const menuToggles = new WeakMap();
let current = null; // the open menu: { toggle, menu, popover, autoClose }

const supportsPopover = () => typeof HTMLElement !== 'undefined' && 'showPopover' in HTMLElement.prototype;
const supportsAnchors = () => typeof CSS !== 'undefined' && CSS.supports && CSS.supports('position-area', 'block-end');
// The navbar's menus fold behind its toggler below this width (src/css/components/navbar.css, #275)
const folded = toggle => !!toggle.closest('.navbar-collapse') && !globalThis.matchMedia('(min-width: 1200px)').matches;

const menuOf = toggle => {
  const next = toggle.nextElementSibling;
  if (next && next.classList.contains('dropdown-menu')) return next;
  return toggle.parentElement && toggle.parentElement.querySelector(':scope > .dropdown-menu');
};

const itemsOf = menu => Array.from(menu.querySelectorAll('.dropdown-item:not(.disabled):not(:disabled)')).filter(visible);

// Under its button, or above it when there is no room below, and kept in the window
// (where CSS anchor positioning can't do it)
const place = (toggle, menu) => {
  const button = toggle.getBoundingClientRect(), box = menu.getBoundingClientRect();
  const gap = 2;
  let left = button.left, top = button.bottom + gap;
  if (left + box.width > innerWidth) left = Math.max(0, button.right - box.width);
  if (top + box.height > innerHeight && button.top - box.height - gap >= 0) top = button.top - box.height - gap;
  menu.style.left = left + 'px';
  menu.style.top = top + 'px';
};

let anchored = null; // the button that has the anchor name
const placeMenu = () => { if (current && current.popover && !supportsAnchors()) place(current.toggle, current.menu); };

/** Opens the menu of a dropdown button. focus: 'first' or 'last' moves the focus to that item. */
export function openMenu(toggle, focus) {
  const menu = menuOf(toggle);
  if (!menu) return;
  if (current && current.toggle === toggle) {
    if (focus) focusItem(menu, focus);
    return;
  }
  closeMenu(false);
  if (!menu.dispatchEvent(new CustomEvent('menu-show', { bubbles: true, cancelable: true }))) return;
  menuToggles.set(menu, toggle);
  const popover = supportsPopover() && !folded(toggle);
  if (popover) {
    if (supportsAnchors()) {
      if (anchored) anchored.style.removeProperty('anchor-name');
      anchored = toggle;
      toggle.style.setProperty('anchor-name', '--mt-menu');
    }
    menu.popover = 'manual';
    menu.showPopover();
  }
  menu.classList.add('show');
  toggle.classList.add('show');
  toggle.setAttribute('aria-expanded', 'true');
  current = { toggle, menu, popover, autoClose: toggle.dataset.bsAutoClose || 'true' };
  placeMenu();
  if (focus) focusItem(menu, focus);
}

const focusItem = (menu, which) => {
  const items = itemsOf(menu);
  const item = which === 'last' ? items[items.length - 1] : items[0];
  if (item) item.focus();
};

/** Closes the open menu. Its button gets the focus back if the focus was in the menu. */
export function closeMenu(refocus = true) {
  if (!current) return;
  const { toggle, menu, popover } = current;
  current = null;
  const focused = doc().activeElement;
  const hadFocus = menu.contains(focused);
  menu.classList.remove('show');
  toggle.classList.remove('show');
  toggle.setAttribute('aria-expanded', 'false');
  if (popover) {
    if (menu.matches(':popover-open')) menu.hidePopover();
    menu.removeAttribute('popover');
    menu.style.removeProperty('left');
    menu.style.removeProperty('top');
  }
  if (refocus && hadFocus && visible(toggle)) toggle.focus();
  menu.dispatchEvent(new CustomEvent('menu-hidden'));
}

const onMenuClick = e => {
  const target = /** @type {Element} */ (e.target);
  const toggle = target.closest && target.closest('[data-bs-toggle="dropdown"]');
  if (toggle) {
    e.preventDefault();
    if (current && current.toggle === toggle) closeMenu();
    else openMenu(toggle);
    return;
  }
  if (!current) return;
  if (current.menu.contains(target)) {
    // An item chosen closes the menu; a click on a field or a heading in it doesn't
    if (current.autoClose === 'outside') return;
    if (!target.closest('.dropdown-item, a, button') || /^(INPUT|SELECT|OPTION|TEXTAREA|LABEL)$/.test(target.tagName)) return;
    closeMenu();
  } else {
    closeMenu(false);
  }
};

const onMenuKeydown = e => {
  const target = /** @type {HTMLElement} */ (e.target);
  if (!target.closest) return;
  const toggle = target.closest('[data-bs-toggle="dropdown"]');
  const up = e.key === 'ArrowUp', down = e.key === 'ArrowDown';
  if (toggle && (up || down)) {
    e.preventDefault();
    e.stopPropagation();
    openMenu(toggle, down ? 'first' : 'last');
    return;
  }
  if (!current || !(current.menu.contains(target) || target === current.toggle)) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    const button = current.toggle;
    closeMenu(false);
    button.focus();
  } else if ((up || down) && !/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) {
    e.preventDefault();
    e.stopPropagation();
    const items = itemsOf(current.menu), at = items.indexOf(target);
    if (at < 0) focusItem(current.menu, down ? 'first' : 'last');
    else if (items[at + (down ? 1 : -1)]) items[at + (down ? 1 : -1)].focus();
  }
};

// Tabbing out of the menu closes it (a click elsewhere is left to the click handler:
// a click on a heading in the menu takes the focus nowhere)
const onMenuFocusout = e => {
  if (!current || !e.relatedTarget) return;
  const { menu, toggle } = current;
  if (!(menu.contains(e.target) || e.target === toggle)) return;
  if (menu.contains(e.relatedTarget) || e.relatedTarget === toggle) return;
  closeMenu(false);
};

// ---------------------------------------------------------------------------------------------
// Dialogs fetched when first opened (#663)

/** The dialogs in src/fragments/, by ID: each file holds the one <dialog> with that ID */
export const FRAGMENT_DIALOGS = Object.freeze(['session-save-modal', 'share-modal', 'session-stash-modal',
  'session-recall-modal', 'help-modal', 'delete-everything-modal', 'exit-modal', 'replace-modal', 'recover-modal']);

const loading = new Map(); // id -> the promise of its element
const markup = new Map(); // id -> the promise of its markup, fetched ahead (prefetchDialogs)
const wiring = new Map(); // id -> what waits for it to be in the page
let prepareLoaded = el => el; // what installDialogs does to each dialog it loads

const inPage = id => /** @type {HTMLElement | null} */ (doc().getElementById(id));

/**
 * Runs wire(dialog) once the dialog with this ID is in the page: now, if it is, or when it
 * is loaded. For the code that wires a dialog's controls.
 * @param {string} id
 * @param {(el: HTMLElement) => void} wire
 */
export function whenDialog(id, wire) {
  const el = inPage(id);
  if (el) return wire(el);
  if (!wiring.has(id)) wiring.set(id, []);
  wiring.get(id).push(wire);
}

/**
 * The dialog with this ID, fetched and put in the page first if it is one of
 * FRAGMENT_DIALOGS that isn't there yet, then wired (whenDialog).
 * @param {string} id
 * @returns {Promise<HTMLElement>}
 */
export function loadDialog(id) {
  const el = inPage(id);
  if (el) return Promise.resolve(el);
  if (!FRAGMENT_DIALOGS.includes(id)) return Promise.reject(new Error('No dialog ' + id));
  if (!loading.has(id)) {
    const fetched = markup.get(id) || fetchFragmentHTML(id);
    markup.delete(id);
    const loaded = fetched.then(html => {
      // (Another copy could have been put in meanwhile, by a test say: that one is kept)
      const there = inPage(id);
      if (there) return there;
      const template = doc().createElement('template');
      // eslint-disable-next-line mt/no-html-sinks -- html is TrustedHTML from fetchFragmentHTML (#486, #666)
      template.innerHTML = html;
      const dialog = /** @type {HTMLElement | null} */ (template.content.querySelector('dialog#' + id));
      if (!dialog) throw new Error('src/fragments/' + id + '.html has no dialog ' + id);
      doc().body.appendChild(dialog);
      prepareLoaded(dialog);
      const waiting = wiring.get(id) || [];
      wiring.delete(id);
      waiting.forEach(wire => wire(dialog));
      return dialog;
    });
    // (A failed fetch, offline before the app was saved say, is tried again next time)
    loaded.catch(() => loading.delete(id));
    loading.set(id, loaded);
  }
  return loading.get(id);
}

/**
 * Fetches the markup of the dialogs not in the page yet, to keep until they first open, so they
 * open with no connection, as they did when they were part of index.html, also where there is
 * no service worker to keep them (#663). Nothing is put in the page. A fetch that fails is
 * forgotten, and tried again when its dialog opens.
 */
export function prefetchDialogs() {
  for (const id of FRAGMENT_DIALOGS) {
    if (inPage(id) || loading.has(id) || markup.has(id)) continue;
    const fetched = fetchFragmentHTML(id);
    fetched.catch(() => { if (markup.get(id) === fetched) markup.delete(id); });
    markup.set(id, fetched);
  }
}

/** Loads every dialog in src/fragments/ (for the specs that check every dialog) */
export const loadAllDialogs = () => Promise.all(FRAGMENT_DIALOGS.map(loadDialog));

let failed = error => { console.error(error); };

/**
 * Opens the dialog with this ID, loading it first if it has to be (loadDialog). prepare(el)
 * runs just before it opens, to fill it in. A dialog that is in the page opens at once, as
 * showDialog does; one that isn't opens once it is loaded, with the focus going back on close
 * to what had it when it was asked for. Resolves to the dialog.
 * @param {string} id
 * @param {any} [options] showDialog's
 * @param {(el: HTMLElement) => void} [prepare]
 * @returns {Promise<HTMLElement | void>}
 */
export function openDialog(id, options = {}, prepare) {
  const open = (el, opener) => {
    if (prepare) prepare(el);
    showDialog(el, opener ? { ...options, opener } : options);
    return el;
  };
  const el = inPage(id);
  if (el) return Promise.resolve(open(el));
  // (The focus may have moved on while it was fetched: a menu's item, say, gives it back to the menu's button)
  const opener = options.opener || doc().activeElement;
  return loadDialog(id).then(loaded => open(loaded, opener), failed);
}

/** An object like dialog(), for a dialog named by its ID, which may not be loaded yet */
export const dialogById = (id, options) => ({
  show: () => openDialog(id, options),
  hide: () => hideDialog(inPage(id)),
  toggle: () => (isDialogOpen(inPage(id)) ? hideDialog(inPage(id)) : openDialog(id, options))
});

// ---------------------------------------------------------------------------------------------

/** Wires the dialogs' and menus' buttons in env.document (once, from index.js); takes MT like every installer (#615) */
export function installDialogs(MT, env) {
  const document = env.document;
  // A dialog loaded later gets what the page's own got at startup: its links that need the
  // internet shown (MT.showOnline), and its icon buttons named (MT.nameIconButtons)
  prepareLoaded = el => {
    if (env.navigator && env.navigator.onLine && MT.showOnline) MT.showOnline(el);
    if (MT.nameIconButtons) MT.nameIconButtons(el);
    return el;
  };
  failed = error => {
    console.error(error);
    if (MT.toast) MT.toast.error("This dialog couldn't be loaded. Check your connection and try again.");
  };
  document.addEventListener('click', e => {
    const target = e.target;
    if (!target.closest) return;
    const opener = target.closest('[data-bs-toggle="modal"]');
    if (opener) {
      e.preventDefault();
      const selector = opener.getAttribute('data-bs-target') || opener.getAttribute('href');
      const el = selector && document.querySelector(selector);
      if (el) showDialog(el);
      else if (selector && selector.startsWith('#') && FRAGMENT_DIALOGS.includes(selector.slice(1))) openDialog(selector.slice(1));
      return;
    }
    const dismiss = target.closest('[data-bs-dismiss="modal"]');
    if (dismiss) hideDialog(dismiss.closest('dialog'));
  });
  document.addEventListener('click', onMenuClick);
  document.addEventListener('keydown', onMenuKeydown);
  document.addEventListener('focusout', onMenuFocusout);
  globalThis.addEventListener('resize', () => closeMenu(false));
  // The dialogs kept out of index.html are fetched once the page has started and is idle
  if (typeof env.requestIdleCallback === 'function') env.requestIdleCallback(prefetchDialogs, { timeout: 10000 });
  else setTimeout(prefetchDialogs, 2000);
}
