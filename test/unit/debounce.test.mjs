// Unit tests for src/debounce.js, which applies a run of threshold changes
// once at its start and once at its end (#416). Run with: node --test test/unit
import test from 'node:test';
import assert from 'node:assert';
import { debounce } from '../../src/debounce.js';

test('a lone call runs at once, and only once', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let runs = 0;
  const call = debounce(() => runs++, 300);
  call();
  assert.strictEqual(runs, 1);
  t.mock.timers.tick(1000);
  assert.strictEqual(runs, 1);
});

test('a run of calls close together runs at its first and after its last', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let runs = 0;
  const call = debounce(() => runs++, 300);
  // Ten arrow-key steps, 50 ms apart
  for (let i = 0; i < 10; i++) {
    call();
    t.mock.timers.tick(50);
  }
  assert.strictEqual(runs, 1, 'only the first, while they keep coming');
  t.mock.timers.tick(299);
  assert.strictEqual(runs, 2, 'and the last, once they stop');
  t.mock.timers.tick(1000);
  assert.strictEqual(runs, 2);
});

test('calls further apart than the wait each run at once', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let runs = 0;
  const call = debounce(() => runs++, 300);
  call();
  t.mock.timers.tick(400);
  call();
  assert.strictEqual(runs, 2);
});

test('cancel drops a pending run', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let runs = 0;
  const call = debounce(() => runs++, 300);
  call();
  call();
  call.cancel();
  t.mock.timers.tick(1000);
  assert.strictEqual(runs, 1);
  call();
  assert.strictEqual(runs, 2, 'and the next call runs at once');
});
