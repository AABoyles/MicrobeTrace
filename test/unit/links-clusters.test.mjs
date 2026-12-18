// Unit tests for the plain-logic functions of src/links-clusters.js: the consensus and
// ambiguity counts, the distance metrics and thresholds, computing links, the distance
// matrix, the tree's warnings, node times, what is visible, and the statistics. The
// workers run in this thread through the harness (test/golden/harness.js). The functions
// that draw the page or the network (finishUp, syncLayout's GPU read, the views) are not
// tested here.
// Run with: npm test
import test from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
import { loadApp } from '../golden/harness.js';
import { MTGraph } from '../../src/graph.js';

// patristic and the tree bundle's global (MT.computeTree reads patristic bare)
const require = createRequire(import.meta.url);
globalThis.patristic = require('../../vendor/patristic.mjs');

const ids = pairs => pairs.map(([a, b]) => [a, b].sort().join('-')).sort();

// The visible links of the app's graph, as sorted id pairs
function visiblePairs({ session }) {
  const g = session.data.graph;
  const out = [];
  for (let x = 0; x < g.visibleCount; x++) {
    const e = g.visible[x];
    out.push([g.ids[g.source(e)], g.ids[g.target(e)]]);
  }
  return ids(out);
}

// An app with nodes (ids, in order) and explicit links [source, target, value, extra]
// on the link field `metric`
function network(links = [], { metric = 'tn93', threshold = 0.05, widgets = {}, nodes = ['a', 'b', 'c', 'd'] } = {}) {
  const app = loadApp(Object.assign({ 'link-sort-variable': metric, 'link-threshold': threshold }, widgets));
  const { session } = app;
  session.data.nodes = nodes.map((id, index) => ({ _id: id, index }));
  session.data.linkFields = [metric];
  links.forEach(([source, target, value, extra = {}]) => {
    session.data.graph.addLink(Object.assign({ source, target, [metric]: value, origin: ['Genetic Distance'] }, extra));
  });
  return app;
}

test('computeConsensus votes each column, using the sequences of the nodes by default', async () => {
  const { MT, session } = loadApp();
  assert.strictEqual(await MT.computeConsensus([{ seq: 'ACG-' }, { seq: 'ACGT' }, { seq: 'ACGT' }]), 'ACGT');
  session.data.nodes = [{ seq: 'ACGT' }, { seq: 'ACGT' }, { _id: 'no sequence' }];
  assert.strictEqual(await MT.computeConsensus(), 'ACGT', 'a node with no sequence does not vote');
});

test('computeConsensus breaks a tie by base order, not by the order the sequences came in', async () => {
  const { MT } = loadApp();
  assert.strictEqual(await MT.computeConsensus([{ seq: 'AC' }, { seq: 'CA' }]), 'AA');
  assert.strictEqual(await MT.computeConsensus([{ seq: 'CA' }, { seq: 'AC' }]), 'AA');
});

test('computeConsensusDistances counts each sequence\'s differences from the consensus', async () => {
  const { MT, session } = loadApp();
  session.data.consensus = 'ACGT';
  session.data.nodes = [
    { _id: 'same', index: 0, seq: 'ACGT' },
    { _id: 'one', index: 1, seq: 'ACGA' },
    { _id: 'lower', index: 2, seq: 'acgt' },
    { _id: 'short', index: 3, seq: 'ACG' },
    { _id: 'none', index: 4 }
  ];
  await MT.computeConsensusDistances();
  assert.deepStrictEqual(session.data.nodes.map(d => d._diff), [0, 1, 0, 1, 4], 'a node with no sequence is all extra sites');
  assert.ok(session.data.nodeFields.includes('_diff'));
});

test('computeAmbiguityCounts gives each sequence its share of non-ACGT characters', async () => {
  const { MT, session } = loadApp();
  session.data.nodes = [
    { _id: 'n', index: 0, seq: 'ACGTN' },
    { _id: 'clean', index: 1, seq: 'ACGT' },
    { _id: 'gaps', index: 2, seq: 'AC--' },
    { _id: 'none', index: 3 }
  ];
  await MT.computeAmbiguityCounts();
  const [n, clean, gaps, none] = session.data.nodes;
  assert.strictEqual(n._ambiguity, Math.fround(1 / 5));
  assert.strictEqual(clean._ambiguity, 0);
  assert.strictEqual(gaps._ambiguity, Math.fround(1 / 2), 'a gap counts as ambiguous');
  assert.strictEqual(none._ambiguity, undefined, 'a node with no sequence is left alone');
  assert.ok(session.data.nodeFields.includes('_ambiguity'));
});

test('consensusReference uses the medoid of a few sequences, without gaps and in capitals', async () => {
  const { MT } = loadApp();
  const seqs = ['ACGTACGTAC', 'ACGTACGTAC', 'TTTTGGGGCC'];
  assert.strictEqual(await MT.consensusReference(seqs.map(seq => ({ seq }))), 'ACGTACGTAC');
  assert.strictEqual(await MT.consensusReference([{ seq: 'ac-gtacgt-ac' }, { seq: 'ACGTACGTAC' }, { seq: 'TTTTGGGGCC' }]), 'ACGTACGTAC');
});

