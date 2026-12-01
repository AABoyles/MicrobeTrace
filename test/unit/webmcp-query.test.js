// Unit tests for the read-only WebMCP query tools (src/webmcp/query/), run through the
// WebMCP call path (callAsAgent) against a real MT built by createMT, with a small
// network: nine nodes, six explicit links, four clusters (one a singleton), two files
// that disagree about one node, and sequences on seven of the nodes. The tools that
// need a worker are run through the golden harness's Worker stand-in, which runs the
// real worker in this thread. Run with: node --test test/unit/webmcp-query.test.js
const test = require('node:test');
const assert = require('node:assert');

// What the page's modules see as `self` (as in webmcp-tools.test.js). createMT installs
// the views, which listen on `document` when they are installed, so a stand-in is set
// for that one call and removed after: the query tools never touch the page.
const self = { MT: null, session: null, layout: { contentItems: [] }, temp: {} };
globalThis.self = self;
const stubDocument = () => new Proxy(function() {}, {
  get: (t, k) => k === Symbol.toPrimitive ? () => '' : stubDocument(),
  apply: () => stubDocument(),
  construct: () => stubDocument()
});
globalThis.document = stubDocument();
const { createMT } = require('../../src/common.js');
// The golden harness's Worker runs a worker module's handle in this thread (#171); the
// consensus tool needs it, as the page's Worker would give it the same answer
const { Worker } = require('../golden/harness.js');
globalThis.Worker = Worker;
self.MT = createMT(self);
delete globalThis.document;
// The tools read self.MT when they load (generate-sequences takes a limit from it), so
// they are loaded after it is set
const { MTWebMCP: W } = require('../../src/webmcp.js');
require('../../src/webmcp/index.js');

// ---------------------------------------------------------------------------------------------
// The network

// Nodes in the order they are loaded. Two of them have no sequence (B3, S1), one has no age
// (C2), and one has an empty group (B2), so that the empty-value paths run.
const NODES = [
  { _id: 'A1', state: 'Georgia', age: 30, collected: '2020-01-05', group: 'urban', seq: 'ACGTACGT' },
  { _id: 'A2', state: 'Georgia', age: 45, collected: '2020-02-10', group: 'rural', seq: 'ACGTACGA' },
  { _id: 'A3', state: 'Texas', age: 22, collected: '2020-03-01', group: 'urban', seq: 'ACGTTCGT' },
  { _id: 'B1', state: 'Texas', age: 50, collected: '2020-04-20', group: 'rural', seq: 'ACGAACGT' },
  { _id: 'B2', state: 'Georgia', age: 38, collected: '2020-05-15', group: '', seq: 'ACGAACGA' },
  { _id: 'B3', state: 'Ohio', age: 41, collected: '2020-06-30', group: 'urban' },
  { _id: 'C1', state: 'Ohio', age: 60, collected: '2020-07-04', group: 'rural', seq: 'TTTTACGT' },
  { _id: 'C2', state: 'Ohio', collected: '2020-08-08', group: 'urban', seq: 'TTTTACGA' },
  { _id: 'S1', state: 'Ohio', age: 70, collected: '2020-09-09', group: 'rural' }
];

// Links with a tn93 distance and an snps count. At the threshold of 0.03 the A1-A3 and
// nothing else above it is hidden, so the visible network is three chains and S1 alone.
const LINKS = [
  ['A1', 'A2', 0.010, 1],
  ['A2', 'A3', 0.020, 2],
  ['A1', 'A3', 0.200, 40],
  ['B1', 'B2', 0.010, 1],
  ['B2', 'B3', 0.025, 3],
  ['C1', 'C2', 0.005, 0]
];

// Builds the network into self, as loading files does: the session's data goes through
// MT.session (src/session.js), the clusters and visibility come from the same functions
// the page calls, and the second file disagrees with the first about B3.
async function network() {
  const MT = self.MT;
  self.temp = MT.tempSkeleton();
  self.session = MT.sessionSkeleton();
  self.layout = { contentItems: [{ componentType: 'network' }, { componentType: 'statistics' }] };
  self.session.files = [{ name: 'nodes.csv', format: 'csv' }];
  Object.assign(self.session.style.widgets, {
    'link-threshold': 0.03, 'link-sort-variable': 'tn93', 'link-prune': 'none', 'cluster-minimum-size': 1
  });
  MT.session.addNodeField('state', 'age', 'collected', 'group', 'seq');
  const first = MT.session.addSource('nodes.csv', 0);
  NODES.forEach(n => MT.session.addNode(Object.assign({}, n, { origin: 'nodes.csv' }), true, first));
  LINKS.forEach(([source, target, tn93, snps]) => MT.session.addLink({ source, target, tn93, snps, origin: 'nodes.csv' }));
  const second = MT.session.addSource('extra.csv', 1);
  MT.session.addNode({ _id: 'B3', state: 'Tennessee', age: 42, origin: 'extra.csv' }, true, second);
  MT.setLinkVisibility(true);
  await MT.tagClusters();
  MT.setClusterVisibility(true);
  MT.setNodeVisibility(true);
}

// Puts the timeline at a date, hiding the nodes collected after it, as the timeline does
function setTimeline(date) {
  self.session.style.widgets['timeline-date-field'] = 'collected';
  self.session.state = { timeEnd: date };
  self.MT.setNodeVisibility(true);
}

const node = id => self.session.data.nodeIndex.get(id);

// ---------------------------------------------------------------------------------------------
// Calling tools as an agent does

// Turns WebMCP on for one test, as the user does in Settings (the tools are defined on import)
function withEnabled(fn) {
  return async () => {
    W.setEnabled(true);
    try { await fn(); } finally { W.setEnabled(false); }
  };
}

// Results with text from the data come in { untrusted: true, data } (#405)
const unwrap = v => (v && v.untrusted === true && "data" in v ? v.data : v);
// The tool's result, parsed from the JSON text it returns; fails the test on an error
async function ok(name, args = {}) {
  const r = await W.callAsAgent(name, args);
  assert.ok(!r.isError, name + ' failed: ' + (r.content[0] && r.content[0].text));
  return unwrap(JSON.parse(r.content[0].text));
}

// The error text of a call that must fail
async function failure(name, args = {}) {
  const r = await W.callAsAgent(name, args);
  assert.ok(r.isError, name + ' should have failed');
  return r.content[0].text;
}

// The count in a crosstab cell, by its row and column labels
const cell = (xt, row, col) => xt.matrix[xt.rows.indexOf(row)][xt.columns.indexOf(col)];

// ---------------------------------------------------------------------------------------------
// No data

