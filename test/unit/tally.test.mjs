// Unit tests for src/tally.js: the counting behind the Aggregation view (#553). The items counted
// by a column and a row variable, the natural and arranged order of the columns, the totals, and
// the cell text of the Show menu. The view passes MT.valueLabel in; most tests use a small
// stand-in, and one checks the real one agrees.
// Run with: npm test
import test from 'node:test';
import assert from 'node:assert';
import { createMT } from '../../src/common.js';
import { NONE, naturalOrder, tally, rowTotal, footerRow, cellText } from '../../src/tally.js';
import { upgradeAggregation } from '../../src/session-upgrades.js';

const label = v => v === undefined || v === null || v === '' || v === 'null' || v === 'undefined' ? '(Empty)' : '' + v;

const people = [
  { c: 'A', s: '2' }, { c: 'A', s: '10' }, { c: 'A', s: '2' },
  { c: 'B', s: '2' }, { c: 'B', s: '1' }, { c: 'C', s: '10' }
];

test('two variables: a row per row value, a field per column value, in natural order', () => {
  const t = tally(people, 's', 'c', label);
  assert.deepStrictEqual(t.xValues, ['1', '2', '10']);
  assert.deepStrictEqual(t.fields, ['v0', 'v1', 'v2']);
  assert.deepStrictEqual(t.rows, [
    { col: 'A', v0: 0, v1: 2, v2: 1 },
    { col: 'B', v0: 1, v1: 1, v2: 0 },
    { col: 'C', v0: 0, v1: 0, v2: 1 }
  ]);
  assert.strictEqual(t.total, 6);
  assert.strictEqual(t.column.get('10'), 'v2');
});

test('column None: one field, n, and a row per row value', () => {
  const t = tally(people, NONE, 'c', label);
  assert.deepStrictEqual(t.xValues, ['']);
  assert.deepStrictEqual(t.fields, ['n']);
  assert.deepStrictEqual(t.rows, [{ col: 'A', n: 3 }, { col: 'B', n: 2 }, { col: 'C', n: 1 }]);
});

test('row None: a single row labelled All', () => {
  const t = tally(people, 's', NONE, label);
  assert.deepStrictEqual(t.rows, [{ col: 'All', v0: 1, v1: 3, v2: 2 }]);
});

test('both None: one row, All, with every item in the field n', () => {
  const t = tally(people, NONE, NONE, label);
  assert.deepStrictEqual(t.rows, [{ col: 'All', n: 6 }]);
  assert.deepStrictEqual(t.fields, ['n']);
  assert.strictEqual(t.total, 6);
});

test('no items: no rows, and (with a column variable) no fields', () => {
  const t = tally([], 's', 'c', label);
  assert.deepStrictEqual(t.rows, []);
  assert.deepStrictEqual(t.fields, []);
  assert.strictEqual(t.total, 0);
  assert.deepStrictEqual(tally([], NONE, NONE, label).rows, []);
});

test('natural order: numbers as strings sort by value, empty values last', () => {
  const items = ['10', '2', '', '1', undefined, 'b', 'a', null].map(s => ({ s }));
  const t = tally(items, 's', NONE, label);
  // String(undefined), String(null) are 'undefined' and 'null', which label as empty too
  assert.deepStrictEqual(t.xValues, ['1', '2', '10', 'a', 'b', '', 'null', 'undefined']);
  assert.deepStrictEqual(naturalOrder(label)('2', '10') < 0, true);
  assert.strictEqual(naturalOrder(label)('', 'z') > 0, true);
});

test('empty values of the row variable are labelled (Empty) and last', () => {
  const t = tally([{ c: '', s: 'x' }, { c: 'b', s: 'x' }, { c: undefined, s: 'x' }, { c: NaN, s: 'x' }], 's', 'c', label);
  assert.deepStrictEqual(t.rows.map(r => r.col), ['b', 'NaN', '(Empty)', '(Empty)']);
});

test('arranged order: removed values drop out, new ones go at the end, fields keep their names', () => {
  const natural = tally(people, 's', 'c', label);
  const arranged = tally(people, 's', 'c', label, ['10', '1', 'gone']);
  assert.deepStrictEqual(arranged.xValues, ['10', '1', '2']);
  // Field names follow natural order, so rearranging leaves them (and each count) in place
  assert.deepStrictEqual(arranged.fields, ['v2', 'v0', 'v1']);
  assert.deepStrictEqual(arranged.rows, natural.rows);
  assert.deepStrictEqual([...arranged.column], [...natural.column]);
});

test('arranged order is ignored with no column variable', () => {
  assert.deepStrictEqual(tally(people, NONE, 'c', label, ['x']).fields, ['n']);
});

