// The transform behind File > Share Without Identifiers (#458): pseudonyms that are random, the
// same everywhere, and leave no original ID in what is shared; dates cut to a month or year;
// columns left out; the live session untouched. Run with: npm test
import test from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
import { createSharer, keyRows, layoutShape } from '../../src/pseudonymise.js';

const require = createRequire(import.meta.url);
const { loadApp } = require('../golden/harness.js');

// IDs with the values a hostile file can hold
const IDS = ['patient-Anna', '__proto__', '=cmd|calc', '<script src=x>alert(1)</script>', 'constructor', 'S4'];

function build() {
  const a = loadApp({ 'link-sort-variable': 'tn93', 'link-threshold': 0.5 });
  a.ctx.session.data = a.MT.dataSkeleton();
  a.MT.session.addNodes(IDS.map((id, i) => ({ _id: id, label: id, seq: 'ACGT', name: 'Smith' + i, onset: ['2020-03-14', '03/21/2020', '2021-12-01', 'unknown', '', '2019'][i], origin: ['nodes.csv'] })));
  a.MT.session.addLinkField('tn93');
  a.session.data.graph.setDistances(IDS, Float32Array.from({ length: 15 }, (_, k) => k / 100), 'tn93', 'Genetic Distance');
  a.MT.session.addLinks([{ source: IDS[0], target: IDS[1], tn93: 0.5, note: IDS[2], origin: ['links.csv'] }]);
  const source = a.session.data.sources.add('nodes.csv');
  IDS.forEach((id, i) => source.add(id, { name: 'Smith' + i, onset: '2020-03-14', label: id }));
  a.session.data.nodeExclusions = [IDS[3]];
  a.session.network = { nodes: [], timelineNodes: [] };
  a.session.network.nodes = IDS.map(id => ({ _id: id, x: 1, y: 2, name: 'Smith' }));
  a.session.files = [{ name: 'f.csv', contents: IDS.join('\n') }];
  a.session.messages = [IDS[0]];
  return a;
}
const share = async (a, options) => {
  const saved = JSON.parse(await a.MT.sessionJSON());
  const sharer = createSharer(options, { nodes: saved.data.nodes, links: a.MT.getVisibleLinks() });
  return { saved, sharer, out: sharer.session(saved) };
};

test('every ID becomes one random pseudonym, in nodes, links, distances, sources and the rest', async () => {
  const a = build();
  const before = await a.MT.sessionJSON();
  const { sharer, out } = await share(a, { drop: ['name'], dates: { onset: 'month' } });
  const text = JSON.stringify(out);
  for (const id of IDS) assert.ok(!text.includes(JSON.stringify(id)), 'leaked ' + id);
  assert.ok(!text.includes('patient-Anna') && !text.includes('Smith') && !text.includes('alert(1)'));
  const key = new Map(sharer.key());
  assert.strictEqual(key.size, IDS.length);
  assert.strictEqual(new Set(key.values()).size, IDS.length);
  assert.deepStrictEqual(out.data.nodes.map(n => n._id), IDS.map(id => key.get(id)));
  assert.deepStrictEqual(out.data.distances.ids, IDS.map(id => key.get(id)));
  const l = out.data.links.find(x => x.tn93 === 0.5);
  assert.deepStrictEqual([l.source, l.target], [key.get(IDS[0]), key.get(IDS[1])]);
  // A column that copied the ID copies the pseudonym; so does an ID in another column
  assert.strictEqual(out.data.nodes[0].label, key.get(IDS[0]));
  assert.strictEqual(l.note, key.get(IDS[2]));
  assert.deepStrictEqual(out.data.nodeExclusions, [key.get(IDS[3])]);
  assert.deepStrictEqual(out.network.nodes.map(n => n._id), IDS.map(id => key.get(id)));
  assert.ok(out.data.nodeSources.sources[0].keys.every(k => [...key.values()].includes(k)));
  assert.deepStrictEqual(out.files, []);
  assert.deepStrictEqual(out.messages, []);
  // The live session is not touched
  assert.strictEqual(await a.MT.sessionJSON(), before);
  assert.strictEqual(a.session.data.nodes[0]._id, IDS[0]);
});

test('the shared session opens again, with the same links', async () => {
  const a = build();
  const { out, sharer } = await share(a, { drop: ['name'] });
  const b = loadApp({ 'link-sort-variable': 'tn93', 'link-threshold': 0.5 });
  b.ctx.session.data = b.MT.dataSkeleton();
  b.MT.session.restoreData(JSON.parse(JSON.stringify(out)).data);
  assert.strictEqual(b.session.data.nodes.length, IDS.length);
  assert.strictEqual(b.session.data.graph.edgeCount, a.session.data.graph.edgeCount);
  assert.ok(b.session.data.graph.index.has(new Map(sharer.key()).get(IDS[3])));
  assert.ok(!b.session.data.nodeFields.includes('name'));
});

test('pseudonyms are random: not the same twice, and never an ID already in the data', () => {
  const nodes = IDS.map(_id => ({ _id }));
  const one = createSharer({}, { nodes }).key().map(([, p]) => p);
  const two = createSharer({}, { nodes }).key().map(([, p]) => p);
  assert.notDeepStrictEqual(one, two);
  one.forEach(p => assert.match(p, /^P-[a-z2-9]{8}$/));
  // A random source that gives a name already taken is asked again
  let calls = 0;
  const source = bytes => { calls++; bytes.fill(calls <= 1 ? 0 : calls); return bytes; };
  const clash = createSharer({ random: source }, { nodes: [{ _id: 'P-aaaaaaaa' }, { _id: 'x' }] });
  const names = clash.key().map(([, p]) => p);
  assert.notStrictEqual(names[0], 'P-aaaaaaaa');
  assert.strictEqual(new Set(names).size, 2);
});