test('every query tool that needs data says so when none is loaded', withEnabled(async () => {
  self.temp = self.MT.tempSkeleton();
  self.session = self.MT.sessionSkeleton();
  const needData = [
    ['get_statistics', {}],
    ['list_fields', {}],
    ['describe_field', { field: 'state' }],
    ['query_nodes', {}],
    ['get_neighbors', { ids: ['A1'] }],
    ['get_node', { id: 'A1' }],
    ['query_links', {}],
    ['get_link', { source: 'A1', target: 'A2' }],
    ['list_clusters', {}],
    ['get_cluster', { id: 0 }],
    ['crosstab', { fieldA: 'state', fieldB: 'group' }],
    ['aggregate', {}],
    ['get_distance_matrix', {}],
    ['get_tree', {}],
    ['get_sequences', {}],
    ['get_consensus', {}],
    ['get_conflicts', {}],
    ['get_provenance', { id: 'A1' }],
    ['shortest_path', { source: 'A1', target: 'A2' }],
    ['get_degree_distribution', {}],
    ['get_threshold_sweep', {}],
    ['get_centrality', {}]
  ];
  for (const [name, args] of needData) {
    assert.match(await failure(name, args), /No data is loaded/, name);
  }
}));

test('get_status with no data says so, and still names the open views and the files', withEnabled(async () => {
  self.temp = self.MT.tempSkeleton();
  self.session = self.MT.sessionSkeleton();
  self.session.files = [{ name: 'empty.csv', format: 'csv' }];
  self.layout = { contentItems: [{ componentType: 'files' }] };
  const s = await ok('get_status');
  assert.strictEqual(s.loaded, false);
  assert.strictEqual(s.nodes, undefined);
  assert.deepStrictEqual(s.views, ['files']);
  assert.deepStrictEqual(s.files, [{ name: 'empty.csv', format: 'csv' }]);
}));

// ---------------------------------------------------------------------------------------------
// get_status and get_statistics

test('get_status summarises the network and the filters it is shown with', withEnabled(async () => {
  await network();
  const s = await ok('get_status');
  assert.strictEqual(s.loaded, true);
  assert.deepStrictEqual(s.nodes, { total: 9, visible: 9, selected: 0, withSequences: 7 });
  // Six stored links, five under the threshold of 0.03; none are computed
  assert.deepStrictEqual(s.links, { total: 6, explicit: 6, computedDistances: 0, visible: 5 });
  // Four clusters: three chains of two or more nodes, and the singleton S1
  assert.deepStrictEqual(s.clusters, { total: 4, visible: 4, withMultipleNodes: 3, singletons: 1 });
  assert.strictEqual(s.filters.linkMetric, 'tn93');
  assert.strictEqual(s.filters.linkThreshold, 0.03);
  assert.strictEqual(s.filters.timelineEnd, undefined);
  assert.deepStrictEqual(s.nodeFields, ['state', 'age', 'collected', 'group']);
  assert.deepStrictEqual(s.views, ['network', 'statistics']);
  assert.deepStrictEqual(s.files, [{ name: 'nodes.csv', format: 'csv' }]);
  assert.ok(s.linkFields.includes('tn93') && s.linkFields.includes('snps'));
  assert.ok(!s.linkFields.includes('source'), 'internal link fields are left out');
}));

test('get_statistics counts the visible network, and among the nodes the timeline shows', withEnabled(async () => {
  await network();
  const s = await ok('get_statistics');
  assert.strictEqual(s.nodes, 9);
  assert.strictEqual(s.visibleLinks, 5);
  assert.strictEqual(s.singletonNodes, 1, 'only S1 has no visible link');
  assert.strictEqual(s.disjointClusters, 3, 'A, B and C have more than one node');
  assert.strictEqual(s.meanDegree, 1.1111);
  assert.strictEqual(s.density, 0.138889);
  assert.strictEqual(s.largestCluster.nodes, 3);
  assert.strictEqual(s.largestCluster.id, 0, 'the first of the two three-node clusters, in node order');
  assert.ok(Math.abs(s.meanLinkValue - 0.014) < 1e-9, 'mean of 0.01, 0.02, 0.01, 0.025, 0.005');
  assert.deepStrictEqual([s.totalNodes, s.totalLinks], [9, 6]);
}));

test('get_statistics with a timeline counts only the links and clusters among the nodes shown', withEnabled(async () => {
  await network();
  // Nodes collected after 30 June (C1, C2, S1) are hidden: C1-C2 goes with them
  setTimeline('2020-06-30');
  const s = await ok('get_statistics');
  assert.strictEqual(s.nodes, 6);
  assert.strictEqual(s.visibleLinks, 4);
  // Only A and B keep more than two nodes shown, as the panel counts them
  assert.strictEqual(s.disjointClusters, 2);
}));

// ---------------------------------------------------------------------------------------------
// list_fields and describe_field

test('list_fields gives each node field its type, counts and examples, and flags internal fields', withEnabled(async () => {
  await network();
  const { entity, items, fields } = await ok('list_fields');
  assert.strictEqual(entity, 'node');
  assert.strictEqual(items, 9);
  const row = name => fields.find(f => f.field === name);
  assert.deepStrictEqual(
    [row('state').type, row('state').nonEmpty, row('state').distinct],
    ['categorical', 9, 3]
  );
  // C2 has no age, and B2's group is empty
  assert.deepStrictEqual([row('age').type, row('age').nonEmpty], ['numeric', 8]);
  assert.deepStrictEqual([row('group').type, row('group').nonEmpty, row('group').distinct], ['categorical', 8, 2]);
  assert.strictEqual(row('collected').type, 'date');
  assert.strictEqual(row('seq').type, 'sequence');
  assert.deepStrictEqual(row('seq').examples, [], 'sequences are not shown as examples');
  assert.strictEqual(row('index').internal, true);
  assert.strictEqual(row('state').internal, false);
  assert.ok(row('state').examples.length <= 3);

  const external = (await ok('list_fields', { includeInternal: false })).fields.map(f => f.field);
  assert.ok(!external.includes('index') && !external.includes('seq'), external.join(', '));
  assert.ok(external.includes('state'));
}));

test('list_fields for links counts the stored links, or the visible ones', withEnabled(async () => {
  await network();
  const all = await ok('list_fields', { entity: 'link' });
  assert.strictEqual(all.items, 6);
  const tn93 = all.fields.find(f => f.field === 'tn93');
  assert.deepStrictEqual([tn93.type, tn93.nonEmpty], ['numeric', 6]);
  const visible = await ok('list_fields', { entity: 'link', visibleOnly: true });
  assert.strictEqual(visible.items, 5);
  assert.strictEqual(visible.fields.find(f => f.field === 'tn93').nonEmpty, 5);
}));

