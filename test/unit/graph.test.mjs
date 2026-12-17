// Unit tests for src/graph.js. Run with: node --test test/unit
import test from 'node:test';
import assert from 'node:assert';
import { MTGraph } from '../../src/graph.js';

const { IMPLICIT, pairIndex, pairRows } = MTGraph;

function rng(seed) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

// The old representation: link objects plus temp.matrix, merged like MT.session.addLink.
function reference() {
  const matrix = {}, links = [];
  return {
    links,
    add(l) {
      matrix[l.source] = matrix[l.source] || {};
      matrix[l.target] = matrix[l.target] || {};
      if (l.source === l.target) return 0;
      const old = matrix[l.source][l.target];
      if (old) {
        const origin = [...new Set((l.origin || []).concat(old.origin))];
        Object.assign(old, l, { origin });
        return 0;
      }
      const link = Object.assign({ origin: [] }, l);
      matrix[l.source][l.target] = matrix[l.target][l.source] = link;
      links.push(link);
      return 1;
    },
    get: (a, b) => (matrix[a] || {})[b]
  };
}

const sortedLinks = links => links
  .map(l => ({ key: [l.source, l.target].sort().join('|'), l }))
  .sort((a, b) => a.key < b.key ? -1 : 1);

test('pairIndex and pairRows are inverses', () => {
  for (const n of [2, 3, 7, 100, 4097]) {
    let k = 0;
    for (let i = 0; i < Math.min(n, 60); i++) {
      for (let j = i + 1; j < n; j++, k++) {
        assert.strictEqual(pairIndex(i, j, n), k);
        assert.deepStrictEqual(pairRows(k, n), [i, j]);
      }
    }
    const last = n * (n - 1) / 2 - 1;
    assert.deepStrictEqual(pairRows(last, n), [n - 2, n - 1]);
  }
});

test('explicit links merge like MT.session.addLink', () => {
  const r = rng(1), g = new MTGraph(), ref = reference();
  const origins = ['a.csv', 'b.csv', 'Genetic Distance'];
  for (let x = 0; x < 3000; x++) {
    const s = 'n' + Math.floor(r() * 60), t = 'n' + Math.floor(r() * 60);
    const link = { source: s, target: t, origin: [origins[Math.floor(r() * 3)]] };
    if (r() < 0.8) link.distance = Math.round(r() * 1000) / 1000;
    if (r() < 0.3) link.label = 'L' + Math.floor(r() * 5);
    if (r() < 0.1) link.distance = null;
    assert.strictEqual(g.addLink(Object.assign({}, link)), ref.add(Object.assign({}, link)));
  }
  g.freeze();
  assert.strictEqual(g.edgeCount, ref.links.length);
  const got = [];
  g.forEachEdge(e => got.push(g.link(e)));
  const a = sortedLinks(got), b = sortedLinks(ref.links);
  a.forEach((x, i) => {
    const want = b[i].l;
    assert.strictEqual(x.l.source, want.source);
    assert.strictEqual(x.l.target, want.target);
    assert.deepStrictEqual(x.l.origin, want.origin);
    assert.strictEqual(x.l.distance, want.distance == null ? null : want.distance);
    assert.strictEqual(x.l.label, want.label == null ? null : want.label);
  });
  // Pair lookup through the CSR index, both directions
  for (let x = 0; x < 500; x++) {
    const s = Math.floor(r() * 60), t = Math.floor(r() * 60);
    const e = g.edgeBetween(g.index.get('n' + s), g.index.get('n' + t));
    const want = ref.get('n' + s, 'n' + t);
    if (s === t || !want) assert.strictEqual(e, -1);
    else assert.strictEqual(g.link(e).distance, want.distance == null ? null : want.distance);
  }
  // Adding after freeze thaws the index
  g.addLink({ source: 'n0', target: 'zz', distance: 1 });
  assert.ok(g.edgeBetween(g.index.get('n0'), g.index.get('zz')) >= 0);
});