test('consensusReference gives an empty reference when no sequence has a base', async () => {
  const { MT } = loadApp();
  assert.strictEqual(await MT.consensusReference([{ seq: '' }, { seq: '---' }]), '');
});

test('consensusReference aligns many sequences to the medoid and votes in its coordinates', async () => {
  const { MT } = loadApp();
  const nodes = Array.from({ length: MT.minConsensusSequences }, () => ({ seq: 'ACGTACGTAC' }));
  nodes.push({ seq: 'ACGTTACGTAC' }); // one insertion: the vote still follows the medoid
  const reference = await MT.consensusReference(nodes, {});
  assert.strictEqual(reference, 'ACGTACGTAC');
});

test('thresholdStep: counts step by one, proportions by 0.001 below 1 and 0.1 above', () => {
  const { MT } = loadApp();
  assert.strictEqual(MT.thresholdStep(MT.distanceMetrics.snps), 1);
  assert.strictEqual(MT.thresholdStep(MT.distanceMetrics.tn93), 0.001);
  assert.strictEqual(MT.thresholdStep(MT.distanceMetrics.ts_tv_ratio), 0.1);
  assert.strictEqual(MT.thresholdStep({ threshold: 1 }), 0.1, 'exactly 1 is not below 1');
});

test('rowSplits cuts the upper triangle into runs of rows with near-equal pairs', () => {
  const { MT } = loadApp();
  assert.deepStrictEqual(MT.rowSplits(4, 2), [0, 1, 4], 'row 0 has 3 pairs, rows 1 to 3 have 3');
  assert.deepStrictEqual(MT.rowSplits(5, 3), [0, 1, 2, 5]);
  assert.deepStrictEqual(MT.rowSplits(6, 1), [0, 6], 'one part is every row');
  assert.deepStrictEqual(MT.rowSplits(1, 2), [0, 0, 1], 'one node has no pairs');
  assert.deepStrictEqual(MT.rowSplits(0, 2), [0, 0, 0]);
  // Every part's pairs add up, in order, whatever the size
  for (let n = 2; n <= 40; n++) {
    for (let parts = 1; parts <= 6; parts++) {
      const splits = MT.rowSplits(n, parts);
      assert.strictEqual(splits.length, parts + 1);
      assert.strictEqual(splits[0], 0);
      assert.strictEqual(splits[parts], n);
      let pairs = 0;
      for (let p = 0; p < parts; p++) {
        assert.ok(splits[p] <= splits[p + 1]);
        for (let row = splits[p]; row < splits[p + 1]; row++) pairs += n - 1 - row;
      }
      assert.strictEqual(pairs, n * (n - 1) / 2, `${n} nodes in ${parts} parts`);
    }
  }
});

test('computedMetrics is the distance metric first, then the others chosen, each once and only real metrics', () => {
  const { MT } = loadApp();
  assert.deepStrictEqual(MT.computedMetrics({ 'default-distance-metric': 'tn93', 'distance-metrics-also': [] }), ['tn93']);
  assert.deepStrictEqual(
    MT.computedMetrics({ 'default-distance-metric': 'tn93', 'distance-metrics-also': ['snps', 'tn93', 'not_a_metric', 'snps', 'k2p'] }),
    ['tn93', 'snps', 'k2p']
  );
});

test('fieldMetric names the computed metric a link field holds, and no other field', () => {
  const { MT } = loadApp();
  assert.strictEqual(MT.fieldMetric('tn93'), 'tn93');
  assert.strictEqual(MT.fieldMetric('Weight'), null);
  assert.strictEqual(MT.fieldMetric('distance'), null, 'sessions from before this name a field distance');
});

test('fieldMetric does not take a link field named like an object property', () => {
  // MT.distanceMetrics is a plain object, so its inherited properties are truthy: a field named
  // "constructor" would be read as a metric unless the lookup checks for an own property (#386)
  const { MT } = loadApp();
  for (const name of ['constructor', '__proto__', 'toString', 'hasOwnProperty'])
    assert.strictEqual(MT.fieldMetric(name), null, name);
});

test('computedMetrics does not take a name inherited from Object.prototype as a metric (#386)', () => {
  const { MT } = loadApp();
  for (const name of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
    assert.deepStrictEqual(MT.computedMetrics({ 'default-distance-metric': 'tn93', 'distance-metrics-also': [name] }), ['tn93'], name);
    assert.deepStrictEqual(MT.computedMetrics({ 'default-distance-metric': 'tn93', 'distance-metrics-also': ['snps', name] }), ['tn93', 'snps'], name);
    // The distance metric itself comes from the session: a name that isn't a metric falls back to the default
    assert.deepStrictEqual(MT.computedMetrics({ 'default-distance-metric': name, 'distance-metrics-also': ['snps'] }), ['tn93', 'snps'], name);
  }
});