test('list_fields for clusters counts the clusters', withEnabled(async () => {
  await network();
  const c = await ok('list_fields', { entity: 'cluster' });
  assert.strictEqual(c.items, 4);
  assert.strictEqual(c.fields.find(f => f.field === 'nodes').nonEmpty, 4);
}));

test('describe_field gives the values of a categorical field with counts and fractions', withEnabled(async () => {
  await network();
  const d = await ok('describe_field', { field: 'state' });
  assert.strictEqual(d.type, 'categorical');
  assert.strictEqual(d.items, 9);
  assert.strictEqual(d.count, 9);
  assert.deepStrictEqual(d.values.map(v => [v.value, v.count]), [['Ohio', 4], ['Georgia', 3], ['Texas', 2]]);
  assert.strictEqual(d.values[0].fraction, 0.4444);
  // The file that disagrees about B3 loses: the first file's Ohio is used
  assert.strictEqual(node('B3').state, 'Ohio');
}));

test('describe_field gives a numeric field its summary and histogram, leaving out the empty value', withEnabled(async () => {
  await network();
  const d = await ok('describe_field', { field: 'age', bins: 4 });
  assert.strictEqual(d.type, 'numeric');
  assert.strictEqual(d.count, 8);
  assert.strictEqual(d.empty, 1, 'C2 has no age');
  assert.deepStrictEqual([d.min, d.max, d.sum, d.mean, d.median], [22, 70, 356, 44.5, 43]);
  assert.strictEqual(d.histogram.length, 4);
  assert.strictEqual(d.histogram.reduce((n, b) => n + b.count, 0), 8);
  assert.deepStrictEqual([d.histogram[0].from, d.histogram[3].to], [22, 70]);
}));

test('describe_field gives a date field its earliest, latest and median dates', withEnabled(async () => {
  await network();
  const d = await ok('describe_field', { field: 'collected', bins: 3 });
  assert.strictEqual(d.type, 'date');
  assert.strictEqual(d.distinct, 9);
  // The dates are read as local times, so their day can differ by one in another time zone
  assert.match(d.min, /^2020-01-0[45]$/);
  assert.match(d.max, /^2020-09-0[89]$/);
  assert.match(d.median, /^2020-05-1[45]$/);
  assert.strictEqual(d.histogram.reduce((n, b) => n + b.count, 0), 9);
}));

test('describe_field gives a sequence field its length range', withEnabled(async () => {
  await network();
  const d = await ok('describe_field', { field: 'seq' });
  assert.strictEqual(d.type, 'sequence');
  assert.deepStrictEqual([d.count, d.empty], [7, 2]);
  assert.deepStrictEqual(d.length, { min: 8, max: 8, median: 8 });
}));

test('describe_field describes only the nodes a filter keeps', withEnabled(async () => {
  await network();
  const d = await ok('describe_field', { field: 'age', filter: [{ field: 'state', op: 'eq', value: 'Georgia' }] });
  assert.strictEqual(d.items, 3);
  assert.deepStrictEqual([d.min, d.max, d.count], [30, 45, 3]);
}));

test('describe_field on links describes the stored links, the visible ones, or those a filter keeps', withEnabled(async () => {
  await network();
  const all = await ok('describe_field', { entity: 'link', field: 'tn93' });
  assert.deepStrictEqual([all.items, all.min, all.max], [6, 0.005, 0.2]);
  const visible = await ok('describe_field', { entity: 'link', field: 'tn93', visibleOnly: true });
  assert.deepStrictEqual([visible.items, visible.max], [5, 0.025]);
  // Links at 0.02 or less: A1-A2, A2-A3, B1-B2 and C1-C2 (the filter reads all links, not only visible ones)
  const close = await ok('describe_field', { entity: 'link', field: 'tn93', filter: [{ field: 'tn93', op: 'lte', value: 0.02 }] });
  assert.deepStrictEqual([close.items, close.count], [4, 4]);
}));

test('describe_field on clusters, and unknown fields', withEnabled(async () => {
  await network();
  const c = await ok('describe_field', { entity: 'cluster', field: 'nodes' });
  assert.deepStrictEqual([c.items, c.type, c.max], [4, 'numeric', 3]);
  assert.match(await failure('describe_field', { field: 'nope' }), /Unknown node field "nope"/);
  assert.match(await failure('describe_field', { entity: 'link', field: 'nope' }), /Unknown link field "nope"/);
}));

// ---------------------------------------------------------------------------------------------
// query_nodes, get_node, get_neighbors

test('query_nodes filters, counts, sorts and pages the nodes', withEnabled(async () => {
  await network();
  const georgia = await ok('query_nodes', { filter: [{ field: 'state', op: 'eq', value: 'Georgia' }], fields: ['_id', 'state'] });
  assert.strictEqual(georgia.total, 3);
  assert.deepStrictEqual(georgia.items.map(n => n._id), ['A1', 'A2', 'B2']);
  assert.deepStrictEqual(Object.keys(georgia.items[0]).sort(), ['_id', 'state']);

  const older = await ok('query_nodes', { filter: [{ field: 'age', op: 'gte', value: 40 }], count: true });
  assert.deepStrictEqual(older, { total: 5 }, 'A2, B1, B3, C1 and S1');

  const oldest = await ok('query_nodes', { sort: [{ field: 'age', descending: true }], limit: 2, fields: ['_id'] });
  assert.strictEqual(oldest.total, 9);
  assert.deepStrictEqual(oldest.items.map(n => n._id), ['S1', 'C1'], 'C2, with no age, sorts last');

  const last = await ok('query_nodes', { offset: 8, limit: 5 });
  assert.deepStrictEqual([last.total, last.returned, last.items.length], [9, 1, 1]);
}));

test('query_nodes returns the selected nodes, and says the sequence length without the sequence', withEnabled(async () => {
  await network();
  node('A1').selected = true;
  node('C1').selected = true;
  const picked = await ok('query_nodes', { selectedOnly: true, fields: ['_id'] });
  assert.deepStrictEqual(picked.items.map(n => n._id), ['A1', 'C1']);

  const byId = await ok('query_nodes', { ids: ['B1', 'B2'] });
  assert.strictEqual(byId.total, 2);
  assert.strictEqual(byId.items[0].seq, undefined, 'the sequence is left out by default');
  assert.strictEqual(byId.items[0].seq_length, 8);
  assert.strictEqual(byId.items[0].degree, 1, 'degree is the number of visible links');
}));

test('query_nodes truncates the sequences it returns when asked', withEnabled(async () => {
  await network();
  const r = await ok('query_nodes', { ids: ['A1'], fields: ['_id', 'seq'], sequences: 'truncated', maxSequenceLength: 4 });
  assert.strictEqual(r.items[0].seq, 'ACGT…(8 long)');
  const full = await ok('query_nodes', { ids: ['A1'], fields: ['seq'], sequences: 'full' });
  assert.strictEqual(full.items[0].seq, 'ACGTACGT');
}));

