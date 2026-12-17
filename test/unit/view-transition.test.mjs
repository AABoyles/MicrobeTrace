// Unit tests for src/view-transition.js (#616): a quick change is animated with a view transition
// where the browser has one and the user has not asked for less motion (#491, #191), and runs at
// once otherwise. The browser is faked here: the document and matchMedia.
import test from 'node:test';
import assert from 'node:assert';
import { transition } from '../../src/view-transition.js';

const saved = { document: globalThis.document, matchMedia: globalThis.matchMedia };
const restore = () => {
  globalThis.document = saved.document;
  globalThis.matchMedia = saved.matchMedia;
};
const motion = reduce => { globalThis.matchMedia = () => ({ matches: reduce }); };

test('without view transitions the change runs at once and returns its result', () => {
  restore();
  globalThis.document = {};
  motion(false);
  let ran = 0;
  assert.strictEqual(transition(() => { ran++; return 'done'; }), 'done');
  assert.strictEqual(ran, 1);
});

test('with reduced motion the change runs at once, even where transitions exist', () => {
  let started = 0;
  globalThis.document = { startViewTransition: () => { started++; } };
  motion(true);
  let ran = 0;
  transition(() => { ran++; });
  assert.strictEqual(started, 0);
  assert.strictEqual(ran, 1);
  restore();
});

test('an error from a change that runs at once is thrown to the caller', () => {
  restore();
  globalThis.document = {};
  motion(false);
  assert.throws(() => transition(() => { throw new Error('boom'); }), /boom/);
});

test('with a view transition the change is handed to it, and its skipping does not fail the change', async () => {
  let handed = null, ran = 0;
  const logged = [];
  const originalError = console.error;
  console.error = (...args) => logged.push(args);
  try {
    globalThis.document = {
      startViewTransition(update) {
        handed = update;
        return {
          ready: Promise.reject(new Error('skipped')),
          finished: Promise.reject(new Error('skipped')),
          updateCallbackDone: Promise.reject(new Error('the change threw'))
        };
      }
    };
    motion(false);
    transition(() => { ran++; });
    assert.strictEqual(typeof handed, 'function');
    handed();
    assert.strictEqual(ran, 1);
    // Let the rejections be handled
    await new Promise(resolve => setImmediate(resolve));
    // Only a change that threw is reported, and skipping is not an error
    assert.strictEqual(logged.length, 1);
    assert.match(String(logged[0][0].message), /the change threw/);
  } finally {
    console.error = originalError;
    restore();
  }
});
