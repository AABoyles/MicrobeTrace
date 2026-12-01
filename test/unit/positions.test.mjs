// Unit tests for src/positions.js: the network's positions are read back from
// the GPU only when they've changed, and its layout stops once it has settled
// (#415). Run with: node --test test/unit
import test from 'node:test';
import assert from 'node:assert';
import { createPositionCache, settled, whenGpuIdle, SETTLED_ALPHA, LONGEST_LAYOUT_MS } from '../../src/positions.js';

// A stand-in for a cosmos.gl graph: its position texture has a version that
// goes up on every write, as cosmos.gl's does
function fakeGraph(n = 3) {
  const texture = {};
  const graph = {
    version: 0, reads: 0, positions: new Float32Array(2 * n),
    getPointPositionTexture: () => ({ texture, version: graph.version, pointCount: n }),
    getPointPositionsArray: () => {
      graph.reads++;
      return graph.positions.slice();
    },
    step() {
      graph.positions = graph.positions.map(v => v + 1);
      graph.version++;
    }
  };
  return graph;
}

test('positions are read back once while they stay the same', () => {
  const graph = fakeGraph();
  const cache = createPositionCache(() => graph);
  const first = cache.get();
  assert.strictEqual(cache.get(), first);
  assert.strictEqual(cache.get(), first);
  assert.strictEqual(graph.reads, 1);
  assert.strictEqual(cache.reads, 1);
  assert.ok(cache.fresh());
});

test('a step of the layout (or a drag, or new positions) means a new read', () => {
  const graph = fakeGraph();
  const cache = createPositionCache(() => graph);
  cache.get();
  graph.step();
  assert.ok(!cache.fresh());
  assert.deepStrictEqual(Array.from(cache.get()), [1, 1, 1, 1, 1, 1]);
  assert.strictEqual(graph.reads, 2);
});

test('a new texture (new points) means a new read, even at the same version', () => {
  let graph = fakeGraph();
  const cache = createPositionCache(() => graph);
  cache.get();
  graph = fakeGraph();
  cache.get();
  assert.strictEqual(graph.reads, 1);
  assert.strictEqual(cache.reads, 2);
});

test('with no graph (the view closed) there is nothing to read', async () => {
  const cache = createPositionCache(() => null);
  assert.strictEqual(cache.get().length, 0);
  assert.strictEqual((await cache.read()).length, 0);
  assert.ok(!cache.fresh());
});

test('read waits for the GPU only when the positions have changed', async () => {
  const graph = fakeGraph();
  let waits = 0;
  const cache = createPositionCache(() => graph, async () => { waits++; });
  await cache.read();
  await cache.read();
  assert.strictEqual(waits, 1);
  assert.strictEqual(graph.reads, 1);
  graph.step();
  await cache.read();
  assert.strictEqual(waits, 2);
  assert.strictEqual(graph.reads, 2);
});

test('the layout stops once its alpha has decayed, or it has run long enough', () => {
  assert.ok(!settled(0.3, 0));
  assert.ok(!settled(SETTLED_ALPHA * 1.01, LONGEST_LAYOUT_MS - 1));
  assert.ok(settled(SETTLED_ALPHA * 0.99, 0), 'decayed');
  assert.ok(settled(0.3, LONGEST_LAYOUT_MS), 'run its time');
  // (Starting at 0.3 and losing about 0.14% a step, as cosmos.gl's default
  // decay does, it's settled in well under cosmos.gl's own 4,000 steps)
  let alpha = 0.3, steps = 0;
  const decay = 1 - Math.pow(0.001, 1 / 5000);
  while (!settled(alpha, 0)) {
    alpha -= alpha * decay;
    steps++;
  }
  assert.ok(steps > 500 && steps < 2000, `${steps} steps`);
});

test('whenGpuIdle polls a fence without waiting on it', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  let polls = 0, deleted = 0, flushed = 0;
  const gl = {
    SYNC_GPU_COMMANDS_COMPLETE: 1, TIMEOUT_EXPIRED: 2, ALREADY_SIGNALED: 3,
    fenceSync: () => ({}),
    flush: () => flushed++,
    isContextLost: () => false,
    clientWaitSync: (sync, flags, timeout) => {
      assert.strictEqual(timeout, 0, 'never a blocking wait');
      return ++polls < 3 ? gl.TIMEOUT_EXPIRED : gl.ALREADY_SIGNALED;
    },
    deleteSync: () => deleted++
  };
  let done = false;
  const idle = whenGpuIdle(/** @type {any} */ (gl)).then(() => { done = true; });
  assert.strictEqual(flushed, 1);
  await Promise.resolve();
  assert.ok(!done);
  t.mock.timers.tick(16);
  t.mock.timers.tick(16);
  await idle;
  assert.strictEqual(polls, 3);
  assert.strictEqual(deleted, 1);
});

test('whenGpuIdle gives up after its limit, and resolves at once without WebGL2', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  await whenGpuIdle(null);
  const gl = {
    SYNC_GPU_COMMANDS_COMPLETE: 1, TIMEOUT_EXPIRED: 2,
    fenceSync: () => ({}), flush() {}, isContextLost: () => false,
    clientWaitSync: () => gl.TIMEOUT_EXPIRED, deleteSync() {}
  };
  let done = false;
  const idle = whenGpuIdle(/** @type {any} */ (gl), 100).then(() => { done = true; });
  for (let i = 0; i < 10 && !done; i++) {
    t.mock.timers.tick(16);
    await Promise.resolve();
  }
  await idle;
  assert.ok(done);
});
