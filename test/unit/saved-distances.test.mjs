// Saved sessions keep computed distances as one compact triangle per metric, not as a link
// object per pair, so that a session of thousands of sequences can be saved and stashed (#414).
// These check the encoding, the graph's save and restore, the session's JSON, the check of a
// file's distances before anything is replaced, and the message when a session is too large.
// Run with: npm test
import test from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
import { MTGraph } from '../../src/graph.js';
import { MTSessionFormat as F } from '../../src/session-format.js';

const require = createRequire(import.meta.url);
const { loadApp } = require('../golden/harness.js');

// Every edge of a graph as [source, target, fields...], sorted, for comparing two graphs
const edges = (g, fields) => {
  const out = [];
  g.forEachEdge(e => {
    const f = g.getFlags(e);
    out.push([g.ids[g.source(e)], g.ids[g.target(e)], ...fields.map(field => g.getValue(e, field)), g.origins(e).join('|'), f]);
  });
  return out.map(x => JSON.stringify(x)).sort();
};
const visible = (g, field, threshold) => {
  const out = [];
  for (const e of g.computeVisible(field, threshold, false, () => true)) out.push(g.ids[g.source(e)] + '-' + g.ids[g.target(e)]);
  return out.sort();
};

// Four sequences' distances, with the values distances can take: NaN (no comparable sites),
// Infinity (saturated), over 1 (corrected), and 0
const IDS = ['a', 'b', 'c', 'd'];
const TN93 = Float32Array.from([0.01, NaN, Infinity, 1.75, 0, 0.0300000012]);
const SNPS = Float32Array.from([1, 2, 3, 4, 5, 6]);

test('a triangle of distances encodes to text and back exactly, NaN and Infinity too', () => {
  const tri = Float32Array.from([0, -0, 0.015, 1.5, NaN, Infinity, -Infinity, 3.4e38, 1e-45]);
  const text = MTGraph.encodeFloat32(tri);
  assert.match(text, /^[A-Za-z0-9+/]*={0,2}$/);
  const back = MTGraph.decodeFloat32(text);
  assert.ok(back instanceof Float32Array);
  assert.deepStrictEqual(Array.from(back), Array.from(tri));
  assert.ok(Object.is(back[1], -0));
  // Each length, for the padding
  for (let n = 0; n < 5; n++) assert.deepStrictEqual(Array.from(MTGraph.decodeFloat32(MTGraph.encodeFloat32(tri.subarray(0, n)))), Array.from(tri.subarray(0, n)));
  // Bigger than one chunk of the fallback encoder
  const big = Float32Array.from({ length: 100003 }, (_, i) => i / 7);
  assert.deepStrictEqual(MTGraph.decodeFloat32(MTGraph.encodeFloat32(big)), big);
});

test('a graph with no computed distances saves none', () => {
  const g = new MTGraph();
  g.addLink({ source: 'a', target: 'b', tn93: 0.1 });
  assert.strictEqual(g.saveDistances(), null);
});

test('a graph saves its computed distances and restores them to the same links', () => {
  const g = new MTGraph();
  IDS.forEach(id => g.node(id));
  g.setDistances(IDS, TN93, 'tn93', 'Genetic Distance');
  g.setDistances(IDS, SNPS, 'snps', 'Genetic Distance');
  // A link from a file over a computed pair, with its own value, and one off the triangle
  g.addLink({ source: 'a', target: 'c', tn93: 0.2, origin: ['links.csv'] });
  g.addLink({ source: 'a', target: 'z', tn93: 0.04, origin: ['links.csv'] });
  // A computed pair flagged as a nearest neighbor
  g.setFlag(g.edgeBetween(g.index.get('b'), g.index.get('d')), MTGraph.NN, true);
  const saved = JSON.parse(JSON.stringify(g.saveDistances()));
  assert.deepStrictEqual(saved.ids, IDS);
  assert.deepStrictEqual(saved.origin, ['Genetic Distance']);
  assert.deepStrictEqual(Object.keys(saved.fields), ['tn93', 'snps']);

  // Restored as a session is: nodes, then the distances, then the explicit links
  const h = new MTGraph();
  IDS.forEach(id => h.node(id));
  h.restoreDistances(saved);
  for (let e = 0; e < g.m; e++) h.addLink(g.link(e));
  assert.deepStrictEqual(edges(h, ['tn93', 'snps']), edges(g, ['tn93', 'snps']));
  assert.strictEqual(h.edgeCount, g.edgeCount);
  // The same links at each threshold, a raised one too
  for (const t of [0, 0.02, 0.05, 1, 2, Infinity]) assert.deepStrictEqual(visible(h, 'tn93', t), visible(g, 'tn93', t));
  // The file's value over the computed one stays
  assert.strictEqual(h.getValue(h.edgeBetween(h.index.get('a'), h.index.get('c')), 'tn93'), 0.2);
});

// An app whose session data is what the page makes (session.data.links a view of the graph)
function app() {
  const a = loadApp({ 'link-sort-variable': 'tn93', 'link-threshold': 0.02 });
  a.ctx.session.data = a.MT.dataSkeleton();
  return a;
}

function bigSession(n) {
  const a = app();
  const ids = Array.from({ length: n }, (_, i) => 'seq' + i);
  a.MT.session.addNodes(ids.map(id => ({ _id: id, seq: 'ACGT', origin: ['Genetic Distance'] })));
  a.MT.session.addLinkField('tn93');
  const tri = Float32Array.from({ length: n * (n - 1) / 2 }, (_, k) => (k % 97) / 1000);
  a.session.data.graph.setDistances(ids, tri, 'tn93', 'Genetic Distance');
  a.MT.session.addLinks([{ source: 'seq0', target: 'seq1', tn93: 0.5, origin: ['links.csv'] }, { source: 'seq0', target: 'other', tn93: 0.001, origin: ['links.csv'] }]);
  return a;
}