test('a column falls back to a plain array for non-numeric values', () => {
  const g = new MTGraph();
  g.addLink({ source: 'a', target: 'b', w: 1 });
  g.addLink({ source: 'b', target: 'c', w: 'x' });
  g.addLink({ source: 'c', target: 'd' });
  assert.deepStrictEqual([0, 1, 2].map(e => g.getValue(e, 'w')), [1, 'x', null]);
});

// The origins are read from the interned lists, not from a link object per edge: with
// 10,000 sequences there are 50 million computed pairs, and making links for them
// crashed the tab (#642)
test('originCount counts the distinct origins of explicit edges and computed pairs', () => {
  const g = new MTGraph();
  assert.strictEqual(g.originCount(), 0);
  g.addLink({ source: 'a', target: 'b', origin: ['links.csv'] });
  g.addLink({ source: 'b', target: 'c', origin: ['links.csv'] });
  assert.strictEqual(g.originCount(), 1);
  g.setDistances(['a', 'b', 'c', 'd'], new Float32Array(6).fill(0.1), 'distance', 'Genetic Distance');
  assert.strictEqual(g.originCount(), 2, 'the computed pairs add their origin');
  g.addLink({ source: 'c', target: 'd', origin: ['other.csv', 'links.csv'] });
  assert.strictEqual(g.originCount(), 3);
  const only = new MTGraph();
  only.setDistances(['a', 'b', 'c'], new Float32Array(3).fill(0.1), 'distance', 'Genetic Distance');
  assert.strictEqual(only.originCount(), 1);
});

test('dense distances behave like one explicit link per pair', () => {
  const r = rng(2), ids = Array.from({ length: 40 }, (_, i) => 's' + i);
  const n = ids.length, tri = new Float32Array(n * (n - 1) / 2).map(() => Math.round(r() * 100) / 1000);
  tri[5] = NaN;
  const imported = [];
  for (let x = 0; x < 150; x++) {
    const s = 's' + Math.floor(r() * 50), t = 's' + Math.floor(r() * 50); // some outside the triangle
    imported.push({ source: s, target: t, origin: ['links.csv'], distance: 9, weight: x });
  }
  const before = imported.slice(0, 100), after = imported.slice(100);

  // Old way: imported links, then computeLinks' addLink per pair, then more imports
  const ref = reference();
  before.forEach(l => ref.add(Object.assign({}, l)));
  let k = 0;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++, k++) {
    ref.add({ source: ids[j], target: ids[i], distance: tri[k], origin: ['Genetic Distance'] });
  }
  after.forEach(l => ref.add(Object.assign({}, l)));

  const g = new MTGraph();
  before.forEach(l => g.addLink(Object.assign({}, l)));
  g.setDistances(ids, tri, 'distance', 'Genetic Distance');
  after.forEach(l => g.addLink(Object.assign({}, l)));
  g.freeze();

  assert.strictEqual(g.edgeCount, ref.links.length);
  const got = [];
  g.forEachEdge(e => got.push(g.link(e)));
  const a = sortedLinks(got), b = sortedLinks(ref.links);
  a.forEach((x, i) => {
    const want = b[i].l;
    assert.strictEqual(x.key, b[i].key);
    assert.deepStrictEqual([x.l.source, x.l.target], [want.source, want.target]);
    assert.deepStrictEqual(x.l.origin, want.origin);
    const d = want.distance;
    if (isNaN(d)) assert.strictEqual(x.l.distance, null);
    else assert.strictEqual(x.l.distance, d);
    assert.strictEqual(x.l.weight, want.weight == null ? null : want.weight);
  });

  // Every value seen once by forEachValue
  let count = 0, sum = 0, refSum = 0;
  g.forEachValue('distance', v => { count++; sum += v; });
  ref.links.forEach(l => { if (l.distance != null && !isNaN(l.distance)) refSum += l.distance; });
  assert.strictEqual(count, ref.links.filter(l => l.distance != null && !isNaN(l.distance)).length);
  assert.ok(Math.abs(sum - refSum) < 1e-9);
});