test('allele metrics are computed from profiles, not sequences, and are counts in loci (#305)', () => {
  const { MT } = loadApp();
  assert.strictEqual(MT.metricSource('alleles'), 'profiles');
  assert.strictEqual(MT.metricSource('tn93'), 'sequences');
  assert.strictEqual(MT.metricSource('constructor'), 'sequences');
  assert.strictEqual(MT.thresholdStep(MT.distanceMetrics.alleles), 1);
  // The sequences' metrics leave the allele ones out, and the profiles' the sequence ones
  assert.deepStrictEqual(MT.computedMetrics({ 'default-distance-metric': 'alleles', 'distance-metrics-also': ['snps', 'allele_fraction'] }), ['tn93', 'snps']);
  assert.deepStrictEqual(MT.metricsFrom('profiles', { 'default-distance-metric': 'tn93', 'distance-metrics-also': ['snps', 'allele_fraction'] }), ['alleles', 'allele_fraction']);
  assert.deepStrictEqual(MT.metricsFrom('profiles', { 'default-distance-metric': 'allele_fraction', 'distance-metrics-also': [] }), ['allele_fraction']);
  assert.deepStrictEqual(MT.metricsFrom('nothing', {}), []);
});

test('computeProfileLinks keeps every pair\'s allele distance, or only those within the threshold (#305)', async () => {
  const { encodeProfiles } = await import('../../src/alleles.js');
  const rows = [
    { id: 'a', calls: ['1', '1', '1', '1'] },
    { id: 'b', calls: ['1', '2', '1', 'LNF'] },
    { id: 'c', calls: ['2', '2', '2', '2'] },
    { id: 'd', calls: ['0', '0', '0', '-'] }
  ];
  for (const storage of ['all', 'threshold']) {
    const { MT, session } = loadApp({ 'default-distance-metric': 'alleles', 'link-sort-variable': 'alleles', 'link-threshold': 1, 'link-storage': storage });
    session.data.nodes = rows.map((r, index) => ({ _id: r.id, index }));
    const added = await MT.computeProfileLinks(rows.map(r => r.id), encodeProfiles(rows, 4));
    const g = session.data.graph;
    const values = new Map();
    g.forEachValue('alleles', (v, e, s, t) => { values.set([g.ids[s], g.ids[t]].sort().join('-'), v); });
    assert.ok(session.data.linkFields.includes('alleles'), storage);
    if (storage === 'all') {
      assert.strictEqual(added, 6);
      assert.strictEqual(values.get('a-b'), 1);
      assert.strictEqual(values.get('a-c'), 4);
      assert.strictEqual(values.get('b-c'), 2);
      assert.ok(Number.isNaN(g.denseValues('alleles')[2]), 'a and d have no locus to compare');
      assert.strictEqual(MT.settings.get('link-stored-thresholds').alleles, undefined);
    } else {
      assert.deepStrictEqual([...values.keys()], ['a-b']);
      assert.strictEqual(MT.settings.get('link-stored-thresholds').alleles, 1);
    }
  }
});

test('storedThresholdBelow reads only the field\'s own stored threshold (#386)', () => {
  const { MT } = loadApp({ 'link-stored-thresholds': { tn93: 0.01 } });
  assert.strictEqual(MT.storedThresholdBelow('tn93', 0.02), 0.01);
  assert.strictEqual(MT.storedThresholdBelow('constructor', 0.02), null);
  assert.strictEqual(MT.storedThresholdBelow('__proto__', 0.02), null);
});

test('storedThresholdBelow reports the threshold stored links were limited to, when a higher one would show too few', () => {
  const { MT, session } = loadApp();
  session.style.widgets['link-stored-thresholds'] = { snps: 2 };
  assert.strictEqual(MT.storedThresholdBelow('snps', 3), 2);
  assert.strictEqual(MT.storedThresholdBelow('snps', '3.5'), 2, 'a threshold that is text is read as a number');
  assert.strictEqual(MT.storedThresholdBelow('snps', 2), null, 'the same threshold shows all the links');
  assert.strictEqual(MT.storedThresholdBelow('snps', 1), null);
  assert.strictEqual(MT.storedThresholdBelow('tn93', 0.5), null, 'a field stored without a limit');
});

test('computeLinks stores every pair\'s distance in the graph\'s distance triangle, with NaN where there is none', async () => {
  // Hamming is a fraction of compared sites: the all-gap sequence has none to compare
  const { MT, session } = loadApp({ 'default-distance-metric': 'hamming', 'link-storage': 'all', 'ambiguity-resolution-strategy': 'SKIP' });
  const f32 = Math.fround;
  const seqs = ['ACGTACGTAC', 'ACGTACGTAA', 'AAAAAAAAAA', '----------'];
  session.data.nodes = seqs.map((seq, index) => ({ _id: 'n' + index, seq, index }));
  const added = await MT.computeLinks(session.data.nodes.slice());
  assert.strictEqual(added, 6, 'every pair of the four');
  assert.deepStrictEqual(session.data.linkFields, ['hamming']);
  const ids4 = session.data.nodes.map(d => d._id);
  const { tri } = MT.getCondensedDM('hamming', ids4);
  // Pairs in order: (0,1) (0,2) (0,3) (1,2) (1,3) (2,3); the triangle is Float32
  assert.deepStrictEqual(Array.from(tri), [f32(0.1), f32(0.7), NaN, f32(0.6), NaN, NaN]);
});