test('a session saves its links from files and the computed distances compactly, and reopens the same', async () => {
  const a = bigSession(300);
  const text = await a.MT.sessionJSON();
  const saved = JSON.parse(text);
  // 44,850 computed pairs, but only the two links from files are link objects
  assert.strictEqual(saved.data.links.length, 2);
  assert.ok(saved.data.distances);
  assert.deepStrictEqual(F.validate(Object.assign({ formatVersion: F.CURRENT_VERSION }, saved)), { ok: true, version: F.CURRENT_VERSION });
  // About 4 bytes a pair, as base64, rather than about 160 as link objects
  assert.ok(text.length < 300 * 299 / 2 * 8, 'the session is ' + text.length + ' characters');
  // The in-page view of the links is unchanged: every link
  assert.strictEqual(a.session.data.links.length, a.session.data.graph.edgeCount);

  const b = app();
  b.MT.session.restoreData(saved.data);
  const g = a.session.data.graph, h = b.session.data.graph;
  assert.strictEqual(h.edgeCount, g.edgeCount);
  assert.deepStrictEqual(edges(h, ['tn93']), edges(g, ['tn93']));
  for (const t of [0.001, 0.02, 0.05, 0.5]) assert.deepStrictEqual(visible(h, 'tn93', t), visible(g, 'tn93', t));
  // Saving it again gives the same data (visibility as the threshold left it in both)
  const again = JSON.parse(await b.MT.sessionJSON()).data;
  const first = JSON.parse(await a.MT.sessionJSON()).data;
  Object.keys(first).forEach(key => assert.deepStrictEqual(again[key], first[key], key));
});

test('the check refuses distances a session file gets wrong, before anything is replaced', () => {
  const good = () => ({
    formatVersion: 2,
    data: { nodes: [], links: [], distances: { ids: ['a', 'b', 'c'], origin: ['Genetic Distance'], fields: { tn93: MTGraph.encodeFloat32(Float32Array.from([0.1, 0.2, 0.3])) }, flags: [2, 1] } }
  });
  assert.strictEqual(F.validate(good()).ok, true);
  const bad = [
    s => { s.data.distances = []; },
    s => { s.data.distances.ids = 'abc'; },
    s => { s.data.distances.ids = ['a', 'b', 'a']; },
    s => { s.data.distances.ids = ['a', 'b', 3]; },
    s => { s.data.distances.fields = {}; },
    s => { s.data.distances.fields.tn93 = MTGraph.encodeFloat32(Float32Array.from([0.1, 0.2])); },
    s => { s.data.distances.fields.tn93 = '!!!!' + s.data.distances.fields.tn93.slice(4); },
    s => { s.data.distances.fields.tn93 = 5; },
    s => { s.data.distances.fields.source = s.data.distances.fields.tn93; },
    s => { s.data.distances.origin = 'Genetic Distance'; },
    s => { s.data.distances.flags = [3, 1]; },
    s => { s.data.distances.flags = [0]; },
    s => { s.data.distances.flags = [0, 'x']; }
  ];
  bad.forEach((spoil, i) => {
    const s = good();
    spoil(s);
    const r = F.validate(s);
    assert.strictEqual(r.ok, false, 'case ' + i);
    assert.match(r.error, /distances/);
  });
});

test('sessions saved before the compact distances still open, with every link they listed', () => {
  // A version 1 file: every pair is a link object
  const old = {
    formatVersion: 1,
    data: {
      nodes: [{ _id: 'a' }, { _id: 'b' }, { _id: 'c' }],
      links: [
        { source: 'b', target: 'a', tn93: 0.01, origin: ['Genetic Distance'], visible: true },
        { source: 'c', target: 'a', tn93: 0.2, origin: ['Genetic Distance'], visible: false },
        { source: 'c', target: 'b', tn93: 0.03, origin: ['Genetic Distance'], visible: false }
      ],
      linkFields: ['tn93']
    }
  };
  assert.deepStrictEqual(F.validate(old), { ok: true, version: 1 });
  const b = app();
  b.MT.session.restoreData(old.data);
  assert.strictEqual(b.session.data.graph.edgeCount, 3);
  assert.deepStrictEqual(visible(b.session.data.graph, 'tn93', 0.05), ['b-a', 'c-b']);
});

test('a session too large to save says so, rather than failing obscurely', async () => {
  const a = app();
  a.ctx.session.toJSON = () => { throw new RangeError('Invalid string length'); };
  await assert.rejects(() => a.MT.sessionJSON(), error => error.tooLarge === true && /too large/.test(error.message));
  // Other errors are left as they are
  a.ctx.session.toJSON = () => { throw new TypeError('something else'); };
  await assert.rejects(() => a.MT.sessionJSON(), TypeError);
});

test('browsers without Uint8Array base64 encode and decode the same text', () => {
  const tri = Float32Array.from({ length: 70001 }, (_, i) => (i % 13 === 0 ? NaN : i / 3));
  const text = MTGraph.encodeFloat32(tri.slice());
  const to = Uint8Array.prototype.toBase64, from = Uint8Array.fromBase64;
  delete Uint8Array.prototype.toBase64;
  delete Uint8Array.fromBase64;
  try {
    // (A fresh copy: each triangle's text is kept once made)
    assert.strictEqual(MTGraph.encodeFloat32(tri.slice()), text);
    assert.deepStrictEqual(MTGraph.decodeFloat32(text), tri);
  } finally {
    Uint8Array.prototype.toBase64 = to;
    Uint8Array.fromBase64 = from;
  }
});