test('query_nodes refuses IDs that are not in the network', withEnabled(async () => {
  await network();
  assert.match(await failure('query_nodes', { ids: ['A1', 'Z9'] }), /No node has the ID "Z9"/);
}));

test('get_node gives a node, its cluster and its degree in the visible and the stored links', withEnabled(async () => {
  await network();
  const a1 = await ok('get_node', { id: 'A1' });
  assert.strictEqual(a1.id, 'A1');
  assert.strictEqual(a1.node.state, 'Georgia');
  assert.strictEqual(a1.node.seq_length, 8);
  assert.deepStrictEqual(a1.cluster, { id: 0, nodes: 3, links: 2, visible: true });
  // A1 has A2 visible, and A3 stored above the threshold
  assert.deepStrictEqual(a1.degree, { visible: 1, all: 2 });
  assert.deepStrictEqual(a1.provenance, {}, 'one file gave A1 its values, so there is nothing to compare');
  assert.strictEqual(a1.neighbors, undefined);

  const s1 = await ok('get_node', { id: 'S1', neighbors: true });
  assert.deepStrictEqual(s1.cluster, { id: 3, nodes: 1, links: 0, visible: true });
  assert.deepStrictEqual(s1.degree, { visible: 0, all: 0 });
  assert.deepStrictEqual(s1.neighbors, []);
}));

test('get_node gives where the disagreeing values of a node came from, and which was used', withEnabled(async () => {
  await network();
  const b3 = await ok('get_node', { id: 'B3', neighbors: true });
  assert.deepStrictEqual(Object.keys(b3.provenance).sort(), ['age', 'state']);
  assert.deepStrictEqual(
    b3.provenance.state.map(p => [p.source, p.value, p.used]),
    [['nodes.csv', 'Ohio', true], ['extra.csv', 'Tennessee', false]]
  );
  assert.strictEqual(b3.node.state, 'Ohio');
  assert.deepStrictEqual(b3.neighbors.map(n => n.id), ['B2'], 'its one visible neighbour');

  const quiet = await ok('get_node', { id: 'B3', provenance: false });
  assert.strictEqual(quiet.provenance, undefined);

  const seq = await ok('get_node', { id: 'C1', fields: ['_id', 'seq'], sequences: 'full' });
  assert.strictEqual(seq.node.seq, 'TTTTACGT');
  assert.match(await failure('get_node', { id: 'Z9' }), /No node has the ID "Z9"/);
}));

test('get_neighbors follows links breadth first, and says how each neighbour was reached', withEnabled(async () => {
  await network();
  const one = await ok('get_neighbors', { ids: ['A2'] });
  assert.strictEqual(one.nodes[0].total, 2);
  assert.deepStrictEqual(one.nodes[0].neighbors.map(n => [n.id, n.depth]), [['A1', 1], ['A3', 1]]);
  assert.strictEqual(one.nodes[0].neighbors[0].link.tn93, 0.01);

  const two = await ok('get_neighbors', { ids: ['A1'], depth: 2 });
  const reached = two.nodes[0].neighbors;
  assert.deepStrictEqual(reached.map(n => [n.id, n.depth]), [['A2', 1], ['A3', 2]]);
  assert.strictEqual(reached[1].via, 'A2', 'A3 is reached through A2, not directly');
  assert.strictEqual(reached[0].via, undefined, 'a direct neighbour has no via');
}));

test('get_neighbors through all links includes the stored link above the threshold', withEnabled(async () => {
  await network();
  const r = await ok('get_neighbors', { ids: ['A1'], scope: 'all', includeNode: true, linkFields: ['tn93'] });
  const reached = r.nodes[0].neighbors;
  assert.deepStrictEqual(reached.map(n => [n.id, n.depth, n.via]), [['A2', 1, undefined], ['A3', 1, undefined]]);
  assert.deepStrictEqual(Object.keys(reached[1].link), ['tn93']);
  assert.strictEqual(reached[1].link.tn93, 0.2);
  assert.strictEqual(reached[0].node.state, 'Georgia');
}));

test('get_neighbors pages the neighbours of each node, and says how many there were', withEnabled(async () => {
  await network();
  const r = await ok('get_neighbors', { ids: ['A2', 'S1'], limit: 1 });
  assert.deepStrictEqual([r.nodes[0].total, r.nodes[0].returned], [2, 1]);
  assert.deepStrictEqual([r.nodes[1].total, r.nodes[1].neighbors], [0, []]);
  assert.match(await failure('get_neighbors', { ids: ['Z9'] }), /No node has the ID "Z9"/);
}));

// ---------------------------------------------------------------------------------------------
// query_links, get_link

test('query_links lists the visible links, or all stored links, with a filter and a sort', withEnabled(async () => {
  await network();
  const visible = await ok('query_links');
  assert.strictEqual(visible.total, 5);
  assert.strictEqual(visible.items.every(l => l.visible), true);

  const stored = await ok('query_links', { scope: 'all', count: true });
  assert.deepStrictEqual(stored, { total: 6 });

  const closest = await ok('query_links', { filter: [{ field: 'tn93', op: 'lt', value: 0.015 }], count: true });
  assert.deepStrictEqual(closest, { total: 3 }, 'A1-A2, B1-B2 and C1-C2');

  const sorted = await ok('query_links', { sort: [{ field: 'tn93' }], limit: 2 });
  assert.deepStrictEqual([sorted.items[0].source, sorted.items[0].target], ['C1', 'C2']);
  assert.strictEqual(sorted.items[1].tn93, 0.01);
  assert.match(await failure('query_links', { filter: [{ field: 'nope', op: 'eq', value: 1 }] }), /Unknown link field "nope"/);
}));

test('query_links restricts links to those touching some nodes, or running between two sets', withEnabled(async () => {
  await network();
  const touching = await ok('query_links', { nodes: ['B2'], fields: ['source', 'target'] });
  assert.deepStrictEqual(touching.items.map(l => [l.source, l.target]), [['B1', 'B2'], ['B2', 'B3']]);
  assert.deepStrictEqual(Object.keys(touching.items[0]), ['source', 'target']);

  const between = { between: { a: ['A1', 'A2'], b: ['A3'] } };
  assert.strictEqual((await ok('query_links', between)).total, 1, 'A2-A3; A1-A3 is above the threshold');
  assert.strictEqual((await ok('query_links', { ...between, scope: 'all' })).total, 2);
  assert.match(await failure('query_links', { between: { a: ['A1'], b: ['Z9'] } }), /No node has the ID "Z9" \(between\.b\)/);
}));

