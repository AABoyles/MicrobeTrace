// Unit tests for src/dialogs.js (#616, #490): the dialog state machine. A dialog is opened and
// closed with a fade, so it has phases (closed, opening, open, closing), its events (dialog-show,
// dialog-shown, dialog-hide, dialog-hidden) can be cancelled before they happen, and the focus
// goes back to what opened it. The browser's <dialog> is faked here (show, showModal and close
// set `open`), with timers mocked so the fade's end is ticked to.
import test from 'node:test';
import assert from 'node:assert';
import { showDialog, hideDialog, isDialogOpen, dialog } from '../../src/dialogs.js';

class FakeElement extends EventTarget {
  constructor(attributes = {}) {
    super();
    this.attributes = new Map(Object.entries(attributes));
    this.classes = new Set();
    this.dataset = {};
    this.isConnected = true;
    this.open = false;
    this.calls = [];
    this.parentNode = null;
    this.offsetWidth = 0;
    this.children = [];
  }
  get classList() { return { add: c => this.classes.add(c), remove: c => this.classes.delete(c), contains: c => this.classes.has(c) }; }
  hasAttribute(name) { return this.attributes.has(name); }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  removeAttribute(name) { this.attributes.delete(name); }
  querySelector() { return null; }
  getClientRects() { return this.isConnected ? [{}] : []; }
  show() { this.open = true; this.calls.push('show'); }
  showModal() { this.open = true; this.calls.push('showModal'); }
  close() { this.open = false; this.calls.push('close'); }
  contains(node) { return node === this; }
  focus() { this.focused = (this.focused || 0) + 1; globalThis.document.activeElement = this; }
  appendChild(node) { this.children.push(node); return node; }
}

// The events a dialog fires, recorded in order
function record(el) {
  const seen = [];
  for (const type of ['dialog-show', 'dialog-shown', 'dialog-hide', 'dialog-hidden']) el.addEventListener(type, e => seen.push(e.type));
  return seen;
}

const saved = { document: globalThis.document, getComputedStyle: globalThis.getComputedStyle };
let body;
test.beforeEach(t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  body = new FakeElement();
  globalThis.document = { body, activeElement: body };
  // No transition: the fade ends at once, so the timers tick the phases through
  globalThis.getComputedStyle = () => ({ transitionDuration: '0s', transitionDelay: '0s' });
});
test.afterEach(t => {
  t.mock.timers.reset();
  globalThis.document = saved.document;
  globalThis.getComputedStyle = saved.getComputedStyle;
});

test('an action dialog opens modally, fades in, and reports when it is shown', t => {
  const el = new FakeElement();
  const seen = record(el);
  showDialog(el);
  assert.deepStrictEqual(el.calls, ['showModal']);
  assert.strictEqual(el.classList.contains('show'), true);
  assert.strictEqual(isDialogOpen(el), true, 'opening counts as open');
  assert.deepStrictEqual(seen, ['dialog-show']);
  t.mock.timers.tick(0);
  assert.deepStrictEqual(seen, ['dialog-show', 'dialog-shown']);
  assert.strictEqual(isDialogOpen(el), true);
});

test('a dialog marked nonmodal opens with show(), so the page behind stays in use', t => {
  const el = new FakeElement({ 'data-nonmodal': '' });
  showDialog(el);
  t.mock.timers.tick(0);
  assert.deepStrictEqual(el.calls, ['show']);
});

test('a dialog that is already open or opening is not shown again', () => {
  const el = new FakeElement();
  const seen = record(el);
  showDialog(el);
  showDialog(el);
  assert.deepStrictEqual(el.calls, ['showModal']);
  assert.deepStrictEqual(seen, ['dialog-show']);
});

test('a dialog-show that is cancelled does not open', () => {
  const el = new FakeElement();
  el.addEventListener('dialog-show', e => e.preventDefault());
  showDialog(el);
  assert.deepStrictEqual(el.calls, []);
  assert.strictEqual(isDialogOpen(el), false);
});