test('visibility and components match a direct computation', () => {
  const r = rng(3), ids = Array.from({ length: 30 }, (_, i) => 'q' + i);
  const n = ids.length, tri = new Float32Array(n * (n - 1) / 2).map(() => r());
  const g = new MTGraph();
  g.addLink({ source: 'q1', target: 'q2', distance: 0.01, origin: ['x'] });
  g.addLink({ source: 'q3', target: 'extra', distance: 0.02, origin: ['x'] });
  g.setDistances(ids, tri, 'distance', 'Genetic Distance');
  g.freeze();
  const all = [];
  g.forEachEdge(e => all.push(g.link(e)));
  const t = 0.05;
  const vis = g.computeVisible('distance', t, false, () => true);
  const want = all.filter(l => l.distance != null && l.distance <= t);
  assert.strictEqual(vis.length, want.length);

  // Components by BFS over the visible links
  const adj = new Map();
  want.forEach(l => {
    [[l.source, l.target], [l.target, l.source]].forEach(([a, b]) => {
      if (!adj.has(a)) adj.set(a, []);
      adj.get(a).push(b);
    });
  });
  const comp = g.components();
  g.ids.forEach((id, i) => {
    (adj.get(id) || []).forEach(nb => assert.strictEqual(comp[g.index.get(nb)], comp[i]));
  });
  const clusters = new Set(comp).size;
  const seen = new Set();
  let bfsCount = 0;
  g.ids.forEach(id => {
    if (seen.has(id)) return;
    bfsCount++;
    const queue = [id];
    seen.add(id);
    while (queue.length) (adj.get(queue.pop()) || []).forEach(nb => { if (!seen.has(nb)) { seen.add(nb); queue.push(nb); } });
  });
  assert.strictEqual(clusters, bfsCount);

  // The NN flag on an implicit edge, and the nnOnly filter
  const e = vis.find(e => e >= IMPLICIT);
  g.setFlag(e, MTGraph.NN, true);
  const nnVis = g.computeVisible('distance', t, true, () => true);
  assert.ok(nnVis.includes(e));
  assert.ok(g.link(e).nn);
});

test('several metrics over the same sequences are kept side by side', () => {
  const r = rng(4), ids = Array.from({ length: 25 }, (_, i) => 'm' + i);
  const n = ids.length, pairs = n * (n - 1) / 2;
  const tn93 = new Float32Array(pairs).map(() => Math.round(r() * 100) / 1000);
  const snps = new Float32Array(pairs).map(() => Math.floor(r() * 40));
  const g = new MTGraph();
  g.addLink({ source: 'm3', target: 'm1', origin: ['links.csv'], weight: 7 });
  g.setDistances(ids, tn93, 'distance', 'Genetic Distance');
  g.setDistances(ids, snps, 'snps', 'Genetic Distance');
  // A link added later, over a computed pair, carries both
  g.addLink({ source: 'm5', target: 'm9', origin: ['links.csv'] });
  g.freeze();

  assert.strictEqual(g.edgeCount, pairs);
  const at = (a, b) => g.edgeBetween(g.index.get(a), g.index.get(b));
  const k = (a, b) => pairIndex(Math.min(a, b), Math.max(a, b), n);
  [['m3', 'm1', 1, 3], ['m5', 'm9', 5, 9], ['m2', 'm20', 2, 20]].forEach(([a, b, i, j]) => {
    const l = g.link(at(a, b));
    assert.strictEqual(l.distance, tn93[k(i, j)]);
    assert.strictEqual(l.snps, snps[k(i, j)]);
  });
  assert.strictEqual(g.link(at('m3', 'm1')).weight, 7);

  // Each field is read, and filters, on its own
  let count = 0, sum = 0;
  g.forEachValue('snps', v => { count++; sum += v; });
  assert.strictEqual(count, pairs);
  assert.strictEqual(sum, snps.reduce((a, b) => a + b, 0));
  const within = Array.from(snps).filter(v => v <= 10).length;
  assert.strictEqual(g.computeVisible('snps', 10, false, () => true).length, within);
  assert.strictEqual(g.computeVisible('distance', 0.05, false, () => true).length, Array.from(tn93).filter(v => v <= Math.fround(0.05)).length);

  // Distances over other sequences replace them all
  const others = ['m1', 'm2', 'm3'];
  g.setDistances(others, new Float32Array([0.1, 0.2, 0.3]), 'distance', 'Genetic Distance');
  assert.strictEqual(g.denseValues('snps'), null);
  assert.strictEqual(g.link(at('m1', 'm2')).distance, Math.fround(0.1));
});

