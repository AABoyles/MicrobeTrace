// The Network Statistics view's measures (#572): brandesFrom against brandes() and pathLengths(),
// its sampled estimates, PageRank, and the worker's quick and heavy statistics and cluster figures.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildNetwork, brandes, pathLengths, brandesFrom, sampleNodes, pageRank
} from '../../src/network-algorithms.js';
import {
  toCSR, fromCSR, quickStatistics, heavyStatistics, clusterDiameters, handle
} from '../../workers/network-statistics.js';
import { makeSession } from '../../src/session.js';

const net = (n, pairs) => buildNetwork(n, pairs.keys(), e => pairs[e][0], e => pairs[e][1]);

// A random network with a seeded generator, so a failure can be repeated
function randomNetwork(n, links, seed) {
  let state = seed;
  const random = () => { state = (state * 1103515245 + 12345) % 2147483648; return state / 2147483648; };
  const pairs = [];
  for (let i = 0; i < links; i++) pairs.push([Math.floor(random() * n), Math.floor(random() * n)]);
  return net(n, pairs);
}
const close = (a, b, message) => assert.ok(Math.abs(a - b) < 1e-9, `${message}: ${a} vs ${b}`);
const connectedOf = g => g.nbr.map((list, x) => list.length ? x : -1).filter(x => x >= 0);

test('brandesFrom every connected node gives what brandes() and pathLengths() give', () => {
  for (const seed of [1, 2, 3, 4]) {
    const g = randomNetwork(40, 50, seed);
    const exact = brandesFrom(g, connectedOf(g));
    const reference = brandes(g), paths = pathLengths(g);
    assert.equal(exact.exact, true);
    for (let x = 0; x < 40; x++) {
      close(exact.betweenness[x], reference.betweenness[x], 'betweenness of ' + x);
      close(exact.closeness[x], reference.closeness[x], 'closeness of ' + x);
    }
    assert.equal(exact.diameter, paths.diameter);
    close(exact.averagePathLength, paths.averagePathLength, 'average path length');
    assert.equal(exact.pairs, 2 * paths.pairs);
  }
});

test('brandesFrom a chain: eccentricities, and none for nodes not searched from', () => {
  const g = net(5, [[0, 1], [1, 2], [2, 3]]);
  const r = brandesFrom(g, [0, 1, 2, 3]);
  assert.deepEqual(Array.from(r.eccentricity), [3, 2, 2, 3, -1]);
  assert.equal(r.diameter, 3);
  const none = brandesFrom(net(3, []), []);
  assert.equal(none.diameter, null);
  assert.equal(none.averagePathLength, null);
});

test('a sample of sources estimates betweenness and closeness, scaled to the whole', () => {
  const g = randomNetwork(400, 800, 7);
  const all = connectedOf(g);
  const exact = brandesFrom(g, all), estimate = brandesFrom(g, sampleNodes(all, 200, 3));
  assert.equal(estimate.exact, false);
  assert.equal(estimate.sources, 200);
  const sum = a => a.reduce((s, v) => s + v, 0);
  // The totals agree to within a few percent, and the diameter is a lower bound
  assert.ok(Math.abs(sum(estimate.betweenness) / sum(exact.betweenness) - 1) < 0.1);
  assert.ok(Math.abs(sum(estimate.closeness) / sum(exact.closeness) - 1) < 0.1);
  assert.ok(estimate.diameter <= exact.diameter);
  assert.ok(Math.abs(estimate.averagePathLength / exact.averagePathLength - 1) < 0.1);
});

test('sampleNodes picks k distinct items, the same for a seed', () => {
  const list = Array.from({ length: 50 }, (_, i) => i);
  const a = sampleNodes(list, 10, 5), b = sampleNodes(list, 10, 5);
  assert.deepEqual(a, b);
  assert.equal(new Set(a).size, 10);
  assert.deepEqual(sampleNodes(list, 60), list);
});

test('pageRank sums to 1, is even on a cycle and highest at a star\'s hub', () => {
  const cycle = pageRank(net(4, [[0, 1], [1, 2], [2, 3], [3, 0]]));
  cycle.forEach(v => close(v, 0.25, 'cycle'));
  const star = pageRank(net(5, [[0, 1], [0, 2], [0, 3], [4, 4]]));
  close(star.reduce((a, b) => a + b, 0), 1, 'sum');
  assert.ok(star[0] > star[1]);
  close(star[1], star[2], 'leaves');
  assert.deepEqual(Array.from(pageRank(net(0, []))), []);
});

test('toCSR and fromCSR carry a network across to the worker', () => {
  const g = net(4, [[0, 1], [1, 2], [2, 0]]);
  const { offsets, targets } = toCSR(g);
  assert.deepEqual(Array.from(offsets), [0, 2, 4, 6, 6]);
  assert.deepEqual(fromCSR(offsets, targets).nbr, g.nbr);
});

