// The node filters' rules (#456): what each kind keeps, missing values,
// dates, lists, hostile field names, and what a saved session may hold.
import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateFilters, normalizeFilters, normalizeRule, compileRule, describeRule, MAX_RULES } from '../../src/node-filters.js';

const nodes = [
  { _id: 'a', state: 'Georgia', age: 30, date: '2020-03-01', tags: ['urgent', 'new'], note: 'Cough and Fever' },
  { _id: 'b', state: 'Texas', age: '45', date: '2020-04-15', tags: [], note: '' },
  { _id: 'c', state: 'georgia', age: 'unknown', date: '', note: null },
  { _id: 'd', age: 12.5, date: 'not a date' },
  { _id: 'e', state: 'Ohio', age: NaN, date: 20200501, tags: ['old'] }
];

const kept = filters => {
  const r = evaluateFilters(nodes, filters);
  return r ? nodes.filter((d, i) => r.pass[i]).map(d => d._id) : nodes.map(d => d._id);
};
const one = (rule, match = 'all') => kept({ match, rules: [rule] });

test('no rules filter nothing', () => {
  assert.equal(evaluateFilters(nodes, { match: 'all', rules: [] }), null);
  assert.equal(evaluateFilters(nodes, undefined), null);
  assert.equal(evaluateFilters(nodes, 'nonsense'), null);
});

test('equals compares as text, or as numbers when both are, and matches a list by its items', () => {
  assert.deepEqual(one({ field: 'state', op: 'equals', value: 'Georgia' }), ['a']);
  assert.deepEqual(one({ field: 'age', op: 'equals', value: '45.0' }), ['b']);
  assert.deepEqual(one({ field: 'age', op: 'equals', value: '30' }), ['a']);
  assert.deepEqual(one({ field: 'tags', op: 'equals', value: 'old' }), ['e']);
});

test('equals "" keeps the nodes with no value, and only them', () => {
  // (Missing, empty, null, NaN and an empty list are all no value)
  assert.deepEqual(one({ field: 'state', op: 'equals', value: '' }), ['d']);
  assert.deepEqual(one({ field: 'note', op: 'equals', value: '' }), ['b', 'c', 'd', 'e']);
  assert.deepEqual(one({ field: 'tags', op: 'equals', value: '' }), ['b', 'c', 'd']);
  assert.deepEqual(one({ field: 'age', op: 'equals', value: '' }), ['e']);
});

test('one of keeps a node whose value is any of the values', () => {
  assert.deepEqual(one({ field: 'state', op: 'one-of', values: ['Texas', 'Ohio', 'Nowhere'] }), ['b', 'e']);
  assert.deepEqual(one({ field: 'tags', op: 'one-of', values: ['new', 'old'] }), ['a', 'e']);
});

test('range is inclusive, takes one bound or both, and drops what is not a number', () => {
  assert.deepEqual(one({ field: 'age', op: 'range', min: 12.5, max: 30 }), ['a', 'd']);
  assert.deepEqual(one({ field: 'age', op: 'range', min: 31 }), ['b']);
  assert.deepEqual(one({ field: 'age', op: 'range', max: 12.5 }), ['d']);
});

test('before and after are inclusive, read the field as dates, and drop the undated', () => {
  assert.deepEqual(one({ field: 'date', op: 'before', value: '2020-03-01' }), ['a']);
  assert.deepEqual(one({ field: 'date', op: 'after', value: '2020-04-15' }), ['b', 'e']);
  assert.deepEqual(one({ field: 'date', op: 'after', value: '2019-01-01' }), ['a', 'b', 'e']);
});

test('dates written day first are read day first, as the timeline reads them', () => {
  const dmy = [{ _id: 'x', d: '25/12/2020' }, { _id: 'y', d: '02/03/2020' }];
  const r = evaluateFilters(dmy, { rules: [{ field: 'd', op: 'before', value: '2020-03-02' }] });
  // 02/03/2020 is the 2nd of March here, not the 3rd of February... so it is kept
  assert.deepEqual(Array.from(r.pass), [0, 1]);
  const r2 = evaluateFilters(dmy, { rules: [{ field: 'd', op: 'before', value: '2020-03-01' }] });
  assert.deepEqual(Array.from(r2.pass), [0, 0]);
});

test('contains ignores case and searches a list item by item', () => {
  assert.deepEqual(one({ field: 'state', op: 'contains', value: 'GEOR' }), ['a', 'c']);
  assert.deepEqual(one({ field: 'note', op: 'contains', value: 'fever' }), ['a']);
  assert.deepEqual(one({ field: 'tags', op: 'contains', value: 'urg' }), ['a']);
});