test('query_links keeps links that match any of the conditions when asked', withEnabled(async () => {
  await network();
  const filter = [{ field: 'tn93', op: 'lt', value: 0.006 }, { field: 'snps', op: 'gte', value: 3 }];
  const any = await ok('query_links', { scope: 'all', filter, match: 'any', count: true });
  assert.deepStrictEqual(any, { total: 3 }, 'C1-C2 (tn93) and B2-B3 and A1-A3 (snps)');
  const every = await ok('query_links', { scope: 'all', filter, count: true });
  assert.deepStrictEqual(every, { total: 0 });
}));

test('get_link gives the link between two nodes in either order, and says when there is none', withEnabled(async () => {
  await network();
  const forward = await ok('get_link', { source: 'A1', target: 'A2' });
  const backward = await ok('get_link', { source: 'A2', target: 'A1' });
  assert.deepStrictEqual(forward, backward);
  assert.strictEqual(forward.exists, true);
  assert.strictEqual(forward.link.tn93, 0.01);
  assert.strictEqual(forward.link.visible, true);

  const hidden = await ok('get_link', { source: 'A1', target: 'A3' });
  assert.strictEqual(hidden.link.visible, false, 'stored, but above the threshold');

  assert.deepStrictEqual(await ok('get_link', { source: 'A1', target: 'C1' }), { exists: false });
  assert.match(await failure('get_link', { source: 'A1', target: 'Z9' }), /No node has the ID "Z9"/);
}));

// ---------------------------------------------------------------------------------------------
// list_clusters, get_cluster

test('list_clusters gives each cluster its statistics, filtered, sorted and with members', withEnabled(async () => {
  await network();
  const all = await ok('list_clusters');
  assert.strictEqual(all.total, 4);
  const [a, b, c, s] = all.items;
  assert.deepStrictEqual([a.id, a.nodes, a.links], [0, 3, 2]);
  assert.ok(Math.abs(a.mean_genetic_distance - 0.015) < 1e-9, 'the mean of 0.01 and 0.02');
  assert.deepStrictEqual([b.id, b.nodes, c.nodes, s.nodes, s.links], [1, 3, 2, 1, 0]);

  assert.strictEqual((await ok('list_clusters', { filter: [{ field: 'nodes', op: 'gte', value: 2 }] })).total, 3);
  assert.strictEqual((await ok('list_clusters', { minSize: 3 })).total, 2);

  const biggest = await ok('list_clusters', { sort: [{ field: 'links', descending: true }], limit: 1 });
  assert.strictEqual(biggest.items[0].id, 0, 'A and B tie on links; A is first in node order');

  const members = await ok('list_clusters', { includeMembers: true, maxMembers: 2, minSize: 3 });
  assert.deepStrictEqual(members.items.map(x => x.members), [['A1', 'A2'], ['B1', 'B2']]);
  assert.strictEqual(members.items[0].members.length, 2, 'the list is capped by maxMembers');
}));

test('get_cluster gives one cluster, its members, its links, and summaries of the fields chosen', withEnabled(async () => {
  await network();
  const r = await ok('get_cluster', { id: 0, summarize: ['state'] });
  assert.strictEqual(r.cluster.nodes, 3);
  assert.deepStrictEqual([r.members.total, r.members.items], [3, ['A1', 'A2', 'A3']]);
  assert.deepStrictEqual([r.links.total, r.links.items.map(l => [l.source, l.target])], [2, [['A1', 'A2'], ['A2', 'A3']]]);
  assert.strictEqual(r.summaries.state.type, 'categorical');
  assert.deepStrictEqual(r.summaries.state.values.map(v => [v.value, v.count]), [['Georgia', 2], ['Texas', 1]]);

  const stored = await ok('get_cluster', { id: 0, scope: 'all' });
  assert.strictEqual(stored.links.total, 3, 'the A1-A3 link is in the cluster too');
}));

test('get_cluster can return member objects, link fields, or no links, and pages both', withEnabled(async () => {
  await network();
  const r = await ok('get_cluster', { id: 1, includeNodes: true, nodeFields: ['state'], linkFields: ['tn93'], limit: 1, offset: 1 });
  // Cluster 1 is B1, B2, B3: the second, offset by one, is B2
  assert.deepStrictEqual(r.members.items, [{ state: 'Georgia' }]);
  assert.strictEqual(r.members.total, 3);
  assert.deepStrictEqual(Object.keys(r.links.items[0]), ['tn93']);
  assert.strictEqual(r.links.total, 2);
  assert.strictEqual(r.links.returned, 1);

  const bare = await ok('get_cluster', { id: 2, includeLinks: false });
  assert.strictEqual(bare.links, undefined);
  assert.strictEqual(bare.summaries, undefined);
  assert.match(await failure('get_cluster', { id: 99 }), /No cluster has the ID 99 \(there are 4\)/);
}));

// ---------------------------------------------------------------------------------------------
// crosstab, aggregate

test('crosstab counts nodes by two fields, with totals and empty values shown', withEnabled(async () => {
  await network();
  const xt = await ok('crosstab', { fieldA: 'state', fieldB: 'group' });
  assert.deepStrictEqual(xt.rows, ['Georgia', 'Ohio', 'Texas']);
  assert.strictEqual(cell(xt, 'Georgia', 'urban'), 1, 'A1');
  assert.strictEqual(cell(xt, 'Georgia', 'rural'), 1, 'A2');
  assert.strictEqual(cell(xt, 'Georgia', '(Empty)'), 1, 'B2 has an empty group');
  assert.strictEqual(cell(xt, 'Ohio', 'urban'), 2, 'B3 and C2');
  assert.strictEqual(cell(xt, 'Ohio', 'rural'), 2, 'C1 and S1');
  assert.strictEqual(cell(xt, 'Texas', 'rural'), 1);
  assert.strictEqual(cell(xt, 'Texas', 'urban'), 1);
  assert.deepStrictEqual(xt.rowTotals, [3, 4, 2]);
  assert.strictEqual(xt.total, 9);
  assert.strictEqual(xt.columnTotals.reduce((a, b) => a + b, 0), 9);
}));

test('crosstab can leave out empty values, order by count, and count only the nodes a filter keeps', withEnabled(async () => {
  await network();
  const noEmpty = await ok('crosstab', { fieldA: 'state', fieldB: 'group', includeEmpty: false });
  assert.strictEqual(noEmpty.total, 8);
  assert.ok(!noEmpty.columns.includes('(Empty)'));

  const byCount = await ok('crosstab', { fieldA: 'state', fieldB: 'group', orderBy: 'count' });
  assert.deepStrictEqual(byCount.rows, ['Ohio', 'Georgia', 'Texas']);

  const old = await ok('crosstab', { fieldA: 'state', fieldB: 'group', filter: [{ field: 'age', op: 'gt', value: 35 }] });
  assert.strictEqual(old.total, 6, 'A2, B1, B2, B3, C1 and S1');
  assert.strictEqual(cell(old, 'Ohio', 'rural'), 2, 'C1 and S1');

  node('S1').visible = false;
  const shown = await ok('crosstab', { fieldA: 'state', fieldB: 'group', visibleOnly: true });
  assert.strictEqual(shown.total, 8);
  assert.match(await failure('crosstab', { fieldA: 'state', fieldB: 'nope' }), /Unknown node field "nope"/);
}));

