// Unit tests for the threshold sweep (#452): workers/threshold-sweep.js (the union-find
// sweep) and src/threshold-sweep.js (what it is given from the graph). Each sweep is checked
// against the network's own path (MTGraph.computeVisible, then components) and a plain
// count over the edges, on small random graphs with computed distances, links from files,
// NaN, Infinity, links without distances and pruning flags.
// Run with: npm test
import test from 'node:test';
import assert from 'node:assert';
import { MTGraph } from '../../src/graph.js';
import { sweep, thresholdList, handle } from '../../workers/threshold-sweep.js';
import { sweepInput, sweepRows, defaultRange } from '../../src/threshold-sweep.js';
import { thresholdCut, withinCut } from '../../src/threshold.js';

function rng(seed) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

// A random graph: n sequences with computed distances (some NaN and Infinity), and links
// from a file between them and to other nodes, some with no distance (flagged unmeasured
// or not), some over computed pairs (which shadow them)
function randomGraph(seed, { n = 12, extra = 4, links = 10, dense = true } = {}) {
  const random = rng(seed);
  const g = new MTGraph();
  const ids = Array.from({ length: n }, (_, i) => 'S' + i);
  const others = Array.from({ length: extra }, (_, i) => 'X' + i);
  const value = () => {
    const r = random();
    if (r < 0.08) return NaN;
    if (r < 0.12) return Infinity;
    return Math.round(random() * 40) / 1000;
  };
  if (dense) {
    const tri = new Float32Array(n * (n - 1) / 2);
    for (let k = 0; k < tri.length; k++) tri[k] = value();
    g.setDistances(ids, tri, 'tn93', 'seqs.fasta');
  }
  const pool = ids.concat(others);
  for (let x = 0; x < links; x++) {
    const a = pool[Math.floor(random() * pool.length)], b = pool[Math.floor(random() * pool.length)];
    const r = random();
    const link = { source: a, target: b, origin: ['links.csv'] };
    if (r < 0.15) link.unmeasured = true;
    else if (r > 0.25) link.tn93 = value();
    g.addLink(link);
  }
  // Prune flags on some links of each kind
  g.forEachEdge(e => { if (random() < 0.4) g.setFlag(e, MTGraph.NN, true); });
  g.freeze();
  return { g, nodeIds: pool.filter(() => random() < 0.9) };
}

// The counts the network itself gives at threshold t
function networkCounts(g, nodeIds, t, nnOnly) {
  const shown = g.computeVisible('tn93', t, nnOnly, () => true).length;
  const component = g.components();
  const sizes = new Map();
  // (A node no link touches isn't in the graph: a singleton)
  nodeIds.forEach(id => {
    const c = g.index.has(id) ? component[g.index.get(id)] : 'missing ' + id;
    sizes.set(c, (sizes.get(c) || 0) + 1);
  });
  const all = [...sizes.values()];
  return {
    threshold: t,
    links: shown,
    clusters: all.filter(s => s > 1).length,
    largest_cluster: all.length ? Math.max(...all) : 0,
    singletons: all.filter(s => s === 1).length
  };
}

// The same, counted with no graph method: every edge tested, components by search
function bruteCounts(g, nodeIds, t, nnOnly) {
  // Every storage mode judges a distance in Float32 (src/threshold.js, #623)
  const cut = thresholdCut(t);
  const adjacent = new Map();
  let links = 0;
  g.forEachEdge((e, s, d) => {
    if (nnOnly && !(g.getFlags(e) & MTGraph.NN)) return;
    const v = g.getValue(e, 'tn93');
    const within = v == null ? !!(g.getFlags(e) & MTGraph.UNMEASURED) : withinCut(v, cut);
    if (!within) return;
    links++;
    [[s, d], [d, s]].forEach(([a, b]) => {
      if (!adjacent.has(a)) adjacent.set(a, []);
      adjacent.get(a).push(b);
    });
  });
  const present = new Set(nodeIds.map(id => g.index.has(id) ? g.index.get(id) : 'missing ' + id));
  const seen = new Set(), sizes = [];
  present.forEach(start => {
    if (seen.has(start)) return;
    let size = 0;
    const stack = [start];
    seen.add(start);
    while (stack.length) {
      const x = stack.pop();
      if (present.has(x)) size++;
      (adjacent.get(x) || []).forEach(y => { if (!seen.has(y)) { seen.add(y); stack.push(y); } });
    }
    sizes.push(size);
  });
  return {
    threshold: t,
    links,
    clusters: sizes.filter(s => s > 1).length,
    largest_cluster: sizes.length ? Math.max(...sizes) : 0,
    singletons: sizes.filter(s => s === 1).length
  };
}

const run = (g, nodeIds, nnOnly, thresholds) => {
  const { message, missing } = sweepInput(g, nodeIds, 'tn93', nnOnly, thresholds);
  return sweepRows(sweep(message), missing);
};

