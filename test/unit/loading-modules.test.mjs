// Unit tests for the modules split out of src/loading.js (#667): the session upgrades
// (session-upgrades.js), the sequence length checks (sequences.js), the field kinds
// (field-kinds.js) and finding the location fields (locations.js), and that installLoading still
// puts every name it did on MT.
// Run with: npm test
import test from 'node:test';
import assert from 'node:assert';
import { createMT } from '../../src/common.js';
import { keepBrushedDates, safeWidgets, upgradeStyleWidgets, upgradeAggregation } from '../../src/session-upgrades.js';
import { fitToReference, lengthWarnings } from '../../src/sequences.js';
import { categoricalFields, numericFields } from '../../src/field-kinds.js';
import { detectLocationFields, looksLikeLocation } from '../../src/locations.js';

// createMT installs the views, which read document; a stand-in that accepts any use is enough here
// (as test/golden/harness.js does)
const stub = () => new Proxy(function () {}, {
  get: (t, k) => k === Symbol.toPrimitive ? () => '' : stub(),
  apply: () => stub(),
  construct: () => stub()
});
globalThis.document ??= stub();

test('installLoading still puts all of loading\'s names on MT (#667)', () => {
  const MT = createMT({ temp: null, session: null });
  const names = ['processSVG', 'processJSON', 'applySession', 'recomputeDistances', 'safeWidgets', 'applyStyle',
    'applyHIVTrace', 'applyGHOST', 'parseFASTA', 'parseCSVMatrix', 'r01', 'generatedFileChars', 'maxGeneratedSequences',
    'generatedSeedLength', 'generatedSubstitutionRate', 'generateSeqs', 'fitToReference', 'lengthWarnings',
    'alignSequences', 'align', 'getMapData', 'categoricalFields', 'numericFields', 'isDate', 'dateColumn', 'dateFields',
    'reportDateColumns', 'geoJSONUpload', 'locationKinds', 'looksLikeLocation', 'detectLocationFields',
    'pickLocationFields', 'placeFinders', 'getPostcodes', 'locateNodes', 'jitterer', 'demoURL', 'demoAvailable',
    'updateDemoButtons', 'loadDemo'];
  for (const name of names) assert.notStrictEqual(MT[name], undefined, name);
  assert.strictEqual(MT.fitToReference, fitToReference);
  assert.strictEqual(MT.safeWidgets, safeWidgets);
});

test('safeWidgets keeps own keys and drops the ones that would reach the prototype (#403)', () => {
  const hostile = JSON.parse('{"a": 1, "__proto__": {"polluted": true}, "constructor": 2, "prototype": 3}');
  const out = safeWidgets(hostile);
  assert.deepStrictEqual(Object.keys(out), ['a']);
  assert.strictEqual(/** @type {any} */ ({}).polluted, undefined);
  assert.deepStrictEqual(safeWidgets(null), {});
  assert.deepStrictEqual(safeWidgets('text'), {});
});

test('upgradeStyleWidgets turns the old pruning and tree settings into the new ones (#236)', () => {
  const on = { 'link-show-nn': 'true', 'tree-layout-circular': true, 'tree-mode-smooth': 'true' };
  upgradeStyleWidgets(on);
  assert.deepStrictEqual(on, { 'link-prune': 'mst', 'tree-layout-circular': true, 'tree-mode-smooth': 'true', 'tree-layout': 'circular', 'tree-mode': 'smooth' });
  const off = { 'link-show-nn': false, 'link-prune': 'nn', 'tree-layout': 'vertical', 'tree-layout-circular': true };
  upgradeStyleWidgets(off);
  assert.deepStrictEqual(off, { 'link-prune': 'nn', 'tree-layout': 'vertical', 'tree-layout-circular': true });
  const none = { 'link-show-nn': 0 };
  upgradeStyleWidgets(none);
  assert.deepStrictEqual(none, { 'link-prune': 'none' });
  assert.doesNotThrow(() => upgradeStyleWidgets(undefined));
});

test('upgradeAggregation gives each old Aggregation copy its cluster counts (#553)', () => {
  const widgets = {};
  const layout = { content: [{ type: 'aggregation' }, { content: [{ type: 'aggregation', instance: 2 }, { type: 'aggregation', instance: 1e9 }] }] };
  assert.strictEqual(upgradeAggregation(widgets, layout), true);
  assert.strictEqual(widgets['aggregation-row-variable'], 'cluster');
  assert.strictEqual(widgets['aggregation-row-variable@2'], 'cluster');
  assert.strictEqual(Object.keys(widgets).length, 6);
  assert.strictEqual(upgradeAggregation({ 'aggregation-show': 'count' }, layout), false);
});