test('representative items: the first of each row and of each column value', () => {
  const t = tally(people, 's', 'c', label);
  assert.strictEqual(t.rowItem.get(t.rows[1]), people[3]);
  assert.strictEqual(t.firstX.get('2'), people[0]);
  assert.strictEqual(t.firstX.get('10'), people[1]);
});

test('totals: a row across its fields, and the footer with the column sums', () => {
  const t = tally(people, 's', 'c', label);
  assert.deepStrictEqual(t.rows.map(r => rowTotal(r, t.fields)), [3, 2, 1]);
  assert.deepStrictEqual(footerRow(t.rows, t.fields, t.total), { col: 'Total', total: 6, v0: 1, v1: 3, v2: 2 });
  // Over a rearranged subset of the fields, only those are summed
  assert.strictEqual(rowTotal(t.rows[0], ['v2', 'v1']), 3);
  assert.deepStrictEqual(footerRow([], [], 0), { col: 'Total', total: 0 });
});

test('Show formats', () => {
  assert.strictEqual(cellText(12, 353, 'count'), 12);
  assert.strictEqual(cellText(12, 353, 'anything else'), 12);
  assert.strictEqual(cellText(12, 353, 'percent'), '3.4%');
  assert.strictEqual(cellText(12, 353, 'both'), '12 (3.4%)');
  assert.strictEqual(cellText(12, 353, 'percent-count'), '3.4% (12)');
  assert.strictEqual(cellText(1, 3, 'percent'), '33.3%');
  assert.strictEqual(cellText(3, 3, 'both'), '3 (100.0%)');
});

test('Show formats with a total of 0 give 0.0%, not NaN', () => {
  assert.strictEqual(cellText(0, 0, 'percent'), '0.0%');
  assert.strictEqual(cellText(0, 0, 'both'), '0 (0.0%)');
  assert.strictEqual(cellText(0, 0, 'percent-count'), '0.0% (0)');
  assert.strictEqual(cellText(0, 0, 'count'), 0);
});

test('the real MT.valueLabel gives the same tallies as the stand-in', () => {
  const stub = () => new Proxy(function () {}, {
    get: (t, k) => k === Symbol.toPrimitive ? () => '' : stub(),
    apply: () => stub(),
    construct: () => stub()
  });
  globalThis.document = stub();
  const env = { temp: null, session: null };
  const MT = createMT(env);
  const items = ['b', '', undefined, null, 'null', 'undefined', NaN, 3].map(s => ({ s, c: s }));
  assert.deepStrictEqual(tally(items, 's', 'c', MT.valueLabel), tally(items, 's', 'c', label));
  assert.strictEqual(MT.valueLabel(undefined), '(Empty)');
});

test('an old session’s Aggregation views reopen counting the nodes by cluster, each copy its own', () => {
  const widgets = { 'node-color-variable': 'cluster' };
  const layout = { type: 'row', content: [{ type: 'network' }, { type: 'stack', content: [{ type: 'aggregation' }, { type: 'aggregation', instance: 3 }] }] };
  assert.strictEqual(upgradeAggregation(widgets, layout), true);
  assert.deepStrictEqual(widgets, {
    'node-color-variable': 'cluster',
    'aggregation-data': 'nodes', 'aggregation-column-variable': NONE, 'aggregation-row-variable': 'cluster',
    'aggregation-data@3': 'nodes', 'aggregation-column-variable@3': NONE, 'aggregation-row-variable@3': 'cluster'
  });
});

test('a session saved with the Aggregation’s own settings, or with only a Crosstab, is left as it is', () => {
  const saved = { 'aggregation-show': 'count', 'aggregation-column-variable': 'lineage' };
  assert.strictEqual(upgradeAggregation(saved, { type: 'aggregation' }), false);
  assert.deepStrictEqual(saved, { 'aggregation-show': 'count', 'aggregation-column-variable': 'lineage' });
  const crosstab = {};
  assert.strictEqual(upgradeAggregation(crosstab, { type: 'crosstab' }), false);
  assert.deepStrictEqual(crosstab, {});
});

test('a hostile layout upgrades only plain items, and names settings only by whole copy numbers', () => {
  const widgets = {};
  const layout = { type: 'row', content: [null, 'aggregation', { type: 'aggregation', instance: '2; x' }, { type: 'aggregation', instance: 1e9 }, { content: 'aggregation' }] };
  assert.strictEqual(upgradeAggregation(widgets, layout), true);
  assert.deepStrictEqual(Object.keys(widgets).sort(), ['aggregation-column-variable', 'aggregation-data', 'aggregation-row-variable']);
  assert.strictEqual(upgradeAggregation(null, layout), false);
  assert.strictEqual(upgradeAggregation({}, null), false);
});
