// The shared network algorithms (#588): distances, paths and their ties, components, the k-core,
// centralities and the statistics, on small networks worked out by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildNetwork, networkFromGraph, networkOfNodes, degrees, bfsDistances, egoNetwork, shortestPath,
  connectedComponents, coreNumbers, kCore, brandes, eigenvectorCentrality, degreeSummary, meanDegree,
  density, clusteringCoefficient, pathLengths
} from '../../src/network-algorithms.js';

// Edges as [source, target] pairs; edge e is pairs[e]
const net = (n, pairs) => buildNetwork(n, pairs.keys(), e => pairs[e][0], e => pairs[e][1]);

// 0-1-2-3 a chain, 4-5 a pair, 6 alone
const chain = [[0, 1], [1, 2], [2, 3], [4, 5]];
// A square 0-1-2-3-0 with a tail 3-4: two shortest paths from 0 to 2
const square = [[0, 1], [1, 2], [2, 3], [3, 0], [3, 4]];

test('buildNetwork lists each link from both ends, with its edge', () => {
  const g = net(3, [[0, 1], [1, 2]]);
  assert.deepEqual(g.nbr, [[1], [0, 2], [1]]);
  assert.deepEqual(g.eds, [[0], [0, 1], [1]]);
  assert.equal(g.count, 2);
  assert.deepEqual(Array.from(degrees(g)), [1, 2, 1]);
});

test('networkFromGraph reads the visible links or every link of a graph store', () => {
  const pairs = [[0, 1], [1, 2], [2, 0]];
  const g = {
    nodeCount: 3, visible: Uint32Array.of(0, 2, 99), visibleCount: 2,
    source: e => pairs[e][0], target: e => pairs[e][1],
    forEachEdge: fn => pairs.forEach((p, e) => fn(e))
  };
  assert.deepEqual(networkFromGraph(g).nbr, [[1, 2], [0], [0]]);
  assert.deepEqual(networkFromGraph(g, 'all').nbr, [[1, 2], [0, 2], [1, 0]]);
});

test('networkOfNodes re-indexes by place in a node list, leaving out nodes it can\'t place', () => {
  const g = net(3, [[0, 1], [1, 2]]);
  const nodes = [{ x: 2 }, { x: 1 }, { x: undefined }];
  const r = networkOfNodes(nodes, g, d => d.x);
  assert.deepEqual(r.nbr, [[1], [0], []]);
  assert.deepEqual(r.eds, [[1], [1], []]);
});

test('bfsDistances counts links from the nearest source, and stops at maxDepth', () => {
  const g = net(7, chain);
  assert.deepEqual(Array.from(bfsDistances(g, 0)), [0, 1, 2, 3, -1, -1, -1]);
  assert.deepEqual(Array.from(bfsDistances(g, [0, 3])), [0, 1, 1, 0, -1, -1, -1]);
  assert.deepEqual(Array.from(bfsDistances(g, [0], 1)), [0, 1, -1, -1, -1, -1, -1]);
  // A source out of range is left out
  assert.deepEqual(Array.from(bfsDistances(g, [99, 6])), [-1, -1, -1, -1, -1, -1, 0]);
  assert.deepEqual(egoNetwork(g, [1], 1), [0, 1, 2]);
  assert.deepEqual(egoNetwork(g, [1], 0), [1]);
});

test('shortestPath by links counts the paths that tie, and takes the one with the least weight', () => {
  const g = net(5, square);
  const plain = shortestPath(g, 0, 2);
  assert.equal(plain.found, true);
  assert.equal(plain.links, 2);
  assert.equal(plain.distance, 2);
  assert.equal(plain.ties, 2);
  // Through 3 is lighter: 0-3 (0.1) and 3-2 (0.1) against 0-1 (1) and 1-2 (1)
  const w = [1, 1, 0.1, 0.1, 5];
  const light = shortestPath(g, 0, 2, { weight: e => w[e] });
  assert.deepEqual(light.path, [0, 3, 2]);
  assert.deepEqual(light.edges, [3, 2]);
  assert.ok(Math.abs(light.distance - 0.2) < 1e-12);
  assert.equal(light.ties, 2);
});

test('shortestPath by links still finds a path through a link with no weight, and says its sum is unknown', () => {
  const g = net(3, [[0, 1], [1, 2]]);
  const r = shortestPath(g, 0, 2, { weight: e => [NaN, 0.5][e] });
  assert.equal(r.links, 2);
  assert.ok(Number.isNaN(r.distance));
  const inf = shortestPath(g, 0, 2, { weight: e => [Infinity, 0.5][e] });
  assert.equal(inf.distance, Infinity);
});

test('shortestPath by weight goes the long way round when it is lighter, and skips links with no weight', () => {
  // 0-2 directly weighs 1; 0-1-2 weighs 0.2; 0-3-2 has a NaN link
  const pairs = [[0, 2], [0, 1], [1, 2], [0, 3], [3, 2]];
  const w = [1, 0.1, 0.1, NaN, 0];
  const g = net(4, pairs);
  const r = shortestPath(g, 0, 2, { by: 'weight', weight: e => w[e] });
  assert.deepEqual(r.path, [0, 1, 2]);
  assert.equal(r.links, 2);
  assert.ok(Math.abs(r.distance - 0.2) < 1e-12);
  assert.equal(r.ties, 1);
  // Equal sums tie
  const even = shortestPath(net(5, square), 0, 2, { by: 'weight', weight: () => 1 });
  assert.equal(even.ties, 2);
  // Negative weights count as 0
  assert.equal(shortestPath(net(2, [[0, 1]]), 0, 1, { by: 'weight', weight: () => -3 }).distance, 0);
});