test('aggregate groups nodes and computes each group\'s metrics, sorted by size', withEnabled(async () => {
  await network();
  const r = await ok('aggregate', { groupBy: ['state'], metrics: [{ field: 'age', op: 'mean' }] });
  assert.deepStrictEqual(r.items.map(x => [x.state, x.count]), [['Ohio', 4], ['Georgia', 3], ['Texas', 2]]);
  const ohio = r.items[0];
  assert.strictEqual(ohio.mean_age, 57, 'mean of B3, C1 and S1; C2 has no age');
  assert.ok(Math.abs(r.items[1].mean_age - 37.666667) < 1e-9);
  assert.strictEqual(r.items[2].mean_age, 36);
}));

test('aggregate computes each metric op over all the nodes, and filters and pages the groups', withEnabled(async () => {
  await network();
  const all = await ok('aggregate', { metrics: [
    { field: 'age', op: 'sum' }, { field: 'age', op: 'min' }, { field: 'age', op: 'max' },
    { field: 'age', op: 'median' }, { field: 'state', op: 'distinct' }, { field: 'age', op: 'count' }
  ] });
  assert.strictEqual(all.total, 1);
  const [row] = all.items;
  assert.deepStrictEqual(
    [row.count, row.sum_age, row.min_age, row.max_age, row.median_age, row.distinct_state, row.count_age],
    [9, 356, 22, 70, 43, 3, 8]
  );

  const big = await ok('aggregate', { groupBy: ['state'], having: [{ field: 'count', op: 'gte', value: 3 }] });
  assert.deepStrictEqual(big.items.map(x => x.state), ['Ohio', 'Georgia']);

  const page1 = await ok('aggregate', { groupBy: ['state'], limit: 1 });
  assert.deepStrictEqual([page1.total, page1.items.length], [3, 1]);
  assert.match(await failure('aggregate', { groupBy: ['nope'] }), /Unknown node field "nope"/);
}));

test('aggregate puts the nodes with an empty value in one group, shown as null', withEnabled(async () => {
  await network();
  const r = await ok('aggregate', { groupBy: ['group'] });
  const empty = r.items.find(x => x.group === null);
  assert.deepStrictEqual(empty, { group: null, count: 1 });
  assert.deepStrictEqual(r.items.map(x => x.count).sort(), [1, 4, 4]);
}));

// ---------------------------------------------------------------------------------------------
// get_distance_matrix

test('get_distance_matrix gives the stored distances between the visible nodes as a symmetric matrix', withEnabled(async () => {
  await network();
  const m = await ok('get_distance_matrix');
  assert.strictEqual(m.metric, 'tn93');
  assert.deepStrictEqual(m.labels, NODES.map(n => n._id));
  const i = id => m.labels.indexOf(id);
  assert.strictEqual(m.matrix[i('A1')][i('A2')], 0.01);
  assert.strictEqual(m.matrix[i('A2')][i('A1')], 0.01, 'symmetric');
  assert.strictEqual(m.matrix[i('A1')][i('A3')], 0.2, 'stored, though above the threshold');
  assert.strictEqual(m.matrix[i('A1')][i('C1')], null, 'no stored link');
  assert.strictEqual(m.matrix[i('A1')][i('A1')], 0, 'zero on the diagonal');
}));

test('get_distance_matrix gives pairs, another metric, chosen nodes, and rounds the values', withEnabled(async () => {
  await network();
  const pairs = await ok('get_distance_matrix', { format: 'pairs', visibleOnly: false });
  assert.strictEqual(pairs.pairs.length, 6);
  const a1a3 = pairs.pairs.find(p => p.source === 'A1' && p.target === 'A3');
  assert.deepStrictEqual(a1a3, { source: 'A1', target: 'A3', value: 0.2 });

  const snps = await ok('get_distance_matrix', { metric: 'snps', ids: ['A1', 'A2', 'A3'] });
  assert.deepStrictEqual(snps.matrix, [[0, 1, 40], [1, 0, 2], [40, 2, 0]]);

  const rounded = await ok('get_distance_matrix', { ids: ['A1', 'A2'], decimals: 1 });
  assert.deepStrictEqual(rounded.matrix, [[0, 0], [0, 0]], '0.01 rounds to 0.0 at one decimal');

  const byFilter = await ok('get_distance_matrix', { filter: [{ field: 'state', op: 'eq', value: 'Texas' }] });
  assert.deepStrictEqual(byFilter.labels, ['A3', 'B1']);
  assert.strictEqual(byFilter.matrix[0][1], null, 'A3 and B1 have no link');
}));

test('get_distance_matrix refuses unknown metrics and too many nodes', withEnabled(async () => {
  await network();
  assert.match(await failure('get_distance_matrix', { metric: 'nope' }), /No link field named "nope"/);
  assert.match(await failure('get_distance_matrix', { maxNodes: 5 }), /9 nodes is more than maxNodes \(5\)/);
}));

// ---------------------------------------------------------------------------------------------
// get_sequences, get_consensus, get_conflicts, get_provenance

test('get_sequences gives the sequences that exist, paged, as JSON or as FASTA', withEnabled(async () => {
  await network();
  const all = await ok('get_sequences');
  assert.strictEqual(all.total, 7, 'B3 and S1 have none');
  assert.deepStrictEqual(all.items.map(x => x.id), ['A1', 'A2', 'A3', 'B1', 'B2', 'C1', 'C2']);
  assert.deepStrictEqual(all.items[0], { id: 'A1', length: 8, seq: 'ACGTACGT' });

  const page2 = await ok('get_sequences', { offset: 1, limit: 2 });
  assert.deepStrictEqual(page2.items.map(x => x.id), ['A2', 'A3']);
  assert.strictEqual(page2.returned, 2);

  const cut = await ok('get_sequences', { ids: ['A1'], maxLength: 4 });
  assert.strictEqual(cut.items[0].seq, 'ACGT…(8 long)');

  const fasta = await ok('get_sequences', { ids: ['A1', 'A2'], format: 'fasta' });
  assert.strictEqual(fasta.items, undefined);
  assert.strictEqual(fasta.fasta, '>A1\nACGTACGT\n>A2\nACGTACGA\n');
}));