// #227: a distance exactly at the threshold is within it, in both storage modes
test('a distance exactly at the threshold is visible in dense and sparse storage', () => {
  // 0.016 rounds up in Float32 (0.01600000075...), so it is over 0.016 there
  assert.ok(Math.fround(0.016) > 0.016);
  [[3 / 200, 0.015], [0.016, 0.016], [0.1, 0.1]].forEach(([d, threshold]) => {
    const dense = new MTGraph();
    dense.setDistances(['a', 'b', 'c'], new Float32Array([d, d + 1, d + 1]), 'distance', 'Genetic Distance');
    dense.freeze();
    const sparse = new MTGraph();
    sparse.addLink({ source: 'a', target: 'b', distance: d, origin: ['Genetic Distance'] });
    sparse.freeze();
    assert.strictEqual(dense.computeVisible('distance', threshold, false, () => true).length, 1, 'dense ' + d);
    assert.strictEqual(sparse.computeVisible('distance', threshold, false, () => true).length, 1, 'sparse ' + d);
  });
});

test('unmeasured links pass any threshold; other links with no value do not (#220)', () => {
  const g = new MTGraph();
  g.addLink({ source: 'a', target: 'b', origin: ['contacts.csv'], unmeasured: true });
  g.addLink({ source: 'c', target: 'd', origin: ['links.csv'] });
  const ids = vis => Array.from(vis).map(e => g.link(e).source + g.link(e).target).sort();
  // No link has the field at all
  assert.deepStrictEqual(ids(g.computeVisible('distance', 0.01, false, () => true)), ['ab']);
  g.addLink({ source: 'e', target: 'f', origin: ['links.csv'], distance: 0.005 });
  g.addLink({ source: 'g', target: 'h', origin: ['links.csv'], distance: 0.5 });
  assert.deepStrictEqual(ids(g.computeVisible('distance', 0.01, false, () => true)), ['ab', 'ef']);
  // The flag survives the link object, so a saved session keeps it
  assert.strictEqual(g.link(g.computeVisible('distance', 0.01, false, () => true)[0]).unmeasured, true);
  // A distance from another file makes it an ordinary link again
  g.addLink({ source: 'a', target: 'b', origin: ['seqs.fasta'], distance: 0.5 });
  assert.deepStrictEqual(ids(g.computeVisible('distance', 0.01, false, () => true)), ['ef']);
});

test('visibleVersion changes only when the visible links do, version when the links\' data does', () => {
  const g = new MTGraph();
  g.addLink({ source: 'a', target: 'b', distance: 1, origin: ['x'] });
  g.addLink({ source: 'b', target: 'c', distance: 2, origin: ['x'] });
  g.addLink({ source: 'c', target: 'd', distance: 3, origin: ['x', 'y'] });
  g.freeze();
  const all = () => true;
  g.computeVisible('distance', 2, false, all);
  const shown = g.visibleVersion, data = g.version;
  // The same links again, by another threshold or a second pass: nothing new
  g.computeVisible('distance', 2.5, false, all);
  g.computeVisible('distance', 2, false, all);
  assert.strictEqual(g.visibleVersion, shown);
  assert.strictEqual(g.version, data);
  // Other links
  g.computeVisible('distance', 3, false, all);
  assert.ok(g.visibleVersion > shown);
  const grown = g.visibleVersion;
  g.computeVisible('distance', 1, false, all);
  assert.ok(g.visibleVersion > grown);
  assert.deepStrictEqual(Array.from(g.visible.subarray(0, g.visibleCount)).map(e => g.link(e).distance), [1]);
  // A different link in the place of one (as a cluster filter can leave)
  g.computeVisible('distance', 2, false, () => true);
  const before = g.visibleVersion;
  g.computeVisible('distance', 3, false, s => s !== 0);
  assert.ok(g.visibleVersion > before);
  // Their data
  const version = g.version;
  g.setValue(0, 'distance', 5);
  assert.ok(g.version > version);
  const flagged = g.version;
  g.setFlag(0, MTGraph.NN, true);
  assert.ok(g.version > flagged);
});