test('the sweep matches the network and a brute-force count on random graphs', () => {
  const thresholds = thresholdList(0, 0.04, 0.0025);
  for (let seed = 1; seed <= 40; seed++) {
    for (const dense of [true, false]) {
      const { g, nodeIds } = randomGraph(seed, { n: 5 + (seed % 9), links: seed % 15, dense });
      for (const nnOnly of [false, true]) {
        const rows = run(g, nodeIds, nnOnly, thresholds);
        const what = `seed ${seed}, ${dense ? 'dense' : 'sparse'}, ${nnOnly ? 'pruned' : 'unpruned'}`;
        assert.deepStrictEqual(rows, Array.from(thresholds, t => bruteCounts(g, nodeIds, t, nnOnly)), what + ' (brute force)');
        assert.deepStrictEqual(rows, Array.from(thresholds, t => networkCounts(g, nodeIds, t, nnOnly)), what + ' (network)');
      }
    }
  }
});

test('a distance on a threshold counts, in Float32 as the network compares it (#227)', () => {
  const g = new MTGraph();
  // 0.015 as Float32 is a little above 0.015
  g.setDistances(['a', 'b', 'c'], Float32Array.from([0.015, 0.03, NaN]), 'tn93', 'f');
  g.freeze();
  const rows = run(g, ['a', 'b', 'c'], false, thresholdList(0, 0.03, 0.015));
  assert.deepStrictEqual(rows.map(r => [r.threshold, r.links, r.clusters, r.largest_cluster, r.singletons]),
    [[0, 0, 0, 1, 3], [0.015, 1, 1, 2, 1], [0.03, 2, 1, 3, 0]]);
});

test('links with no distance count at every threshold only when unmeasured (#426)', () => {
  const g = new MTGraph();
  g.addLink({ source: 'a', target: 'b', unmeasured: true });
  g.addLink({ source: 'c', target: 'd', tn93: null });
  g.addLink({ source: 'e', target: 'f', tn93: Infinity });
  g.freeze();
  const { message } = sweepInput(g, ['a', 'b', 'c', 'd', 'e', 'f'], 'tn93', false, thresholdList(0, 1, 0.5));
  const out = sweep(message);
  assert.deepStrictEqual(Array.from(out.links), [1, 1, 1]);
  assert.deepStrictEqual(Array.from(out.clusters), [1, 1, 1]);
  assert.deepStrictEqual(Array.from(out.singletons), [4, 4, 4]);
  assert.strictEqual(out.unmeasured, 1);
});

test('nodes of the session the graph lacks are singletons', () => {
  const g = new MTGraph();
  g.addLink({ source: 'a', target: 'b', tn93: 0.01 });
  g.freeze();
  const rows = run(g, ['a', 'b', 'z'], false, thresholdList(0, 0.01, 0.01));
  assert.deepStrictEqual(rows.map(r => r.singletons), [3, 1]);
});

test('thresholdList rounds each step, includes the end, and refuses bad ranges', () => {
  const list = thresholdList(0, 0.03, 0.0005);
  assert.strictEqual(list.length, 61);
  assert.strictEqual(list[30], 0.015);
  assert.strictEqual(list[60], 0.03);
  assert.deepStrictEqual(Array.from(thresholdList(1, 2, 0.4)), [1, 1.4, 1.8]);
  assert.strictEqual(thresholdList(0, 1, 0), null);
  assert.strictEqual(thresholdList(1, 0, 0.1), null);
  assert.strictEqual(thresholdList(0, 1, NaN), null);
  assert.strictEqual(thresholdList(0, 1, 0.0001, 1000), null);
});

test('the default range is 0 to twice the metric\'s threshold, in round steps', () => {
  assert.deepStrictEqual(defaultRange({ threshold: 0.015 }, 0.02, 0.5), { from: 0, to: 0.03, step: 0.0005 });
  assert.deepStrictEqual(defaultRange({ threshold: 16, count: true }, 3, 100), { from: 0, to: 32, step: 1 });
  assert.deepStrictEqual(defaultRange(null, 0.1, 5), { from: 0, to: 0.2, step: 0.005 });
  assert.deepStrictEqual(defaultRange(null, 0, 3), { from: 0, to: 3, step: 0.05 });
});

test('handle posts the counts as transferred typed arrays', () => {
  const g = new MTGraph();
  g.addLink({ source: 'a', target: 'b', tn93: 0.01 });
  g.freeze();
  const { message } = sweepInput(g, ['a', 'b'], 'tn93', false, thresholdList(0, 0.02, 0.01));
  let reply, transfer;
  handle(message, (r, t) => { reply = r; transfer = t; });
  assert.deepStrictEqual(Array.from(reply.links), [0, 1, 1]);
  assert.strictEqual(transfer.length, 5);
});
