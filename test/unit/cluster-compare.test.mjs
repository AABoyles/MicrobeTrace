// Unit tests for src/cluster-compare.js: comparing two runs' clusters (#454).
// Run with: node --test test/unit
import test from 'node:test';
import assert from 'node:assert';
import { MTGraph } from '../../src/graph.js';
import {
  compareClusters, clustersOf, readEarlierSession, savedLinkSettings, compareRuns, exportRows, NOT_IN_A_CLUSTER
} from '../../src/cluster-compare.js';

// A side of the comparison from lists of members (clusters numbered in order)
const side = (lists, alone = []) => ({
  ids: lists.flat().concat(alone),
  clusters: lists.map((members, id) => ({ id, members }))
});
const statusOf = (result, cluster) => result.rows.find(r => r.cluster === cluster).status;

test('the same clusters are unchanged', () => {
  const r = compareClusters(side([['a', 'b'], ['c', 'd', 'e']]), side([['a', 'b'], ['c', 'd', 'e']]));
  assert.deepStrictEqual(r.rows.map(row => row.status), ['Unchanged', 'Unchanged']);
  assert.deepStrictEqual(r.added, []);
  assert.deepStrictEqual(r.removed, []);
});

test('a cluster that gains members has grown, one that loses them has shrunk', () => {
  const r = compareClusters(side([['a', 'b'], ['c', 'd', 'e']], ['x']), side([['a', 'b', 'x', 'new'], ['c', 'd']], ['e']));
  assert.strictEqual(statusOf(r, 0), 'Grown');
  assert.deepStrictEqual(r.rows.find(row => row.cluster === 0).joined, ['x', 'new']);
  assert.strictEqual(statusOf(r, 1), 'Shrunk');
  assert.deepStrictEqual(r.rows.find(row => row.cluster === 1).left, ['e']);
  assert.deepStrictEqual(r.added, ['new']);
});

test('two earlier clusters in one now have merged', () => {
  const r = compareClusters(side([['a', 'b'], ['c', 'd']]), side([['a', 'b', 'c', 'd']]));
  assert.strictEqual(r.rows.length, 1);
  assert.deepStrictEqual(r.rows[0], { status: 'Merged', cluster: 0, earlier: [0, 1], size: 4, earlierSize: 4, joined: [], left: [] });
  assert.strictEqual(r.nodeStatus.get('c'), 'Merged');
});

test('an earlier cluster in two now has split, and both parts say so', () => {
  const r = compareClusters(side([['a', 'b', 'c', 'd']]), side([['a', 'b'], ['c', 'd']]));
  assert.deepStrictEqual(r.rows.map(row => [row.status, row.cluster, row.earlier]), [['Split', 0, [0]], ['Split', 1, [0]]]);
  // (The other part's members haven't left: only those in no cluster now have)
  assert.deepStrictEqual(r.rows[0].left, []);
});

test('a cluster of new or unclustered nodes is new; one whose members are all apart now is dissolved', () => {
  const r = compareClusters(side([['a', 'b']], ['c']), side([['c', 'n1']], ['a', 'b']));
  assert.deepStrictEqual(r.rows.map(row => row.status), ['New', 'Dissolved']);
  const gone = r.rows[1];
  assert.strictEqual(gone.cluster, null);
  assert.deepStrictEqual(gone.left, ['a', 'b']);
  assert.strictEqual(r.counts.New, 1);
  assert.strictEqual(r.counts.Dissolved, 1);
  assert.strictEqual(r.nodeStatus.get('a'), NOT_IN_A_CLUSTER);
  assert.strictEqual(r.nodeStatus.get('n1'), 'New');
});

test('a cluster that gains some members and loses others has changed', () => {
  const r = compareClusters(side([['a', 'b', 'c']], ['d']), side([['a', 'b', 'd']], ['c']));
  assert.strictEqual(statusOf(r, 0), 'Changed');
});

test('renamed IDs are matched by ID alone: removed and added, not the same nodes', () => {
  const r = compareClusters(side([['a', 'b', 'c']]), side([['A', 'B', 'C']]));
  assert.deepStrictEqual(r.rows.map(row => row.status), ['New', 'Dissolved']);
  assert.deepStrictEqual(r.added, ['A', 'B', 'C']);
  assert.deepStrictEqual(r.removed, ['a', 'b', 'c']);
});

test('a merge and a split at once: the merged cluster is merged, and the rest of the split one is split', () => {
  const r = compareClusters(side([['a', 'b'], ['c', 'd', 'e', 'f']]), side([['a', 'b', 'c', 'd'], ['e', 'f']]));
  assert.strictEqual(statusOf(r, 0), 'Merged');
  assert.strictEqual(statusOf(r, 1), 'Split');
});

