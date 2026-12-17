// Unit tests for src/toast.js (#616): one toast's life. It is shown with `.show`, hides itself
// after its delay unless the pointer or the focus is in it, restarts the whole delay when they
// leave, and is hidden for good when dismissed. The element is faked with an EventTarget.
import test from 'node:test';
import assert from 'node:assert';
import { toastLifecycle } from '../../src/toast.js';

// A stand-in toast: a classList and the events the lifecycle listens to
function fakeToast() {
  const el = new EventTarget();
  const classes = new Set();
  el.classList = {
    add: c => classes.add(c),
    remove: c => classes.delete(c),
    contains: c => classes.has(c)
  };
  el.enter = () => el.dispatchEvent(new Event('mouseenter'));
  el.leave = () => el.dispatchEvent(new Event('mouseleave'));
  el.focusIn = () => el.dispatchEvent(new Event('focusin'));
  el.focusOut = () => el.dispatchEvent(new Event('focusout'));
  return el;
}

test.beforeEach(t => t.mock.timers.enable({ apis: ['setTimeout'] }));
test.afterEach(t => t.mock.timers.reset());

test('a toast shows with the show class and hides itself after its delay', t => {
  const el = fakeToast();
  let hidden = 0;
  const toast = toastLifecycle(el, 800, () => hidden++);
  toast.show();
  assert.strictEqual(el.classList.contains('show'), true);
  t.mock.timers.tick(799);
  assert.strictEqual(el.classList.contains('show'), true);
  t.mock.timers.tick(1);
  assert.strictEqual(el.classList.contains('show'), false);
  assert.strictEqual(hidden, 1);
});

test('a toast with no delay stays until it is hidden', t => {
  const el = fakeToast();
  toastLifecycle(el, 0, () => {}).show();
  t.mock.timers.tick(60000);
  assert.strictEqual(el.classList.contains('show'), true);
});

test('the pointer in a toast holds it, and leaving restarts the whole delay', t => {
  const el = fakeToast();
  let hidden = 0;
  toastLifecycle(el, 1000, () => hidden++).show();
  t.mock.timers.tick(900);
  el.enter();
  t.mock.timers.tick(5000);
  assert.strictEqual(el.classList.contains('show'), true, 'held while the pointer is in it');
  el.leave();
  t.mock.timers.tick(999);
  assert.strictEqual(el.classList.contains('show'), true, 'the full delay starts again');
  t.mock.timers.tick(1);
  assert.strictEqual(hidden, 1);
});

test('keyboard focus in a toast holds it the same way', t => {
  const el = fakeToast();
  toastLifecycle(el, 500, () => {}).show();
  el.focusIn();
  t.mock.timers.tick(5000);
  assert.strictEqual(el.classList.contains('show'), true);
  el.focusOut();
  t.mock.timers.tick(500);
  assert.strictEqual(el.classList.contains('show'), false);
});

test('a pointer that leaves before the delay ends does not hide the toast early', t => {
  const el = fakeToast();
  toastLifecycle(el, 1000, () => {}).show();
  el.enter();
  el.leave();
  t.mock.timers.tick(999);
  assert.strictEqual(el.classList.contains('show'), true);
});

test('hiding is for good: the timer is cleared and a second hide does not report again', t => {
  const el = fakeToast();
  let hidden = 0;
  const toast = toastLifecycle(el, 1000, () => hidden++);
  toast.show();
  toast.hide();
  toast.hide();
  assert.strictEqual(hidden, 1);
  t.mock.timers.tick(5000);
  assert.strictEqual(hidden, 1);
});

test('a hold while the toast is hidden does not show it again', t => {
  const el = fakeToast();
  toastLifecycle(el, 1000, () => {}).hide();
  el.enter();
  el.leave();
  t.mock.timers.tick(5000);
  assert.strictEqual(el.classList.contains('show'), false);
});