test('shortestPath says when there is no path, and a node reaches itself in no links', () => {
  const g = net(7, chain);
  assert.equal(shortestPath(g, 0, 5).found, false);
  assert.equal(shortestPath(g, 0, 5, { by: 'weight', weight: () => 1 }).found, false);
  assert.equal(shortestPath(g, 0, 99).found, false);
  const self = shortestPath(g, 2, 2);
  assert.deepEqual([self.found, self.links, self.distance, self.path, self.ties], [true, 0, 0, [2], 1]);
});

test('connectedComponents numbers components in order and names the largest', () => {
  const r = connectedComponents(net(7, chain));
  assert.deepEqual(Array.from(r.component), [0, 0, 0, 0, 1, 1, 2]);
  assert.deepEqual(r.sizes, [4, 2, 1]);
  assert.equal(r.largest, 0);
  assert.equal(connectedComponents(net(0, [])).largest, -1);
});

test('coreNumbers and kCore find the densely linked core, ignoring loops and repeated links', () => {
  // A triangle 0-1-2 with a tail 2-3, a repeated link 3-4 and a loop on 4
  const g = net(5, [[0, 1], [1, 2], [2, 0], [2, 3], [3, 4], [3, 4], [4, 4]]);
  assert.deepEqual(Array.from(coreNumbers(g)), [2, 2, 2, 1, 1]);
  assert.deepEqual(Array.from(kCore(g, 2)), [1, 1, 1, 0, 0]);
  assert.deepEqual(Array.from(kCore(g, 3)), [0, 0, 0, 0, 0]);
  // A 4-clique is a 3-core
  const clique = net(4, [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3]]);
  assert.deepEqual(Array.from(coreNumbers(clique)), [3, 3, 3, 3]);
});

test('brandes gives normalized betweenness and closeness over the connected nodes', () => {
  // A star: the centre lies on every path between leaves
  const star = net(5, [[0, 1], [0, 2], [0, 3], [0, 4]]);
  const r = brandes(star);
  assert.equal(r.connected, 5);
  // 6 pairs of leaves, counted from both ends (12), over (5-1)(5-2) = 12
  assert.equal(r.betweenness[0], 1);
  assert.equal(r.betweenness[1], 0);
  assert.equal(r.closeness[0], 1);
  // A leaf reaches 4 nodes in 1 + 2 + 2 + 2 = 7 links
  assert.ok(Math.abs(r.closeness[1] - 4 / 7) < 1e-12);
  // A node with no link counts for nothing
  const apart = brandes(net(4, [[0, 1], [1, 2]]));
  assert.equal(apart.connected, 3);
  assert.equal(apart.closeness[3], 0);
  assert.equal(apart.betweenness[1], 1);
});

test('eigenvectorCentrality puts the hub first, scaled to 1, and gives a node with no link 0', () => {
  const g = net(6, [[0, 1], [0, 2], [0, 3], [0, 4]]);
  const x = eigenvectorCentrality(g);
  assert.ok(Math.abs(x[0] - 1) < 1e-6);
  assert.ok(x[1] < 1 && x[1] > 0);
  assert.ok(Math.abs(x[1] - x[4]) < 1e-9);
  assert.equal(x[5], 0);
  // A bipartite chain still converges
  const c = eigenvectorCentrality(net(3, [[0, 1], [1, 2]]));
  assert.ok(Math.abs(c[1] - 1) < 1e-6 && Math.abs(c[0] - c[2]) < 1e-9);
  assert.deepEqual(Array.from(eigenvectorCentrality(net(2, []))), [0, 0]);
});

test('degreeSummary, meanDegree and density summarize the network', () => {
  const s = degreeSummary([0, 1, 2, 1]);
  assert.deepEqual(s, { count: 4, mean: 1, median: 1, max: 2, singletons: 1, distribution: [{ degree: 0, count: 1 }, { degree: 1, count: 2 }, { degree: 2, count: 1 }] });
  assert.equal(degreeSummary([1, 2]).median, 1.5);
  assert.deepEqual(degreeSummary([]), { count: 0, mean: null, median: null, max: null, singletons: 0, distribution: [] });
  assert.equal(meanDegree(4, 3), 1.5);
  assert.equal(meanDegree(0, 0), null);
  assert.equal(density(4, 3), 0.5);
  assert.equal(density(1, 0), null);
});

test('clusteringCoefficient and pathLengths', () => {
  // A triangle with a tail: 2's neighbours are 0, 1, 3, and only 0-1 is a link
  const g = net(4, [[0, 1], [1, 2], [2, 0], [2, 3]]);
  const c = clusteringCoefficient(g);
  assert.deepEqual(Array.from(c.local), [1, 1, 1 / 3, 0]);
  assert.ok(Math.abs(/** @type {number} */ (c.average) - (7 / 3) / 4) < 1e-12);
  const p = pathLengths(net(7, chain));
  // Pairs on the chain: 3 at 1, 2 at 2, 1 at 3; and 4-5 at 1
  assert.deepEqual(p, { diameter: 3, averagePathLength: (4 * 1 + 2 * 2 + 3) / 7, pairs: 7 });
  assert.deepEqual(pathLengths(net(2, [])), { diameter: null, averagePathLength: null, pairs: 0 });
});
