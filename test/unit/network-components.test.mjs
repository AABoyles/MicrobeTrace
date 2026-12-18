// Unit tests for the network's clusters-by-size layout (#574): the connected components, their
// packing (largest first, the same small sizes on rows of their own, singletons at the bottom,
// scaled to fit the simulation space) and the places it gives each node. Run with: npm test
import test from 'node:test';
import assert from 'node:assert';
import { arrangeComponents, componentRadius, connectedComponents, initialPositions, packComponents, SIZE_BANDS, SPACE } from '../../components/network/positions.js';

// Points joined into components of the given sizes, in that order: each a chain
function chains(sizes) {
  const pairs = [];
  let n = 0;
  sizes.forEach(size => {
    for (let j = 1; j < size; j++) pairs.push(n + j - 1, n + j);
    n += size;
  });
  return { n, pairs };
}

test('connectedComponents finds each component, in the order of its first point', () => {
  // 0-3, 1-2, 2-4; 5 alone; 6-7
  const out = connectedComponents(8, [0, 3, 1, 2, 2, 4, 6, 7]);
  assert.deepStrictEqual(out, [[0, 3], [1, 2, 4], [5], [6, 7]]);
  // No links: every point alone; links to points that aren't there are ignored
  assert.deepStrictEqual(connectedComponents(3, [0, 9, -1, 2]), [[0], [1], [2]]);
  assert.deepStrictEqual(connectedComponents(0, []), []);
});

test('connectedComponents handles thousands of nodes quickly', () => {
  const { n, pairs } = chains(Array.from({ length: 2000 }, (_, i) => 1 + (i % 7)));
  const start = performance.now();
  const out = connectedComponents(n, pairs);
  assert.strictEqual(out.length, 2000);
  assert.strictEqual(out.reduce((sum, c) => sum + c.length, 0), n);
  assert.ok(performance.now() - start < 500, 'took ' + (performance.now() - start) + ' ms');
});

test('packComponents puts the largest first, the same sizes together and singletons last', () => {
  const sizes = [1, 2, 30, 1, 3, 2, 12, 3, 1, 2, 1];
  const { n, pairs } = chains(sizes);
  const components = connectedComponents(n, pairs);
  const { order, centers, radii, scale } = packComponents(components, 60);
  assert.strictEqual(scale, 1);
  assert.deepStrictEqual(order.map(c => components[c].length), [30, 12, 3, 3, 2, 2, 2, 1, 1, 1, 1]);
  // Ties go by the first point, so an unchanged component keeps its place in the order
  const pairsInOrder = order.filter(c => components[c].length === 2);
  assert.deepStrictEqual(pairsInOrder, pairsInOrder.slice().sort((a, b) => components[a][0] - components[b][0]));
  const y = c => centers[2 * c + 1];
  const bySize = size => order.filter(c => components[c].length === size);
  // The largest is at the top left (cosmos.gl's y runs up the screen, so the top has the largest y)
  const largest = order[0];
  order.slice(1).forEach(c => {
    assert.ok(y(c) + radii[c] <= y(largest) + radii[largest] + 1e-3, 'nothing above the largest');
  });
  // Each small size has rows of its own: every triple is above every pair, every pair above every singleton
  const below = (a, b) => bySize(a).every(i => bySize(b).every(j => y(i) > y(j)));
  assert.ok(below(3, 2));
  assert.ok(below(2, 1));
  // The pairs share a row
  assert.strictEqual(new Set(bySize(2).map(y)).size, 1);
  // Nothing overlaps
  for (let a = 0; a < components.length; a++) {
    for (let b = a + 1; b < components.length; b++) {
      const d = Math.hypot(centers[2 * a] - centers[2 * b], centers[2 * a + 1] - centers[2 * b + 1]);
      assert.ok(d >= radii[a] + radii[b] - 1e-3, `components ${a} and ${b} overlap`);
    }
  }
  // Centred on the middle of the space
  const xs = order.map(c => centers[2 * c]);
  const ys = order.map(c => centers[2 * c + 1]);
  const mid = (Math.min(...xs) + Math.max(...xs)) / 2;
  assert.ok(Math.abs(mid - SPACE / 2) < 200);
  assert.ok(Math.min(...ys) < SPACE / 2 && Math.max(...ys) > SPACE / 2);
  // and the largest's row starts at the left
  const left = c => centers[2 * c] - radii[c];
  order.filter(c => components[c].length > 1).forEach(c => assert.ok(left(largest) <= left(c) + 1e-3));
});