test('all keeps the nodes that pass every rule, any those that pass one, and each rule counts its own', () => {
  const rules = [{ field: 'state', op: 'contains', value: 'georgia' }, { field: 'age', op: 'range', min: 20 }];
  assert.deepEqual(kept({ match: 'all', rules }), ['a']);
  assert.deepEqual(kept({ match: 'any', rules }), ['a', 'b', 'c']);
  const r = evaluateFilters(nodes, { match: 'all', rules });
  assert.equal(r.kept, 1);
  assert.equal(r.total, 5);
  assert.deepEqual(r.counts, [{ fails: 3, matches: 2 }, { fails: 3, matches: 2 }]);
});

test('a field is read from the node itself, never from Object.prototype', () => {
  const hostile = [{ _id: 'p' }, JSON.parse('{"_id":"q","__proto__":"x","constructor":"y"}')];
  assert.deepEqual(Array.from(evaluateFilters(hostile, { rules: [{ field: '__proto__', op: 'equals', value: 'x' }] }).pass), [0, 1]);
  assert.deepEqual(Array.from(evaluateFilters(hostile, { rules: [{ field: 'constructor', op: 'contains', value: 'y' }] }).pass), [0, 1]);
  assert.deepEqual(Array.from(evaluateFilters(hostile, { rules: [{ field: 'toString', op: 'equals', value: '' }] }).pass), [1, 1]);
  assert.deepEqual(Array.from(evaluateFilters(hostile, { rules: [{ field: 'hasOwnProperty', op: 'contains', value: 'function' }] }).pass), [0, 0]);
});

test('what a saved session holds is checked: broken rules are dropped, and the rest kept as text', () => {
  const f = normalizeFilters({
    match: 'neither',
    rules: [
      null, 'x', [], { field: 'a' }, { field: 'a', op: 'eval' }, { field: 7, op: 'equals', value: 'x' },
      { field: 'a', op: 'equals', value: { toString: 'boom' } },
      { field: 'a', op: 'equals', value: 5 },
      { field: 'a', op: 'one-of', values: 'x' }, { field: 'a', op: 'one-of', values: [{}, null] },
      { field: 'a', op: 'one-of', values: ['x', 2, {}] },
      { field: 'a', op: 'range' }, { field: 'a', op: 'range', min: 'ten' }, { field: 'a', op: 'range', min: '10' },
      { field: 'a', op: 'before', value: 'whenever' }, { field: 'a', op: 'after', value: '2020-01-01' },
      { field: 'a', op: 'contains', value: '' }
    ]
  });
  assert.equal(f.match, 'all');
  assert.deepEqual(f.rules, [
    { field: 'a', op: 'equals', value: '5' },
    { field: 'a', op: 'one-of', values: ['x', '2'] },
    { field: 'a', op: 'range', min: 10, max: null },
    { field: 'a', op: 'after', value: '2020-01-01' }
  ]);
  assert.equal(normalizeFilters({ rules: Array(MAX_RULES + 10).fill({ field: 'a', op: 'equals', value: 'x' }) }).rules.length, MAX_RULES);
  assert.equal(normalizeRule(Object.create({ field: 'a', op: 'equals', value: 'x' })), null);
});

test('a rule compiles against no nodes', () => {
  assert.equal(compileRule({ field: 'd', op: 'after', value: '2020-01-01' })({ d: '2021-01-01' }), true);
});

test('each rule reads as words', () => {
  assert.equal(describeRule({ field: 'state', op: 'equals', value: 'GA' }), 'state is "GA"');
  assert.equal(describeRule({ field: 'state', op: 'equals', value: '' }), 'state is empty');
  assert.equal(describeRule({ field: 's', op: 'one-of', values: ['1', '2', '3', '4', '5', '6', '7'] }), 's is one of "1", "2", "3", "4", "5" and 2 more');
  assert.equal(describeRule({ field: 'age', op: 'range', min: 1, max: 2 }), 'age from 1 to 2');
  assert.equal(describeRule({ field: 'age', op: 'range', min: 1, max: null }), 'age at least 1');
  assert.equal(describeRule({ field: 'age', op: 'range', min: null, max: 2 }), 'age at most 2');
  assert.equal(describeRule({ field: 'd', op: 'before', value: '2020-01-01' }), 'd on or before 2020-01-01');
  assert.equal(describeRule({ field: 'd', op: 'after', value: '2020-01-01' }), 'd on or after 2020-01-01');
  assert.equal(describeRule({ field: 'n', op: 'contains', value: '<b>' }), 'n contains "<b>"');
});