test('computeLinks keeps only links within each metric\'s threshold when storage is thresholded, and records the threshold', async () => {
  const { MT, session } = loadApp({
    'default-distance-metric': 'snps', 'link-storage': 'threshold', 'link-threshold': 2, 'ambiguity-resolution-strategy': 'SKIP'
  });
  const seqs = ['ACGTACGTAC', 'ACGTACGTAA', 'AAAAAAAAAA', 'CCCCCCCCCC', '----------'];
  session.data.nodes = seqs.map((seq, index) => ({ _id: 'n' + index, seq, index }));
  const added = await MT.computeLinks(session.data.nodes.slice());
  // The SNP counts: (0,1) = 1, (0,4) = 0, (1,4) = 0, (2,4) = 0, (3,4) = 0; every other pair is over 2
  const g = session.data.graph;
  const kept = [];
  g.forEachEdge((e, s, t) => kept.push([g.ids[s], g.ids[t], g.getValue(e, 'snps')]));
  assert.strictEqual(added, 5);
  assert.deepStrictEqual(ids(kept.map(([a, b]) => [a, b])), ids([['n0', 'n1'], ['n0', 'n4'], ['n1', 'n4'], ['n2', 'n4'], ['n3', 'n4']]));
  assert.ok(kept.every(([, , v]) => v <= 2), 'only links within the threshold are kept');
  assert.deepStrictEqual(session.style.widgets['link-stored-thresholds'], { snps: 2 });
  assert.strictEqual(MT.storedThresholdBelow('snps', 3), 2);
});

test('getCondensedDM reads the distances over the labels it is given, in pair order', () => {
  const { MT, session } = loadApp();
  session.data.nodes = ['a', 'b', 'c', 'd'].map((id, index) => ({ _id: id, index }));
  // Pairs of a, b, c, d: ab, ac, ad, bc, bd, cd
  session.data.graph.setDistances(['a', 'b', 'c', 'd'], Float32Array.from([0.5, NaN, Infinity, 0.25, 0.125, 0.0625]), 'tn93', 'Genetic Distance');
  const { labels, tri } = MT.getCondensedDM('tn93', ['d', 'c', 'b', 'a']);
  assert.deepStrictEqual(labels, ['d', 'c', 'b', 'a']);
  // Labels d, c, b, a: pairs dc, db, da, cb, ca, ba, which are cd, bd, ad, bc, ac, ab
  assert.deepStrictEqual(Array.from(tri), [0.0625, 0.125, Infinity, 0.25, NaN, 0.5]);
});

test('getCondensedDM reads links that were stored as text, skips missing values, and keeps Infinity', () => {
  const { MT } = network([
    ['a', 'b', '0.5'],
    ['b', 'c', Infinity],
    ['a', 'c', undefined]
  ], { nodes: ['a', 'b', 'c'] });
  const { tri } = MT.getCondensedDM('tn93', ['a', 'b', 'c']);
  assert.strictEqual(tri[0], 0.5, 'XLSX link files give strings');
  assert.ok(Number.isNaN(tri[1]), 'a pair with no value');
  assert.strictEqual(tri[2], Infinity, 'a saturated distance is kept');
});

test('getDMLabels are the node IDs in session order', () => {
  const { MT, session } = loadApp();
  session.data.nodes = [{ _id: 'z' }, { _id: 3 }];
  assert.deepStrictEqual(MT.getDMLabels(), ['z', 3]);
});

test('dmTooLargeMessage says why a matrix is not built, and is null within the limit', () => {
  const { MT, session } = loadApp();
  session.data.nodes = [{ _id: 'a' }, { _id: 'b' }, { _id: 'c' }];
  assert.strictEqual(MT.dmTooLargeMessage(3), null);
  assert.match(MT.dmTooLargeMessage(2), /The distance matrix of 3 nodes .* is too large to build; the limit is 2 nodes\./);
  session.data.nodes = Array.from({ length: 5001 }, (_, i) => ({ _id: i }));
  assert.match(MT.dmTooLargeMessage(), /5,001 nodes \(25 million cells\)/);
  assert.match(MT.dmTooLargeMessage(), /the limit is 5,000 nodes/);
});