test('a link\'s origin can be the store\'s own list, or a copy', () => {
  const g = new MTGraph();
  g.addLink({ source: 'a', target: 'b', distance: 1, origin: ['x', 'y'] });
  g.freeze();
  assert.deepStrictEqual(g.link(0).origin, ['x', 'y']);
  assert.strictEqual(g.link(0, true).origin, g.origins(0));
  assert.notStrictEqual(g.link(0).origin, g.origins(0));
  assert.strictEqual(g.link(0).origin.length, 2);
});

// #623: a double just above the threshold that rounds to the threshold's Float32 is within it in
// both storage modes (the dense values are Float32, the sparse ones doubles)
test('a distance that rounds to the threshold in Float32 is visible in dense and sparse storage (#623)', () => {
  const threshold = 0.015, d = threshold + 1e-12;
  assert.ok(d > threshold && Math.fround(d) === Math.fround(threshold));
  const dense = new MTGraph();
  dense.setDistances(['a', 'b', 'c'], new Float32Array([d, d + 1, d + 1]), 'distance', 'Genetic Distance');
  dense.freeze();
  const sparse = new MTGraph();
  sparse.addLink({ source: 'a', target: 'b', distance: d, origin: ['Genetic Distance'] });
  sparse.freeze();
  assert.strictEqual(dense.computeVisible('distance', threshold, false, () => true).length, 1, 'dense');
  assert.strictEqual(sparse.computeVisible('distance', threshold, false, () => true).length, 1, 'sparse');
});

// #618: the batch setter gives what addLink gives for each link in order, and the index it builds
// is the one addLink's lookups read. The batch is compared with addLink on the same graphs.
const snapshot = g => {
  const edges = [];
  g.forEachEdge(e => { edges.push(g.link(e)); });
  for (const link of edges) {
    if (link.index < IMPLICIT) assert.ok(g.explicitEdge(g.node(link.source), g.node(link.target)) === link.index);
  }
  return { nodes: g.ids.slice(), edges, count: g.edgeCount };
};

// The reference: addLink for each link, as the sparse path did before (source and target as given)
const viaAddLink = (g, ids, source, target, field, distance, origin) => {
  let added = 0;
  for (let l = 0; l < source.length; l++) {
    added += g.addLink({ source: ids[source[l]], target: ids[target[l]], [field]: distance[l], origin: [origin] });
  }
  return added;
};