test('quickStatistics counts, and gives each cluster its links, density and mean degree', () => {
  // A triangle (cluster 0), a pair (cluster 1), a node alone (cluster 2), one with no cluster
  const g = net(7, [[0, 1], [1, 2], [2, 0], [3, 4]]);
  const q = quickStatistics(g, [0, 0, 0, 1, 1, 2, null]);
  assert.equal(q.nodes, 7);
  assert.equal(q.links, 4);
  close(q.density, 4 / 21, 'density');
  assert.equal(q.components, 4);
  assert.equal(q.largestComponent, 3);
  assert.equal(q.isolated, 2);
  assert.deepEqual(q.degreeSummary.distribution, [{ degree: 0, count: 2 }, { degree: 1, count: 2 }, { degree: 2, count: 3 }]);
  assert.deepEqual(q.clusters, [
    { cluster: 0, nodes: 3, links: 3, density: 1, meanDegree: 2 },
    { cluster: 1, nodes: 2, links: 1, density: 1, meanDegree: 1 },
    { cluster: 2, nodes: 1, links: 0, density: null, meanDegree: 0 }
  ]);
});

test('clusterDiameters takes each cluster\'s greatest eccentricity', () => {
  const d = clusterDiameters(Int32Array.of(2, 1, 2, 1, 1, -1), [0, 0, 0, 1, 1, 2]);
  assert.deepEqual([...d], [[0, 2], [1, 1], [2, null]]);
});

test('heavyStatistics reports progress up to 1, and its exact values match brandes()', () => {
  const g = randomNetwork(30, 40, 9);
  const seen = [];
  const r = heavyStatistics(g, {}, f => seen.push(f));
  assert.equal(r.exact, true);
  assert.equal(seen.at(-1), 1);
  assert.ok(seen.every((f, i) => !i || f >= seen[i - 1]));
  const reference = brandes(g);
  for (let x = 0; x < 30; x++) close(r.betweenness[x], reference.betweenness[x], 'betweenness');
  assert.ok(r.eigenvector.length === 30 && r.pageRank.length === 30 && r.clustering.length === 30);
  const sampled = heavyStatistics(g, { sample: 5 });
  assert.equal(sampled.exact, false);
  assert.equal(sampled.sources, 5);
});

test('the worker replies with progress, then its answer with the arrays transferred', () => {
  const { offsets, targets } = toCSR(net(3, [[0, 1], [1, 2]]));
  const replies = [];
  handle({ offsets, targets }, (reply, transfer) => replies.push({ reply, transfer }));
  const last = replies.at(-1);
  assert.ok(replies.slice(0, -1).every(r => typeof r.reply.progress === 'number'));
  assert.equal(last.reply.diameter, 2);
  assert.equal(last.transfer.length, 6);
  close(last.reply.betweenness[1], 1, 'the middle of a chain of three');
});

test('MT.session.removeNodeFields takes a computed field off the nodes and the field list', () => {
  const emitted = [];
  const root = { session: { data: { nodes: [{ _id: 'a' }, { _id: 'b' }], nodeFields: ['id'] } } };
  const MT = { events: { emit: (type, detail) => emitted.push([type, detail]) } };
  const S = makeSession(MT, root);
  S.setNodeValues('network_degree', node => node._id === 'a' ? 1 : 2);
  assert.deepEqual(root.session.data.nodeFields, ['id', 'network_degree']);
  emitted.length = 0;
  S.removeNodeFields('network_degree', 'not_there');
  assert.deepEqual(root.session.data.nodeFields, ['id']);
  assert.ok(root.session.data.nodes.every(node => !('network_degree' in node)));
  assert.deepEqual(emitted[0], ['session-data-change', ['fields']]);
  emitted.length = 0;
  S.removeNodeFields('network_degree');
  assert.deepEqual(emitted, []);
});

// The fields kept current while the view is closed (#662)
import { shouldRecompute, visibleNetwork } from '../../src/network-statistics-fields.js';
test('fields are recomputed only for a changed network, with fields written and the view closed (#662)', () => {
  const base = { fields: ['network_betweenness'], viewOpen: false, key: 'b', lastKey: 'a' };
  assert.equal(shouldRecompute(base), true);
  assert.equal(shouldRecompute({ ...base, lastKey: 'b' }), false);
  assert.equal(shouldRecompute({ ...base, lastKey: null }), true);
  assert.equal(shouldRecompute({ ...base, viewOpen: true }), false);
  assert.equal(shouldRecompute({ ...base, fields: [] }), false);
  assert.equal(shouldRecompute({ ...base, fields: ['some_file_field'] }), false);
});
test('the visible network key changes with the links and the shown nodes (#662)', () => {
  const make = (visibleCount, hidden) => ({ data: {
    graph: { index: new Map([['1', 0], ['2', 1]]), edgeCount: 3, visibleVersion: 1, visibleCount },
    nodes: [{ _id: 1 }, { _id: 2, visible: !hidden }]
  } });
  const a = visibleNetwork(make(2, false)).key;
  assert.equal(visibleNetwork(make(2, false)).key, a);
  assert.notEqual(visibleNetwork(make(1, false)).key, a);
  assert.notEqual(visibleNetwork(make(2, true)).key, a);
});