test('getDM is the full distance matrix: 0 on the diagonal, NaN where there is no distance, Infinity kept', async () => {
  const { MT, session } = loadApp();
  session.data.nodes = ['a', 'b', 'c'].map((id, index) => ({ _id: id, index }));
  session.data.graph.setDistances(['a', 'b', 'c'], Float32Array.from([0.25, Infinity, NaN]), 'tn93', 'Genetic Distance');
  const dm = await MT.getDM();
  assert.deepStrictEqual(Array.from(dm), [
    0, 0.25, Infinity,
    0.25, 0, NaN,
    Infinity, NaN, 0
  ]);
});

test('getDM keeps its matrix while the graph is unchanged, and computes again when it changes', async () => {
  const { MT, session } = loadApp();
  session.data.nodes = ['a', 'b'].map((id, index) => ({ _id: id, index }));
  session.data.graph.setDistances(['a', 'b'], Float32Array.from([0.5]), 'tn93', 'Genetic Distance');
  const first = await MT.getDM();
  assert.strictEqual(await MT.getDM(), first);
  session.data.graph.version++;
  const second = await MT.getDM();
  assert.notStrictEqual(second, first);
  assert.deepStrictEqual(Array.from(second), Array.from(first));
});

test('getDM rejects, saying why, for more nodes than it will build a matrix for', async () => {
  const { MT, session } = loadApp();
  session.data.nodes = [{ _id: 'a' }, { _id: 'b' }, { _id: 'c' }];
  await assert.rejects(MT.getDM(2), /is too large to build/);
});

test('treeWarning says how many pairs have an infinite or no distance, and where the tree puts them', () => {
  const { MT } = loadApp();
  assert.strictEqual(MT.treeWarning(null), null);
  assert.strictEqual(
    MT.treeWarning({ infinite: 1, missing: 0, example: ['a', 'b'], standIn: 1.23456 }),
    '1 pair of sequences has an infinite distance (for example, a and b). The tree puts that pair 1.23 apart, further than any measured pair, so read the branches near them with care.'
  );
  assert.strictEqual(
    MT.treeWarning({ infinite: 2, missing: 3, example: ['a', 'b'], standIn: 1000 }),
    '2 pairs of sequences have an infinite distance and 3 pairs have no distance (for example, a and b). The tree puts those pairs 1000 apart, further than any measured pair, so read the branches near them with care.'
  );
  assert.strictEqual(
    MT.treeWarning({ infinite: 0, missing: 1, example: ['c', 'd'], standIn: 0.5 }),
    '1 pair of sequences has no distance (for example, c and d). The tree puts that pair 0.5 apart, further than any measured pair, so read the branches near them with care.'
  );
});

test('computeTree builds the tree from the distance matrix, and keeps the warning for the tree', async t => {
  const { MT, session, ctx } = loadApp();
  // The tree bundle is loaded for patristic; its global is already there, so only the
  // manifest is read
  ctx.TidyTree = {};
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ tree: { js: 'bundle.tree.js', css: null } }) });
  t.after(() => { globalThis.fetch = realFetch; });
  const warnings = [];
  MT.toast = { warning: text => warnings.push(text), error: () => {} };
  session.data.nodes = ['A', 'B', 'C', 'D'].map((id, index) => ({ _id: id, index }));
  // A and B are close, C and D are close, and every other pair is saturated (#368)
  session.data.graph.setDistances(['A', 'B', 'C', 'D'], Float32Array.from([0.05, Infinity, Infinity, Infinity, Infinity, 0.05]), 'tn93', 'Genetic Distance');
  await MT.computeTree();
  const tree = ctx.temp.tree;
  assert.strictEqual(tree.getLeaves().length, 4);
  const warning = MT.treeWarningFor(tree);
  assert.match(warning, /^4 pairs of sequences have an infinite distance \(for example, [A-D] and [A-D]\)\. The tree puts those pairs 0\.1 apart/);
  assert.deepStrictEqual(warnings, [warning]);
  assert.strictEqual(MT.treeWarningFor({}), null, 'a tree computed some other way has no warning');
  assert.strictEqual(MT.treeWarningFor(null), null);
});

test('nodeTimes reads a date field as times, NaN for the undated, and reads it again only when it changes', () => {
  const { MT, session } = loadApp();
  session.data.nodes = [
    { _id: 'a', when: '2020-01-02' },
    { _id: 'b', when: '' },
    { _id: 'c', when: '2020-03-04' },
    { _id: 'd', when: 'not a date' }
  ];
  const times = MT.nodeTimes('when');
  assert.strictEqual(times[0], +new Date(2020, 0, 2));
  assert.ok(Number.isNaN(times[1]));
  assert.strictEqual(times[2], +new Date(2020, 2, 4));
  assert.ok(Number.isNaN(times[3]));
  assert.strictEqual(MT.nodeTimes('when'), times, 'the same values give the same array');
  session.data.nodes[1].when = '2021-05-06';
  const changed = MT.nodeTimes('when');
  assert.notStrictEqual(changed, times);
  assert.strictEqual(changed[1], +new Date(2021, 4, 6));
});