test('packComponents shares rows among components larger than the size bands', () => {
  const sizes = [SIZE_BANDS + 1, SIZE_BANDS + 5, SIZE_BANDS + 1];
  const { n, pairs } = chains(sizes);
  const components = connectedComponents(n, pairs);
  const { order, centers } = packComponents(components, 60, { room: 1e9 });
  assert.deepStrictEqual(order.map(c => components[c].length), [SIZE_BANDS + 5, SIZE_BANDS + 1, SIZE_BANDS + 1]);
  // Rows are filled left to right: the second is beside the first, not under it
  assert.ok(centers[2 * order[1]] > centers[2 * order[0]]);
});

test('packComponents scales a big network down to fit the simulation space', () => {
  const { n, pairs } = chains(Array.from({ length: 3000 }, (_, i) => (i % 10 === 0 ? 40 : 1 + (i % 4))));
  const components = connectedComponents(n, pairs);
  const { centers, radii, scale } = packComponents(components, 60);
  assert.ok(scale < 1);
  for (let c = 0; c < components.length; c++) {
    assert.ok(centers[2 * c] - radii[c] >= 0 && centers[2 * c] + radii[c] <= SPACE, 'inside the space');
    assert.ok(centers[2 * c + 1] - radii[c] >= 0 && centers[2 * c + 1] + radii[c] <= SPACE, 'inside the space');
  }
});

test('componentRadius grows with the component', () => {
  assert.ok(componentRadius(1, 60) < componentRadius(2, 60));
  assert.ok(componentRadius(2, 60) < componentRadius(100, 60));
});

test('arrangeComponents pulls each node to its component and starts it nearby', () => {
  const { n, pairs } = chains([5, 1, 2]);
  const { components, attractors, starts, componentOf } = arrangeComponents(n, pairs, 60);
  assert.strictEqual(components.length, 3);
  assert.deepStrictEqual(Array.from(componentOf), [0, 0, 0, 0, 0, 1, 2, 2]);
  // Every node of a component has the same attractor
  for (let i = 1; i < 5; i++) {
    assert.strictEqual(attractors[2 * i], attractors[0]);
    assert.strictEqual(attractors[2 * i + 1], attractors[1]);
  }
  // Starts lie within the component's room
  const r = componentRadius(5, 60);
  for (let i = 0; i < 5; i++) {
    assert.ok(Math.hypot(starts[2 * i] - attractors[0], starts[2 * i + 1] - attractors[1]) <= r + 1e-3);
  }
  // A singleton starts on its spot
  assert.strictEqual(starts[10], attractors[10]);
  assert.ok([...attractors, ...starts].every(Number.isFinite));
});

test('initialPositions puts new nodes in their component\'s place and keeps known ones', () => {
  const points = [{ _id: 'a', x: 10, y: 20 }, { _id: 'b' }, { _id: 'c' }];
  const view = { points, links: [], pointIndex: new Map(points.map((d, i) => [d._id, i])), get: key => ({ 'link-length': 0, 'polygons-show': false })[key] };
  const arrangement = arrangeComponents(3, [0, 1], 60);
  const pos = initialPositions(view, arrangement);
  assert.deepStrictEqual([pos[0], pos[1]], [10, 20]);
  assert.deepStrictEqual([pos[2], pos[3], pos[4], pos[5]], Array.from(arrangement.starts.slice(2, 6)));
});
