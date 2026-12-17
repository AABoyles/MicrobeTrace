// @ts-check
// Tabs, in place of Bootstrap's Tab (#565). A [data-bs-toggle="tab"] (or "pill") control shows
// the pane named by its data-bs-target or its href, as Bootstrap's did: the control gets
// `active`, the pane `active show`, and the others in the same tab list and pane group lose
// them. The attributes are kept because the views' HTML uses them and renames the ids they
// point at (views.js), and the CSS and tests look for the classes.
//
// One listener on the document handles every tab, including the ones in views loaded later,
// so a second copy of a view (suffixed ids) switches its own tabs and not the first copy's.
//
// ARIA tabs pattern: the selected tab has aria-selected="true" and tabindex 0 and the others
// -1 (set on the page at start and on each view's HTML as views.js renders it, with
// prepareTabs), so the Tab key reaches the
// selected one and the arrow keys move along the list: Left and Right, or Up and Down when
// the list says aria-orientation="vertical". Home and End go to the first and last. Disabled
// and hidden tabs are skipped, and the move wraps around. A move selects the tab it lands on.
//
// Events, with the names and relatedTarget Bootstrap used, bubbling from the tabs:
// show.bs.tab (cancelable) and hide.bs.tab (cancelable) before the switch, then hidden.bs.tab
// on the tab left and shown.bs.tab on the new one. No code listens for them today; they are
// kept so that one can.
//
// A leaf module: it touches the document only when installTabs is called (index.js).

const TOGGLE = '[data-bs-toggle="tab"], [data-bs-toggle="pill"]';
const LIST = '[role="tablist"], .nav, .list-group';

/** @param {Element} tab */
const isDisabled = tab =>
  tab.classList.contains('disabled') || tab.getAttribute('aria-disabled') === 'true' || tab.hasAttribute('disabled');

/** @param {HTMLElement} tab */
const isHidden = tab => !tab.checkVisibility();

/** The tabs that share a tab list with this one. @param {Element} tab @returns {HTMLElement[]} */
function siblingsOf(tab) {
  const list = tab.closest(LIST);
  if (!list) return [/** @type {HTMLElement} */ (tab)];
  return /** @type {HTMLElement[]} */ ([...list.querySelectorAll(TOGGLE)].filter(t => t.closest(LIST) === list));
}

/** The pane a tab shows. @param {Element} tab */
function paneOf(tab) {
  const target = tab.getAttribute('data-bs-target') || tab.getAttribute('href');
  if (!target || target[0] !== '#' || target.length < 2) return null;
  return tab.ownerDocument.getElementById(target.slice(1));
}

/**
 * @param {Element} element
 * @param {string} type
 * @param {Element | null} relatedTarget
 * @param {boolean} cancelable
 */
function fire(element, type, relatedTarget, cancelable) {
  const event = new CustomEvent(type, { bubbles: true, cancelable, detail: { relatedTarget } });
  // Bootstrap put relatedTarget on its events directly, so handlers can read it either way.
  Object.defineProperty(event, 'relatedTarget', { value: relatedTarget });
  return element.dispatchEvent(event);
}

/** The roving tabindex: the selected tab is a tab stop, the others are reached by arrow keys. @param {Element} tab */
function rove(tab) {
  const tabs = siblingsOf(tab);
  const current = tabs.find(t => t.classList.contains('active') && !isDisabled(t)) || tabs.find(t => !isDisabled(t));
  for (const t of tabs) t.setAttribute('tabindex', t === current ? '0' : '-1');
}

/**
 * Shows a tab's pane, as clicking the tab does. Does nothing for a disabled or active tab.
 * @param {Element | null} tab
 * @returns {boolean} whether it was switched
 */
