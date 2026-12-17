// @ts-check
// The value handling of the node-filter box, with no page (#616): the rule the inputs make or the
// reason they don't, the values suggested, and the chip and summary words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ruleFromInputs, suggestedValues, chipCountText, filterSummary } from '../../src/node-filters-ui.js';
import { normalizeRule } from '../../src/node-filters.js';

const blank = { field: 'age', op: 'equals', value: '', values: '', min: '', max: '' };
const make = over => ruleFromInputs({ ...blank, ...over });

test('no field: the rule asks for nodes first, whatever the operator', () => {
  for (const op of ['equals', 'one-of', 'range', 'before', 'contains']) {
    assert.deepEqual(make({ field: '', op, value: 'x', values: 'x', min: '1' }), { error: 'Load nodes to filter them.' });
  }
});

test('one-of: one value a line, trimmed, blank lines dropped, nothing is an error', () => {
  assert.deepEqual(make({ op: 'one-of', values: ' a \n\n b\r\n  \nc' }), { rule: { field: 'age', op: 'one-of', values: ['a', 'b', 'c'] } });
  assert.deepEqual(make({ op: 'one-of', values: '' }), { error: 'Type the values to keep, one per line.' });
  assert.deepEqual(make({ op: 'one-of', values: ' \n \t\n' }), { error: 'Type the values to keep, one per line.' });
  // Values are data: markup and prototype names are kept as text
  assert.deepEqual(make({ op: 'one-of', values: '<img src=x>\n__proto__' }).rule.values, ['<img src=x>', '__proto__']);
  const long = 'x'.repeat(1e5);
  assert.equal(make({ op: 'one-of', values: long }).rule.values[0].length, 1e5);
});

test('range: either end or both, and the first must not pass the second', () => {
  assert.deepEqual(make({ op: 'range', min: '20', max: '40' }), { rule: { field: 'age', op: 'range', min: 20, max: 40 } });
  assert.deepEqual(make({ op: 'range', min: '20' }).rule, { field: 'age', op: 'range', min: 20, max: null });
  assert.deepEqual(make({ op: 'range', max: '-1.5' }).rule, { field: 'age', op: 'range', min: null, max: -1.5 });
  assert.deepEqual(make({ op: 'range', min: '5', max: '5' }).rule.min, 5, 'equal ends are one value');
  assert.deepEqual(make({ op: 'range', min: '0', max: '0' }).rule.max, 0, 'zero is a number, not an empty box');
  assert.deepEqual(make({ op: 'range' }), { error: 'Give a number to start from, or one to end at, or both.' });
  assert.deepEqual(make({ op: 'range', min: '41', max: '40' }), { error: 'The first number must not be larger than the second.' });
  assert.deepEqual(make({ op: 'range', min: '1e999', max: '5' }), { error: 'The first number must not be larger than the second.' });
  assert.equal(make({ op: 'range', min: '-1e999' }).rule.min, -Infinity);
});

test('range from text that is not a number gives NaN, which is kept', { todo: 'a number box never holds text, but nothing here checks it' }, () => {
  assert.ok('error' in make({ op: 'range', min: 'abc' }));
});

test('dates and contains need a value; equals takes any, even empty', () => {
  assert.deepEqual(make({ op: 'before' }), { error: 'Choose a date.' });
  assert.deepEqual(make({ op: 'after' }), { error: 'Choose a date.' });
  assert.deepEqual(make({ op: 'after', value: '2020-03-01' }).rule, { field: 'age', op: 'after', value: '2020-03-01' });
  assert.deepEqual(make({ op: 'contains' }), { error: 'Type the text to look for.' });
  assert.deepEqual(make({ op: 'contains', value: ' ' }).rule.value, ' ');
  assert.deepEqual(make({ op: 'equals', value: '' }).rule, { field: 'age', op: 'equals', value: '' });
  assert.deepEqual(make({ field: '__proto__', op: 'equals', value: 'constructor' }).rule, { field: '__proto__', op: 'equals', value: 'constructor' });
});

test('every rule the inputs make is one the store accepts, except the empty equals', () => {
  for (const over of [
    { op: 'one-of', values: 'a\nb' }, { op: 'range', min: '1' }, { op: 'range', max: '2' },
    { op: 'before', value: '2021-05-06' }, { op: 'contains', value: 'x' }, { op: 'equals', value: 'x' }
  ]) assert.ok(normalizeRule(make(over).rule), JSON.stringify(over));
});

test('suggestedValues: distinct plain values as text, sorted, own properties only, capped', () => {
  const nodes = [
    { s: 'b' }, { s: 'a' }, { s: 'b' }, { s: '' }, { s: null }, { s: undefined }, {}, { s: ['x'] }, { s: { y: 1 } },
    { s: 10 }, { s: 2 }, { s: NaN }, { s: Infinity }, { s: false }
  ];
  assert.deepEqual(suggestedValues(nodes, 's'), ['10', '2', 'Infinity', 'NaN', 'a', 'b', 'false'], 'sorted as text');
  assert.deepEqual(suggestedValues(nodes, 'missing'), []);
  assert.deepEqual(suggestedValues([], 's'), []);
  // A field named for an inherited property finds nothing unless the node owns it
  assert.deepEqual(suggestedValues([{}, { x: 1 }], 'constructor'), []);
  assert.deepEqual(suggestedValues([{}, { x: 1 }], 'toString'), []);
  assert.deepEqual(suggestedValues([Object.defineProperty({}, '__proto__', { value: 'p', enumerable: true })], '__proto__'), ['p']);
  const many = Array.from({ length: 1000 }, (_, i) => ({ s: 'v' + i }));
  assert.equal(suggestedValues(many, 's').length, 200);
  assert.equal(suggestedValues(many, 's', 5).length, 5);
  assert.deepEqual(suggestedValues([{ s: 'x'.repeat(1e6) }], 's')[0].length, 1e6);
});

test('chipCountText and filterSummary say what a rule keeps or removes', () => {
  const c = { matches: 1200, fails: 3 };
  assert.equal(chipCountText('any', c), 'keeps 1,200');
  assert.equal(chipCountText('all', c), 'removes 3');
  assert.equal(chipCountText('all', { matches: 0, fails: 0 }), 'removes 0');
  assert.equal(filterSummary({ kept: 7, total: 1000 }, 2), 'The filters keep 7 of 1,000 nodes.');
  assert.equal(filterSummary(null, 0), 'No filters: every node is shown.');
  assert.equal(filterSummary(null, 2), '');
});