test('the fade ends, then the dialog closes and reports it is hidden, and the opener gets the focus back', t => {
  const opener = new FakeElement();
  const el = new FakeElement();
  body.children.push(opener);
  globalThis.document.activeElement = opener;
  opener.isConnected = true;
  const seen = record(el);
  showDialog(el);
  t.mock.timers.tick(0);
  // The focus moves into the dialog, as the browser does with showModal
  el.focus();
  hideDialog(el);
  assert.strictEqual(el.classList.contains('show'), false);
  assert.strictEqual(isDialogOpen(el), false);
  assert.deepStrictEqual(el.calls, ['showModal'], 'not closed until the fade has ended');
  t.mock.timers.tick(0);
  assert.deepStrictEqual(el.calls, ['showModal', 'close']);
  assert.deepStrictEqual(seen, ['dialog-show', 'dialog-shown', 'dialog-hide', 'dialog-hidden']);
  assert.strictEqual(globalThis.document.activeElement, opener);
});

test('a dialog-hide that is cancelled keeps it open', t => {
  const el = new FakeElement();
  el.addEventListener('dialog-hide', e => e.preventDefault());
  showDialog(el);
  t.mock.timers.tick(0);
  hideDialog(el);
  t.mock.timers.tick(10);
  assert.strictEqual(isDialogOpen(el), true);
  assert.deepStrictEqual(el.calls, ['showModal']);
});

test('a dialog closed before it has finished opening still reports that it was shown, so waiters hear it', t => {
  const el = new FakeElement();
  const seen = record(el);
  showDialog(el);
  hideDialog(el);
  t.mock.timers.tick(0);
  // The hide is announced first, then the shown that the fade would have sent (#490)
  assert.deepStrictEqual(seen, ['dialog-show', 'dialog-hide', 'dialog-shown', 'dialog-hidden']);
  assert.strictEqual(isDialogOpen(el), false);
});

test('hiding a dialog that is closed, or already closing, does nothing', t => {
  const el = new FakeElement();
  const seen = record(el);
  hideDialog(el);
  hideDialog(null);
  showDialog(el);
  t.mock.timers.tick(0);
  hideDialog(el);
  hideDialog(el);
  t.mock.timers.tick(0);
  assert.deepStrictEqual(seen, ['dialog-show', 'dialog-shown', 'dialog-hide', 'dialog-hidden']);
});

test('opened again while it is fading out, it is closed at once and then opened', t => {
  const el = new FakeElement();
  showDialog(el);
  t.mock.timers.tick(0);
  hideDialog(el);
  showDialog(el);
  assert.deepStrictEqual(el.calls, ['showModal', 'close', 'showModal']);
  t.mock.timers.tick(0);
  assert.strictEqual(isDialogOpen(el), true);
});

test('keyboard: false keeps Escape from closing the dialog, by closedby="none"', () => {
  const el = new FakeElement();
  showDialog(el, { keyboard: false });
  assert.strictEqual(el.attributes.get('closedby'), 'none');
  const other = new FakeElement();
  showDialog(other);
  assert.strictEqual(other.hasAttribute('closedby'), false);
});

test('the Bootstrap-style wrapper opens, closes and toggles a dialog', t => {
  const el = new FakeElement();
  const modal = dialog(el);
  modal.toggle();
  assert.strictEqual(isDialogOpen(el), true);
  t.mock.timers.tick(0);
  modal.toggle();
  t.mock.timers.tick(0);
  assert.strictEqual(isDialogOpen(el), false);
  modal.show();
  modal.hide();
  t.mock.timers.tick(0);
  assert.strictEqual(isDialogOpen(el), false);
});

test('a null dialog is ignored', () => {
  assert.doesNotThrow(() => { showDialog(null); hideDialog(null); });
  assert.strictEqual(isDialogOpen(null), false);
});