export function showTab(tab) {
  if (!tab || isDisabled(tab) || tab.classList.contains('active')) return false;
  const tabs = siblingsOf(tab);
  const previous = tabs.find(t => t !== tab && t.classList.contains('active')) || null;
  if (previous && !fire(previous, 'hide.bs.tab', tab, true)) return false;
  if (!fire(tab, 'show.bs.tab', previous, true)) return false;

  for (const t of tabs) {
    if (t === tab) continue;
    t.classList.remove('active');
    t.setAttribute('aria-selected', 'false');
    // The first item in a list can carry `active` itself (the global settings' markup does)
    if (t.parentElement?.matches('li.nav-item')) t.parentElement.classList.remove('active');
    const pane = paneOf(t);
    if (pane) pane.classList.remove('active', 'show');
  }
  tab.classList.add('active');
  tab.setAttribute('aria-selected', 'true');
  if (tab.parentElement?.matches('li.nav-item')) tab.parentElement.classList.add('active');
  const pane = paneOf(tab);
  if (pane) {
    // A fade needs the pane laid out as `active` before `show` for the transition to run
    pane.classList.add('active');
    if (pane.classList.contains('fade')) void pane.offsetWidth;
    pane.classList.add('show');
  }
  rove(tab);
  if (previous) fire(previous, 'hidden.bs.tab', tab, false);
  fire(tab, 'shown.bs.tab', previous, false);
  return true;
}

/**
 * The index among the usable tabs that a key moves to from the one at `at`, or -1 for a key that
 * moves nowhere (#616, moved out of onKey so it can be tested). Left and Right step along a
 * horizontal list, Up and Down along a vertical one, wrapping round; Home and End go to the ends.
 * `at` is -1 when the focused tab is not usable (disabled or hidden), and a step then lands on
 * the first tab (forward) or the one before the last (back).
 * @param {string} key
 * @param {boolean} vertical
 * @param {number} count How many usable tabs there are
 * @param {number} at
 */
export function tabKeyTarget(key, vertical, count, at) {
  if (!count) return -1;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  const steps = {
    ArrowLeft: vertical ? 0 : -1, ArrowRight: vertical ? 0 : 1,
    ArrowUp: vertical ? -1 : 0, ArrowDown: vertical ? 1 : 0
  };
  // Own keys only, so an inherited name such as toString is not a step (#616)
  const step = Object.hasOwn(steps, key) ? steps[/** @type {'ArrowLeft'} */ (key)] : 0;
  return step ? (at + step + count) % count : -1;
}

/** @param {KeyboardEvent} event */
function onKey(event) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const tab = event.target instanceof Element ? event.target.closest(TOGGLE) : null;
  if (!tab) return;
  const vertical = tab.closest(LIST)?.getAttribute('aria-orientation') === 'vertical';
  const usable = siblingsOf(tab).filter(t => !isDisabled(t) && !isHidden(t));
  const to = tabKeyTarget(event.key, vertical, usable.length, usable.indexOf(/** @type {HTMLElement} */ (tab)));
  if (to < 0) return;
  const next = usable[to];
  event.preventDefault();
  next.focus();
  showTab(next);
}

/**
 * Gives the tab lists in a part of the page their roving tabindex. Tabs come only with the page
 * and with a view's HTML, so this runs on those and the page needn't watch every node added.
 * @param {ParentNode} root
 */
export function prepareTabs(root) {
  const tabs = root.querySelectorAll(TOGGLE);
  const seen = new Set();
  for (const tab of tabs) {
    const list = tab.closest(LIST) || tab;
    if (seen.has(list)) continue;
    seen.add(list);
    rove(tab);
  }
}

/**
 * Takes MT like every installer, though it needs none of it (#615).
 * @param {any} MT
 * @param {{ document: Document }} env
 */
export function installTabs(MT, env) {
  const document = env.document;
  document.addEventListener('click', event => {
    const tab = event.target instanceof Element ? event.target.closest(TOGGLE) : null;
    if (!tab) return;
    // An <a href="#pane"> would otherwise jump the page or change the address
    if (tab.tagName === 'A' || tab.tagName === 'AREA') event.preventDefault();
    showTab(tab);
  });
  document.addEventListener('keydown', onKey);
  prepareTabs(document);
}