test('a batch of distances gives what addLink gives for each link, in order (#618)', () => {
  const ids = ['a', 'b', 'c', 'd', 'e'];
  // Links: an existing pair (b-a), two new pairs, a pair given twice (d-c, then c-d), a self
  // pair (c-c), a new pair from a node named late (e-c), and an existing pair reversed (a-e)
  const source = Uint32Array.from([1, 2, 3, 2, 4, 0]);
  const target = Uint32Array.from([0, 3, 2, 2, 2, 4]);
  const distance = Float64Array.from([0.1, 0.2, 0.5, 0.3, 0.4, 0.6]);
  const start = () => {
    const g = new MTGraph();
    g.addLink({ source: 'e', target: 'a', snps: 3, origin: ['file.csv'] });
    g.addLink({ source: 'b', target: 'a', snps: 1, origin: ['file.csv'] });
    return g;
  };
  const ref = start();
  const added = viaAddLink(ref, ids, source, target, 'tn93', distance, 'batch.csv');
  const g = start();
  const before = g.version;
  const batched = g.addLinkBatch(ids, source, target, 'tn93', distance, 'batch.csv');
  assert.strictEqual(batched, added);
  assert.strictEqual(batched, 2);
  assert.deepStrictEqual(snapshot(g), snapshot(ref));
  // The version changes once for the batch
  assert.strictEqual(g.version, before + 1);
  // The duplicate pair is one link with the later distance, and both origins
  const dup = snapshot(g).edges.find(l => l.source === 'd' && l.target === 'c');
  assert.strictEqual(dup.tn93, 0.5);
  assert.deepStrictEqual(dup.origin, ['batch.csv']);
});

test('a batch into an empty graph makes nodes in the order the links name them (#618)', () => {
  const ids = ['z', 'y', 'x'];
  const source = Uint32Array.from([2, 0]), target = Uint32Array.from([1, 2]);
  const distance = Float64Array.from([0.25, 0.75]);
  const ref = new MTGraph();
  viaAddLink(ref, ids, source, target, 'tn93', distance, 'a.fasta');
  const g = new MTGraph();
  assert.strictEqual(g.addLinkBatch(ids, source, target, 'tn93', distance, 'a.fasta'), 2);
  assert.deepStrictEqual(g.ids, ['x', 'y', 'z']);
  assert.deepStrictEqual(snapshot(g), snapshot(ref));
});

test('a batch over pairs with computed distances makes them explicit, as addLink does (#618)', () => {
  const ids = ['a', 'b', 'c'];
  const build = () => {
    const g = new MTGraph();
    g.setDistances(ids, new Float32Array([0.1, 0.2, 0.3]), 'snps', 'Genetic Distance');
    return g;
  };
  const source = Uint32Array.from([0, 2]), target = Uint32Array.from([1, 0]);
  const distance = Float64Array.from([0.5, 0.6]);
  const ref = build();
  viaAddLink(ref, ids, source, target, 'tn93', distance, 'links.csv');
  const g = build();
  g.addLinkBatch(ids, source, target, 'tn93', distance, 'links.csv');
  assert.deepStrictEqual(snapshot(g), snapshot(ref));
  // Both pairs are explicit now, so the computed edges no longer count separately
  assert.strictEqual(g.edgeCount, 3);
});

test('a batch into a field holding other values than numbers keeps them as addLink does (#618)', () => {
  const ids = ['a', 'b', 'c'];
  const start = () => {
    const g = new MTGraph();
    g.addLink({ source: 'a', target: 'c', tn93: 'far', origin: ['x'] });
    return g;
  };
  const source = Uint32Array.from([0, 1]), target = Uint32Array.from([1, 2]);
  const distance = Float64Array.from([0.1, 0.2]);
  const ref = start();
  viaAddLink(ref, ids, source, target, 'tn93', distance, 'y');
  const g = start();
  assert.strictEqual(g.addLinkBatch(ids, source, target, 'tn93', distance, 'y'), 2);
  assert.deepStrictEqual(snapshot(g), snapshot(ref));
});

test('an empty batch changes nothing, and mismatched arrays are refused (#618)', () => {
  const g = new MTGraph();
  g.addLink({ source: 'a', target: 'b', tn93: 0.1, origin: ['x'] });
  const version = g.version;
  assert.strictEqual(g.addLinkBatch(['a', 'b'], new Uint32Array(0), new Uint32Array(0), 'tn93', new Float64Array(0), 'x'), 0);
  assert.strictEqual(g.version, version);
  assert.throws(() => g.addLinkBatch(['a', 'b'], new Uint32Array([0]), new Uint32Array([1, 0]), 'tn93', new Float64Array([0.1]), 'x'));
});