test('get_sequences wraps FASTA lines at the width asked for', withEnabled(async () => {
  await network();
  node('C1').seq = 'TTTTACGTTTTTACGTTTTTACGT';
  const r = await ok('get_sequences', { ids: ['C1'], format: 'fasta', wrap: 10 });
  const lines = r.fasta.split('\n');
  assert.deepStrictEqual(lines[0], '>C1');
  const body = lines.slice(1).filter(Boolean);
  assert.ok(body.every(line => line.length <= 10), body.join('|'));
  assert.strictEqual(body.join(''), 'TTTTACGTTTTTACGTTTTTACGT');
  assert.strictEqual(body.length, 3);
}));

test('get_sequences by a filter gives only the nodes with a sequence, and none for a node without one', withEnabled(async () => {
  await network();
  const ohio = await ok('get_sequences', { filter: [{ field: 'state', op: 'eq', value: 'Ohio' }] });
  assert.deepStrictEqual(ohio.items.map(x => x.id), ['C1', 'C2'], 'S1 has no sequence');
  const none = await ok('get_sequences', { ids: ['B3'] });
  assert.deepStrictEqual([none.total, none.items], [0, []]);
}));

test('get_consensus gives the most common base at each position of the chosen sequences', withEnabled(async () => {
  await network();
  // Seven sequences; each column's most common base
  const all = await ok('get_consensus');
  assert.strictEqual(all.consensus, 'ACGTACGT');
  assert.deepStrictEqual([all.length, all.nodes], [8, 7]);
  // C1 and C2 start TTTT and A3 starts ACGT, so the majority is TTTTACGT
  const some = await ok('get_consensus', { ids: ['C1', 'C2', 'A3'] });
  assert.strictEqual(some.consensus, 'TTTTACGT');
  assert.strictEqual(some.nodes, 3);
  assert.match(await failure('get_consensus', { ids: ['B3'] }), /None of the chosen nodes has a sequence/);
}));

test('get_conflicts lists the nodes whose files disagree, per field', withEnabled(async () => {
  await network();
  const r = await ok('get_conflicts');
  assert.strictEqual(r.total, 2);
  const byField = Object.fromEntries(r.fields.map(f => [f.field, f]));
  assert.deepStrictEqual(byField.state, { field: 'state', count: 1, nodes: ['B3'] });
  assert.deepStrictEqual(byField.age, { field: 'age', count: 1, nodes: ['B3'] });

  const one = await ok('get_conflicts', { field: 'state' });
  assert.deepStrictEqual(one.fields.map(f => f.field), ['state']);
}));

test('get_provenance gives each file\'s value for a node, and omits fields one file gave', withEnabled(async () => {
  await network();
  const b3 = await ok('get_provenance', { id: 'B3' });
  assert.deepStrictEqual(Object.keys(b3.provenance).sort(), ['age', 'state']);
  assert.strictEqual(b3.provenance.age[0].value, 41);
  assert.strictEqual(b3.provenance.age[0].used, true);

  const everything = await ok('get_provenance', { id: 'B3', includeSingle: true });
  assert.ok(everything.provenance.group, 'the group is given by one file, shown with includeSingle');
  assert.strictEqual(everything.provenance.group.length, 1);

  const one = await ok('get_provenance', { id: 'B3', field: 'group' });
  assert.deepStrictEqual(Object.keys(one.provenance), ['group']);

  assert.deepStrictEqual((await ok('get_provenance', { id: 'A1' })).provenance, {});
  assert.match(await failure('get_provenance', { id: 'Z9' }), /No node has the ID "Z9"/);
}));

// ---------------------------------------------------------------------------------------------
// shortest_path, get_neighbors' sibling tools on structure: degree, centrality

test('shortest_path finds the fewest hops through visible links, or through all links', withEnabled(async () => {
  await network();
  const visible = await ok('shortest_path', { source: 'A1', target: 'A3' });
  assert.deepStrictEqual([visible.found, visible.hops, visible.totalWeight, visible.weight], [true, 2, 2, 'hops']);
  assert.deepStrictEqual(visible.path, ['A1', 'A2', 'A3']);
  assert.deepStrictEqual(visible.links.map(l => [l.source, l.target]), [['A1', 'A2'], ['A2', 'A3']]);

  const stored = await ok('shortest_path', { source: 'A1', target: 'A3', scope: 'all' });
  assert.deepStrictEqual([stored.hops, stored.path], [1, ['A1', 'A3']]);
}));

test('shortest_path minimises the sum of a link field when asked', withEnabled(async () => {
  await network();
  // Through all links the direct A1-A3 link (0.2) is longer than A1-A2-A3 (0.03), so the path goes round
  const r = await ok('shortest_path', { source: 'A1', target: 'A3', weight: 'tn93', scope: 'all', linkFields: ['tn93'] });
  assert.deepStrictEqual(r.path, ['A1', 'A2', 'A3']);
  assert.strictEqual(r.totalWeight, 0.03);
  assert.strictEqual(r.weight, 'tn93');
  assert.deepStrictEqual(Object.keys(r.links[0]), ['tn93']);
  assert.match(await failure('shortest_path', { source: 'A1', target: 'A3', weight: 'nope' }), /Unknown link field "nope"/);
}));

test('shortest_path says when two nodes are not connected, and handles a node and itself', withEnabled(async () => {
  await network();
  const apart = await ok('shortest_path', { source: 'A1', target: 'C1' });
  assert.strictEqual(apart.found, false);
  assert.strictEqual(apart.hops, undefined);
  const same = await ok('shortest_path', { source: 'B2', target: 'B2' });
  assert.deepStrictEqual([same.found, same.hops, same.path], [true, 0, ['B2']]);
  assert.match(await failure('shortest_path', { source: 'A1', target: 'Z9' }), /No node has the ID "Z9"/);
}));

test('get_degree_distribution gives the histogram of links per node, the summary and the hubs', withEnabled(async () => {
  await network();
  const r = await ok('get_degree_distribution');
  assert.strictEqual(r.scope, 'visible');
  assert.strictEqual(r.nodes, 9);
  assert.deepStrictEqual(r.distribution, [{ degree: 0, count: 1 }, { degree: 1, count: 6 }, { degree: 2, count: 2 }]);
  assert.strictEqual(r.mean, 1.1111);
  assert.strictEqual(r.median, 1);
  assert.strictEqual(r.max, 2);
  assert.strictEqual(r.singletons, 1);
  // A2 and B2 have two visible links; A2 comes first in node order
  assert.deepStrictEqual(r.hubs.slice(0, 2).map(h => [h.id, h.degree]), [['A2', 2], ['B2', 2]]);
  assert.strictEqual(r.hubs.length, 9, 'all nine nodes, as topHubs defaults to 10');
  assert.strictEqual(r.hubs[2].degree, 1);
}));