test('setNodeVisibility hides the nodes of a hidden cluster, and those after the timeline\'s date', () => {
  const { MT, session } = loadApp({ 'timeline-date-field': 'when' });
  session.state = { timeEnd: '2020-02-01' };
  session.data.clusters = [{ visible: true }, { visible: false }];
  session.data.nodes = [
    { _id: 'early', cluster: 0, when: '2020-01-15' },
    { _id: 'late', cluster: 0, when: '2020-03-01' },
    { _id: 'undated', cluster: 0, when: '' },
    { _id: 'hidden cluster', cluster: 1, when: '2020-01-01' }
  ];
  MT.setNodeVisibility(true);
  assert.deepStrictEqual(session.data.nodes.map(d => [d._id, d.visible]), [
    ['early', true], ['late', false], ['undated', true], ['hidden cluster', false]
  ]);
});

test('setNodeVisibility shows every node when there is no timeline, and announces the change unless silent', () => {
  const { MT, session } = loadApp();
  session.data.clusters = [{ visible: true }];
  session.data.nodes = [{ _id: 'a', cluster: 0 }, { _id: 'b', cluster: 0 }];
  const heard = [];
  const off = MT.events.on('node-visibility-change', () => heard.push('node'));
  MT.setNodeVisibility(true);
  assert.deepStrictEqual(heard, [], 'silent');
  MT.setNodeVisibility();
  assert.deepStrictEqual(heard, ['node']);
  off();
  assert.ok(session.data.nodes.every(d => d.visible === true));
});

test('setLinkVisibility shows the links within the threshold, not NaN or Infinity, and unmeasured links', () => {
  const app = network([
    ['a', 'b', 0.01],
    ['b', 'c', 0.2],
    ['a', 'c', NaN],
    ['c', 'd', Infinity],
    ['a', 'd', undefined, { unmeasured: true }]
  ], { threshold: 0.05 });
  app.MT.setLinkVisibility(true);
  assert.deepStrictEqual(visiblePairs(app), ids([['a', 'b'], ['a', 'd']]));
});

test('setLinkVisibility, with pruning on, shows only the links flagged as kept', () => {
  const app = network([
    ['a', 'b', 0.01],
    ['b', 'c', 0.02],
    ['a', 'd', 0.03]
  ], { threshold: 0.05, widgets: { 'link-prune': 'mst' } });
  const g = app.session.data.graph;
  g.setFlag(g.edgeBetween(g.node('a'), g.node('b')), MTGraph.NN, true);
  app.MT.setLinkVisibility(true);
  assert.deepStrictEqual(visiblePairs(app), ids([['a', 'b']]));
});

test('setLinkVisibility hides the links whose source is in a hidden cluster', () => {
  const app = network([
    ['a', 'b', 0.01],
    ['b', 'c', 0.02],
    ['a', 'd', 0.03]
  ], { threshold: 0.05 });
  const { session } = app;
  session.data.graph.nodeCluster = Int32Array.from([0, 0, 1, 1]);
  session.data.clusters = [{ visible: true }, { visible: true }];
  app.MT.setLinkVisibility(true);
  assert.deepStrictEqual(visiblePairs(app), ids([['a', 'b'], ['a', 'd'], ['b', 'c']]));
  session.data.clusters[0].visible = false;
  app.MT.setLinkVisibility(true);
  assert.deepStrictEqual(visiblePairs(app), []);
});

test('setClusterVisibility shows the clusters of at least the minimum size', () => {
  const { MT, session } = loadApp({ 'cluster-minimum-size': 2 });
  session.data.clusters = [{ nodes: 1 }, { nodes: 2 }, { nodes: 3 }];
  MT.setClusterVisibility(true);
  assert.deepStrictEqual(session.data.clusters.map(c => c.visible), [false, true, true]);
  const heard = [];
  const off = MT.events.on('cluster-visibility-change', () => heard.push(true));
  MT.setClusterVisibility();
  off();
  assert.deepStrictEqual(heard, [true]);
});

test('getVisibleNodes gives the visible nodes, or copies of them to place', () => {
  const { MT, session } = loadApp();
  session.data.nodes = [{ _id: 'a', visible: true, x: 1 }, { _id: 'b', visible: false }, { _id: 'c', visible: true }];
  const [a, c] = session.data.nodes;
  assert.deepStrictEqual(MT.getVisibleNodes().map(d => d._id), ['a', 'c']);
  assert.strictEqual(MT.getVisibleNodes()[0], a, 'the nodes themselves');
  const copies = MT.getVisibleNodes(true);
  assert.deepStrictEqual(copies, [{ _id: 'a', visible: true, x: 1 }, { _id: 'c', visible: true }]);
  assert.notStrictEqual(copies[0], a);
  assert.notStrictEqual(copies[1], c);
});