test('clustersOf finds components within the threshold, numbered as MT.tagClusters numbers them, without changing what is visible', () => {
  const g = new MTGraph();
  ['a', 'b', 'c', 'd', 'e'].forEach(id => g.node(id));
  g.addLink({ source: 'a', target: 'b', tn93: 0.01 });
  g.addLink({ source: 'd', target: 'e', tn93: 0.02 });
  g.addLink({ source: 'b', target: 'c', tn93: 0.05 });
  g.computeVisible('tn93', 1, false, () => true);
  const visible = g.visibleCount, version = g.visibleVersion;
  // (c, alone, takes the number 1, as in the network)
  assert.deepStrictEqual(clustersOf(g, ['a', 'b', 'c', 'd', 'e'], 'tn93', 0.015), [{ id: 0, members: ['a', 'b'] }]);
  assert.deepStrictEqual(clustersOf(g, ['a', 'b', 'c', 'd', 'e'], 'tn93', 0.02), [{ id: 0, members: ['a', 'b'] }, { id: 2, members: ['d', 'e'] }]);
  assert.strictEqual(g.visibleCount, visible);
  assert.strictEqual(g.visibleVersion, version);
});

// A saved session with computed distances in the compact form of #414
function savedSession({ ids, tri, threshold = 0.015, links = [] }) {
  const g = new MTGraph();
  ids.forEach(id => g.node(id));
  g.setDistances(ids, Float32Array.from(tri), 'tn93', 'Genetic Distance');
  return {
    formatVersion: 2,
    data: { nodes: ids.map(_id => ({ _id })), links, distances: g.saveDistances(), linkFields: ['tn93'] },
    style: { widgets: { 'link-sort-variable': 'tn93', 'link-threshold': threshold } }
  };
}

test('an earlier session with compact distances is read into a graph of its own, and compared at its own threshold or the current one', () => {
  // a-b 0.01, a-c 0.02, b-c 0.03
  const saved = savedSession({ ids: ['a', 'b', 'c'], tri: [0.01, 0.02, 0.03], threshold: 0.025 });
  const earlier = readEarlierSession(JSON.parse(JSON.stringify(saved)), { 'link-threshold': 0.015 });
  assert.deepStrictEqual(earlier.ids, ['a', 'b', 'c']);
  assert.deepStrictEqual(earlier.settings, { field: 'tn93', threshold: 0.025, prune: 'none' });

  const now = new MTGraph();
  ['a', 'b', 'c', 'd'].forEach(id => now.node(id));
  now.addLink({ source: 'a', target: 'b', tn93: 0.01 });
  now.addLink({ source: 'c', target: 'd', tn93: 0.01 });
  const current = { graph: now, ids: ['a', 'b', 'c', 'd'], settings: { field: 'tn93', threshold: 0.015, prune: 'none' } };

  // At its own 0.025, a, b and c were one cluster; now c is with d
  const own = compareRuns(earlier, current);
  assert.deepStrictEqual(own.rows.map(r => r.status), ['Split', 'Split']);
  assert.strictEqual(own.before.threshold, 0.025);
  // At the current 0.015, only a and b were
  const same = compareRuns(earlier, current, 'current');
  assert.deepStrictEqual(same.rows.map(r => r.status), ['New', 'Unchanged']);
  assert.deepStrictEqual(same.added, ['d']);
  assert.deepStrictEqual(exportRows(same)[0], ['Change', 'Cluster', 'Earlier clusters', 'Members', 'Members before', 'Joined', 'Left']);
});

test('an earlier session is refused with a reason when it is not one, or lacks the field', () => {
  assert.throws(() => readEarlierSession({ trace_results: {} }), /HIV-TRACE/);
  assert.throws(() => readEarlierSession({ data: { nodes: [], links: [] } }), /no nodes/);
  const earlier = readEarlierSession({ data: { nodes: [{ _id: 'a' }, { _id: 'b' }], links: [{ source: 'a', target: 'b', snps: 1 }] } });
  const current = { graph: new MTGraph(), ids: [], settings: { field: 'tn93', threshold: 0.015, prune: 'none' } };
  assert.throws(() => compareRuns(earlier, current, 'current'), /no "tn93" values/);
});

test('saved link settings are read as the app upgrades them, and hostile values fall back', () => {
  const data = { nodes: [], links: [], linkFields: ['distance'] };
  assert.deepStrictEqual(savedLinkSettings({ data, style: { widgets: { 'link-sort-variable': 'tn93', 'link-threshold': 'x', 'link-show-nn': true } } }, { 'link-threshold': 0.015 }),
    { field: 'distance', threshold: 0.015, prune: 'mst' });
  const widgets = JSON.parse('{"__proto__": {"link-threshold": 9}}');
  assert.deepStrictEqual(savedLinkSettings({ data: { nodes: [], links: [] }, style: { widgets } }, { 'link-sort-variable': 'tn93', 'link-threshold': 0.015 }),
    { field: 'tn93', threshold: 0.015, prune: 'none' });
});