test('dates become a month or a year, what is not a date is left out, and empty stays empty', () => {
  const nodes = [{ _id: 'a', d: '2020-03-14' }, { _id: 'b', d: '21/03/2021' }, { _id: 'c', d: 'soon' }, { _id: 'd', d: '' }, { _id: 'e', d: 2019 }];
  const month = createSharer({ dates: { d: 'month' } }, { nodes });
  assert.deepStrictEqual(nodes.map(n => month.node(n).d), ['2020-03', '2021-03', '', '', '2019-01']);
  assert.strictEqual(month.stats.unreadableDates, 1);
  const year = createSharer({ dates: { d: 'year' } }, { nodes });
  assert.deepStrictEqual(nodes.map(n => year.node(n).d), ['2020', '2021', '', '', '2019']);
});

test('dropped columns go from rows and field lists, but the fields the app needs stay', () => {
  const nodes = [{ _id: 'a', secret: 1, keep: 2, index: 0 }];
  const s = createSharer({ drop: ['secret', '_id', 'index'] }, { nodes });
  assert.deepStrictEqual(Object.keys(s.node(nodes[0])), ['_id', 'keep', 'index']);
  const out = s.session({ formatVersion: 2, data: { nodes, links: [], nodeFields: ['_id', 'secret', 'keep'], linkFields: [] }, style: { widgets: { 'node-color-variable': 'secret', x: 'keep' }, nodeColorsTable: { v: 1 } } });
  assert.deepStrictEqual(out.data.nodeFields, ['_id', 'keep']);
  assert.strictEqual(out.style.widgets['node-color-variable'], 'None');
  assert.strictEqual(out.style.widgets.x, 'keep');
  assert.ok(!('nodeColorsTable' in out.style));
});

test('with pseudonyms off, IDs stay and there is no key; the key rows have two columns', () => {
  const nodes = [{ _id: 'a' }];
  const s = createSharer({ rename: false }, { nodes });
  assert.strictEqual(s.node(nodes[0])._id, 'a');
  assert.deepStrictEqual(s.key(), []);
  assert.deepStrictEqual(keyRows([['a', 'P-x']]), [{ original_id: 'a', pseudonym: 'P-x' }]);
});

// #598: the reference sequence, the layout, the timeline, the times and the network's extras
// can all hold an ID or a date, so none of them is copied as it was
test('no original ID is left anywhere in the shared session, nor the reference, the timeline or the times (#598)', async () => {
  const a = build();
  a.session.data.reference = 'ACGTTGCA' + IDS[0] + 'ACGT';
  a.session.layout = { type: 'stack', activeItemIndex: 0, content: [{ type: 'network', instance: 2, componentState: { selected: IDS[1] }, title: IDS[2] }, { type: 'row', content: [{ type: 'map' }, { type: 'nonsense', extra: IDS[3] }] }] };
  a.session.state = { timeStart: '2019-01-01', timeEnd: '2020-03-14', timeTarget: '2020-03-14', selected: IDS[4] };
  a.session.meta = { loadTime: 1, readyTime: 2, startTime: 3, anySequences: false, source: IDS[5] };
  a.session.network.pinnedBy = IDS[0];
  const source = a.session.data.sources.add('clinic-' + IDS[0] + '.csv');
  source.add(IDS[1], { name: 'x' });
  const { sharer, out } = await share(a, { drop: ['name'] });
  const text = JSON.stringify(out);
  for (const id of IDS) assert.ok(!text.includes(JSON.stringify(id)), 'leaked ' + id);
  assert.ok(!text.includes('ACGTTGCA'), 'the reference sequence is kept');
  assert.strictEqual(out.data.reference, '');
  assert.deepStrictEqual(out.layout, { type: 'stack', activeItemIndex: 0, content: [
    { type: 'network', instance: 2 },
    { type: 'row', content: [{ type: 'map' }, { type: 'nonsense' }] }
  ] });
  assert.strictEqual(out.state, undefined);
  assert.strictEqual(out.meta, undefined);
  assert.deepStrictEqual(Object.keys(out.network).sort(), ['allPinned', 'nodes', 'timelineNodes', 'timelinePinned']);
  assert.deepStrictEqual(out.data.nodeSources.sources.map(s => s.name), ['source 1', 'source 2']);
  assert.ok(!text.includes('clinic'), 'a source keeps its file name');
  assert.ok(!text.includes('timeEnd') && !text.includes('timeTarget') && !text.includes('timeStart'));
  assert.strictEqual(sharer.key().length, IDS.length);
});

test('a layout with no panes, or none at all, stays a layout the app can open (#598)', () => {
  assert.deepStrictEqual(layoutShape({ type: 'stack', content: [] }), { type: 'stack', content: [] });
  assert.strictEqual(layoutShape(undefined), undefined);
  // A container without its list of panes still gets one, as loadLayout expects
  assert.deepStrictEqual(layoutShape({ type: 'row' }), { type: 'row', content: [] });
});