const brushed = (timeEnd, extra = {}) => ({
  style: { widgets: { 'timeline-date-field': 'date', 'node-timeline-variable': 'None', ...extra } },
  state: { timeEnd },
  data: { nodeFields: ['date'] },
  network: { allPinned: true, nodes: [{ id: 'a', x: 1 }] }
});
const parseDate = v => v ? new Date(v) : null;
const times = () => [Date.parse('2020-01-01'), Date.parse('2020-06-01')];

test('keepBrushedDates puts the timeline where an old epi curve brush hid nodes (#366)', () => {
  const session = brushed('2020-03-01');
  keepBrushedDates(session, parseDate, times);
  assert.strictEqual(session.style.widgets['node-timeline-variable'], 'date');
  assert.strictEqual(session.network.timelinePinned, true);
  assert.deepStrictEqual(session.network.timelineNodes, [{ id: 'a', x: 1 }]);
  assert.notStrictEqual(session.network.timelineNodes[0], session.network.nodes[0]);
});

test('keepBrushedDates turns the timeline off when the brush hid nothing, and leaves a chosen one (#366)', () => {
  const none = brushed('2021-01-01');
  keepBrushedDates(none, parseDate, times);
  assert.strictEqual(none.style.widgets['timeline-date-field'], 'None');
  assert.strictEqual(none.network.timelineNodes, undefined);
  const chosen = brushed('2020-03-01', { 'node-timeline-variable': 'other' });
  keepBrushedDates(chosen, parseDate, times);
  assert.strictEqual(chosen.style.widgets['timeline-date-field'], 'date');
  assert.strictEqual(chosen.style.widgets['node-timeline-variable'], 'other');
});

test('lengthWarnings says what was cut and padded, and when unaligned lengths differ (#302)', () => {
  assert.deepStrictEqual(lengthWarnings(null, null), []);
  const fit = fitToReference([{ _seq: 'ACGTACGT' }, { _seq: 'AC' }, { _seq: 'ACGT' }], 4);
  assert.deepStrictEqual([fit.truncated, fit.padded], [1, 1]);
  const warnings = lengthWarnings(fit);
  assert.strictEqual(warnings.length, 2);
  assert.match(warnings[0], /^1 sequence extended past/);
  assert.match(warnings[1], /its end was filled/);
  assert.deepStrictEqual(lengthWarnings(null, [5, 5, 5]), []);
  // A long list must not overflow the stack (#302)
  const lengths = Array.from({ length: 300000 }, (_, i) => 100 + (i % 7));
  assert.match(lengthWarnings(null, lengths)[0], /\(100 to 106\)/);
});

test('categoricalFields and numericFields leave out MicrobeTrace\'s own fields and cluster IDs', () => {
  const items = [
    { _id: 'a', group: 'x', age: 30, cluster: 1, origin: 'f', n: '1' },
    { _id: 'b', group: 'y', age: 41, cluster: 2, origin: 'g', n: '1' },
    { _id: 'c', group: 'x', age: 52, cluster: 3, origin: 'g', n: '1' }
  ];
  const fields = ['_id', 'group', 'age', 'cluster', 'origin', 'n', '_private'];
  assert.deepStrictEqual(categoricalFields(items, fields), ['group']);
  assert.deepStrictEqual(numericFields(items, fields), ['age']);
});

test('detectLocationFields finds places by name and by their values (#425, #521)', () => {
  const nodes = [{ Lat: '42.3', Longitude: '-71.1', zip: '02139', City: 'Boston', ST: 'MA' }];
  assert.deepStrictEqual(detectLocationFields(['Lat', 'Longitude', 'zip', 'City', 'ST'], nodes),
    { lat: 'Lat', lon: 'Longitude', zipcode: 'zip', city: 'City', state: 'ST' });
  // A "zip" of text is not a ZIP code, and latitude alone is dropped
  assert.deepStrictEqual(detectLocationFields(['zip', 'lat'], [{ zip: 'north', lat: '10' }]), {});
  // A postcode with no country, that looks like ZIP codes, is taken for them
  assert.deepStrictEqual(detectLocationFields(['Postal Code'], [{ 'Postal Code': '12345' }]), { zipcode: 'Postal Code' });
  assert.deepStrictEqual(detectLocationFields(['postcode', 'country'], [{ postcode: '12345', country: 'DE' }]), { postcode: 'postcode', country: 'country' });
  assert.strictEqual(looksLikeLocation('lat', [{ y: '95' }], 'y'), false);
  assert.strictEqual(looksLikeLocation('country', [], 'anything'), true);
});