test('getVisibleLinks gives the visible links, and keeps the link objects of links that stay visible', () => {
  const app = network([
    ['a', 'b', 0.01],
    ['b', 'c', 0.04]
  ], { threshold: 0.02 });
  const { MT } = app;
  MT.setLinkVisibility(true);
  const first = MT.getVisibleLinks();
  assert.deepStrictEqual(first.map(l => [l.source, l.target, l.tn93, l.visible]), [['a', 'b', 0.01, true]]);
  assert.strictEqual(MT.getVisibleLinks()[0], first[0], 'the same objects while nothing changes');
  // A second link within a wider threshold: the first keeps its object
  MT.settings.set('link-threshold', 0.05);
  MT.setLinkVisibility(true);
  const second = MT.getVisibleLinks();
  assert.deepStrictEqual(second.map(l => [l.source, l.target]), [['a', 'b'], ['b', 'c']]);
  assert.strictEqual(second[0], first[0]);
});

test('getVisibleLinks with copy gives copies whose origin lists are their own', () => {
  const app = network([['a', 'b', 0.01]], { threshold: 0.05 });
  const { MT } = app;
  MT.setLinkVisibility(true);
  const [shared] = MT.getVisibleLinks();
  const [copy] = MT.getVisibleLinks(true);
  assert.notStrictEqual(copy, shared);
  assert.deepStrictEqual(copy.origin, ['Genetic Distance']);
  copy.origin.push('changed');
  assert.deepStrictEqual(MT.getVisibleLinks()[0].origin, ['Genetic Distance'], 'the shared link is not changed');
});

test('getVisibleClusters are the clusters that are visible', () => {
  const { MT, session } = loadApp();
  session.data.clusters = [{ id: 0, visible: true }, { id: 1, visible: false }, { id: 2, visible: true }];
  assert.deepStrictEqual(MT.getVisibleClusters().map(c => c.id), [0, 2]);
});

test('updatePinNodes marks the pinned nodes to keep, and pins the kept ones again', () => {
  const { MT, session } = loadApp();
  session.network = {
    nodes: [{ fixed: true, x: 1, y: 2 }, { fixed: false, x: 3, y: 4 }],
    timelineNodes: [{ preFixed: true }, { preFixed: false }]
  };
  MT.updatePinNodes(true);
  assert.deepStrictEqual(session.network.nodes.map(n => n.preFixed), [true, undefined]);
  // Restoring after the timeline: the node kept pinned is fixed where it is
  MT.updatePinNodes(false);
  assert.deepStrictEqual(session.network.nodes[0], { fixed: true, x: 1, y: 2, preFixed: true, fx: 1, fy: 2 });
  assert.strictEqual(session.network.nodes[1].fixed, false);
  assert.strictEqual(session.network.nodes[1].fx, undefined);
});

test('getNetworkNodes syncs the layout first, and gives copies of the nodes', () => {
  const { MT, session, ctx } = loadApp();
  session.network = { nodes: [{ _id: 'a', x: 0 }] };
  let synced = 0;
  // The network's layout is read from the GPU; here the stand-in moves the node
  ctx.temp.network = { syncPositions: () => { synced++; session.network.nodes[0].x = 9; } };
  const out = MT.getNetworkNodes();
  assert.strictEqual(synced, 1);
  assert.deepStrictEqual(out, [{ _id: 'a', x: 9 }]);
  assert.notStrictEqual(out[0], session.network.nodes[0]);
});

test('syncLayout asks the network to sync when there is one, and does nothing when there is not', () => {
  const { MT, ctx } = loadApp();
  assert.doesNotThrow(() => MT.syncLayout());
  let synced = 0;
  ctx.temp.network = { syncPositions: () => { synced++; } };
  MT.syncLayout();
  assert.strictEqual(synced, 1);
});

test('updateStatistics counts the visible nodes, links, clusters and singletons, and the selected', t => {
  const { MT, session } = loadApp({ 'timeline-date-field': 'None', 'link-threshold': 0.05 });
  const els = {};
  const realDocument = globalThis.document;
  t.after(() => { globalThis.document = realDocument; });
  globalThis.document = { getElementById: id => els[id] || (els[id] = { textContent: '' }) };
  session.data.nodes = [
    { _id: 'a', index: 0, visible: true, cluster: 0, degree: 1, selected: true },
    { _id: 'b', index: 1, visible: true, cluster: 0, degree: 2 },
    { _id: 'c', index: 2, visible: true, cluster: 1, degree: 0 },
    { _id: 'd', index: 3, visible: false, cluster: 1, degree: 0 }
  ];
  session.data.clusters = [{ id: 0, nodes: 2, visible: true }, { id: 1, nodes: 1, visible: true }];
  const g = session.data.graph;
  ['a', 'b', 'c', 'd'].forEach(id => g.node(id));
  g.addLink({ source: 'a', target: 'b', tn93: 0.01, origin: ['Genetic Distance'] });
  g.addLink({ source: 'c', target: 'd', tn93: 0.01, origin: ['Genetic Distance'] });
  session.data.linkFields = ['tn93'];
  MT.setLinkVisibility(true);
  MT.updateStatistics();
  const shown = Object.fromEntries(Object.entries(els).map(([k, v]) => [k, v.textContent]));
  assert.deepStrictEqual(shown, {
    'number-of-selected-nodes': '1',
    'number-of-nodes': '3',
    'number-of-visible-links': '2',
    'number-of-singleton-nodes': '1',
    'number-of-disjoint-components': '1',
    // Of everything loaded: d is hidden, and the c-d link is still loaded
    'number-of-total-nodes': '4',
    'number-of-total-links': '2'
  });
});