test('get_degree_distribution counts stored links, leaves out hidden nodes, and lists fewer hubs', withEnabled(async () => {
  await network();
  const stored = await ok('get_degree_distribution', { scope: 'all', topHubs: 1 });
  // A1, A2, A3 and B2 have two stored links each; B1, B3, C1 and C2 one; S1 none
  assert.deepStrictEqual(stored.distribution, [{ degree: 0, count: 1 }, { degree: 1, count: 4 }, { degree: 2, count: 4 }]);
  assert.strictEqual(stored.hubs.length, 1);

  node('S1').visible = false;
  const shown = await ok('get_degree_distribution');
  assert.strictEqual(shown.nodes, 8);
  assert.strictEqual(shown.singletons, 0);
}));

test('get_threshold_sweep counts links, clusters, the largest cluster and singletons at each threshold (#452)', withEnabled(async () => {
  await network();
  const r = await ok('get_threshold_sweep', { from: 0, to: 0.03, step: 0.005 });
  assert.strictEqual(r.field, 'tn93');
  assert.strictEqual(r.pruned, null);
  assert.strictEqual(r.current, 0.03);
  assert.strictEqual(r.nodes, 9);
  assert.deepStrictEqual(r.rows.map(x => [x.threshold, x.links, x.clusters, x.largest_cluster, x.singletons]), [
    [0, 0, 0, 1, 9],
    [0.005, 1, 1, 2, 7],
    [0.01, 3, 3, 2, 3],
    [0.015, 3, 3, 2, 3],
    [0.02, 4, 3, 3, 2],
    [0.025, 5, 3, 3, 1],
    [0.03, 5, 3, 3, 1]
  ]);
  // The default range for TN93: 0 to 0.03 in steps of 0.0005
  const fallback = await ok('get_threshold_sweep');
  assert.deepStrictEqual([fallback.from, fallback.to, fallback.step, fallback.rows.length], [0, 0.03, 0.0005, 61]);
  assert.deepStrictEqual(fallback.rows[30], { threshold: 0.015, links: 3, clusters: 3, largest_cluster: 2, singletons: 3 });
  assert.match(await failure('get_threshold_sweep', { from: 0, to: 1, step: 0 }), /makes no thresholds/);
  assert.match(await failure('get_threshold_sweep', { from: 0, to: 1, step: 0.0001 }), /at most 1000/);
}));

test('get_centrality gives betweenness, closeness and degree, and ranks the top nodes by the one asked for', withEnabled(async () => {
  await network();
  const r = await ok('get_centrality', { top: 3 });
  assert.strictEqual(r.connectedNodes, 8, 'S1 has no visible link');
  // A2 and B2 each lie between two others, one pair each way, out of (8-1)(8-2) = 42
  const byId = Object.fromEntries(r.items.map(x => [x.id, x]));
  assert.strictEqual(r.items.length, 3);
  assert.deepStrictEqual([r.items[0].id, r.items[1].id], ['A2', 'B2']);
  assert.strictEqual(byId.A2.betweenness, 0.047619);
  assert.strictEqual(byId.A2.degree, 2);
  assert.strictEqual(byId.A2.closeness, 0.285714, 'reaches two nodes at 1 and 1 hops, scaled by 2 of 7 reachable');

  const all = await ok('get_centrality', { ids: ['A1', 'S1'] });
  assert.deepStrictEqual(all.items.map(x => x.id), ['A1', 'S1']);
  assert.strictEqual(all.items[0].closeness, 0.190476, 'A3 at 2 hops, A2 at 1');
  assert.strictEqual(all.items[1].closeness, 0);
}));

test('get_centrality through all links has no middle node on the A chain', withEnabled(async () => {
  await network();
  const r = await ok('get_centrality', { scope: 'all', measures: ['betweenness'], ids: ['A2', 'B2'] });
  const byId = Object.fromEntries(r.items.map(x => [x.id, x.betweenness]));
  // A1-A3 is now a direct link, so A2 is no longer between them
  assert.strictEqual(byId.A2, 0);
  assert.strictEqual(byId.B2, 0.047619);
  assert.deepStrictEqual(Object.keys(r.items[0]), ['id', 'cluster', 'betweenness']);
}));

test('get_centrality keeps its measures and sort to what is asked, and checks its limit', withEnabled(async () => {
  await network();
  // The schema's floor is 10 and this network has 8 connected nodes, so the refusal of the
  // heavy measures is not reached here; the floor itself is refused by the schema
  assert.match(await failure('get_centrality', { maxNodes: 5 }), /"maxNodes" must be at least 10/);
  const light = await ok('get_centrality', { measures: ['degree'], sortBy: 'degree', top: 2 });
  assert.deepStrictEqual(light.items.map(x => Object.keys(x).sort()), [['cluster', 'degree', 'id'], ['cluster', 'degree', 'id']]);
  assert.match(await failure('get_centrality', { measures: ['degree'], sortBy: 'closeness' }), /sortBy closeness is not among measures/);
}));

// ---------------------------------------------------------------------------------------------
// get_tree

test('get_tree returns the tree that is there, and does not compute one when asked not to', withEnabled(async () => {
  await network();
  const none = await ok('get_tree', { compute: 'never' });
  assert.deepStrictEqual(none, { newick: null, leaves: 0, computed: false, note: 'No tree has been computed.' });

  self.temp.tree = { toNewick: () => '((A1:0.1,A2:0.1):0.2,A3:0.3);' };
  const kept = await ok('get_tree', { compute: 'if-missing' });
  assert.deepStrictEqual(kept, { newick: '((A1:0.1,A2:0.1):0.2,A3:0.3);', leaves: 3, computed: false });
  assert.strictEqual(kept.warning, undefined);

  // A tree held as text (as loaded from a Newick file) is returned as it is
  self.temp.tree = '(A:1,B:2);';
  assert.strictEqual((await ok('get_tree', { compute: 'never' })).newick, '(A:1,B:2);');
}));

// The tree tools that build a tree (compute "always", or "if-missing" with no tree) run
// the neighbour-joining worker and then load the patristic library bundle over the
// network, which Node cannot do here, so they are not tested in this file.

// ---------------------------------------------------------------------------------------------
// The query tools' argument checks (schema, from the call path)

test('query tools refuse an ID or list of the wrong type, before they run', withEnabled(async () => {
  await network();
  assert.match(await failure('get_cluster', { id: 1.5 }), /must be a whole number/);
  assert.match(await failure('get_cluster', { id: 'one' }), /must be a number/);
  assert.match(await failure('get_neighbors', { ids: [] }), /must have at least/);
}));