test('updateStatistics with a timeline counts only links between visible nodes, and the clusters of visible nodes', t => {
  const { MT, session } = loadApp({ 'timeline-date-field': 'when', 'link-threshold': 0.05 });
  const els = {};
  const realDocument = globalThis.document;
  t.after(() => { globalThis.document = realDocument; });
  globalThis.document = { getElementById: id => els[id] || (els[id] = { textContent: '' }) };
  session.data.nodes = [
    { _id: 'a', index: 0, visible: true, cluster: 0, degree: 1 },
    { _id: 'b', index: 1, visible: true, cluster: 0, degree: 2 },
    { _id: 'c', index: 2, visible: true, cluster: 1, degree: 1 },
    { _id: 'd', index: 3, visible: false, cluster: 1, degree: 1 }
  ];
  session.data.clusters = [{ id: 0, nodes: 2, visible: true }, { id: 1, nodes: 2, visible: true }];
  const g = session.data.graph;
  ['a', 'b', 'c', 'd'].forEach(id => g.node(id));
  g.addLink({ source: 'a', target: 'b', tn93: 0.01, origin: ['Genetic Distance'] });
  g.addLink({ source: 'b', target: 'c', tn93: 0.01, origin: ['Genetic Distance'] });
  g.addLink({ source: 'c', target: 'd', tn93: 0.01, origin: ['Genetic Distance'] });
  session.data.linkFields = ['tn93'];
  MT.setLinkVisibility(true);
  MT.updateStatistics();
  assert.strictEqual(els['number-of-visible-links'].textContent, '2', 'c-d has a hidden end, so it is not counted');
  assert.strictEqual(els['number-of-disjoint-components'].textContent, '1', 'cluster 1 has one visible node');
});

test('updateStatistics changes nothing when the statistics are off', t => {
  const { MT, session } = loadApp({ 'network-statistics-show': false });
  const els = {};
  const realDocument = globalThis.document;
  t.after(() => { globalThis.document = realDocument; });
  globalThis.document = { getElementById: id => els[id] || (els[id] = { textContent: 'unchanged' }) };
  session.data.nodes = [{ _id: 'a', index: 0, visible: true }];
  MT.updateStatistics();
  assert.deepStrictEqual(els, {});
});

test('computePruning with no pruning flags no links and does not work the distances', async () => {
  const app = network([['a', 'b', 0.01], ['b', 'c', 0.02]], { widgets: { 'link-prune': 'none' } });
  await app.MT.computePruning();
  const g = app.session.data.graph;
  g.forEachEdge(e => assert.strictEqual(g.getFlags(e) & MTGraph.NN, 0));
});

test('computeDirectionality does nothing without a tree', async () => {
  const { MT } = loadApp();
  await MT.computeDirectionality();
});

test('uninformativeSequences finds sequences with almost no A, C, G or T, only when resolving (#422)', () => {
  const { MT } = loadApp();
  const nodes = [{ _id: 'ok', seq: 'ACGTACGTAC' }, { _id: 'n', seq: 'NNNNNNNNNN' }, { _id: 'gaps', seq: '--------------------A' }, { _id: 'none' }];
  assert.deepStrictEqual(MT.uninformativeSequences(nodes, 'RESOLVE'), ['n', 'gaps']);
  assert.deepStrictEqual(MT.uninformativeSequences(nodes, 'hivtrace-g'), ['n', 'gaps']);
  assert.deepStrictEqual(MT.uninformativeSequences(nodes, 'AVERAGE'), []);
});

test('updateStatistics counts a node whose only link is to a hidden node as a singleton (#422)', t => {
  const { MT, session } = loadApp({ 'timeline-date-field': 'when', 'link-threshold': 0.05 });
  const els = {};
  const realDocument = globalThis.document;
  t.after(() => { globalThis.document = realDocument; });
  globalThis.document = { getElementById: id => els[id] || (els[id] = { textContent: '' }) };
  session.data.nodes = [
    { _id: 'a', index: 0, visible: true, cluster: 0, degree: 1 },
    { _id: 'b', index: 1, visible: false, cluster: 0, degree: 1 }
  ];
  session.data.clusters = [{ id: 0, nodes: 2, visible: true }];
  const g = session.data.graph;
  ['a', 'b'].forEach(id => g.node(id));
  g.addLink({ source: 'a', target: 'b', tn93: 0.01, origin: ['Genetic Distance'] });
  session.data.linkFields = ['tn93'];
  MT.setLinkVisibility(true);
  MT.updateStatistics();
  assert.strictEqual(els['number-of-singleton-nodes'].textContent, '1');
});
