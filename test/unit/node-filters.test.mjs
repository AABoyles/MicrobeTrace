// The node filters' rules (#456): what each kind keeps, missing values,
// dates, lists, hostile field names, and what a saved session may hold.
import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateFilters, normalizeFilters, normalizeRule, compileRule, describeRule, describeFilters, normalizePresets, savePreset, MAX_RULES, MAX_DEPTH, MAX_PRESETS } from '../../src/node-filters.js';
import { buildNetwork } from '../../src/network-algorithms.js';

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

// Rules on the network's structure (#588). Two clusters: a triangle a-b-c with a tail c-d (cluster
// 0), and a pair e-f (cluster 1); g is alone (cluster 2).
const net = (() => {
  const pairs = [[0, 1], [1, 2], [2, 0], [2, 3], [4, 5]];
  return buildNetwork(7, pairs.keys(), e => pairs[e][0], e => pairs[e][1]);
})();
const graphNodes = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id, i) => ({ _id: id, cluster: [0, 0, 0, 0, 1, 1, 2][i], state: i < 3 ? 'GA' : 'TX' }));
const keptIn = (filters, network = net) => {
  const r = evaluateFilters(graphNodes, filters, { network });
  return r ? graphNodes.filter((d, i) => r.pass[i]).map(d => d._id) : graphNodes.map(d => d._id);
};
const rule = r => keptIn({ rules: [r] });

test('ego keeps the nodes within some links of the ones it names, which outlast the selection', () => {
  assert.deepEqual(rule({ op: 'ego', ids: ['d'], depth: 1 }), ['c', 'd']);
  assert.deepEqual(rule({ op: 'ego', ids: ['d'], depth: 2 }), ['a', 'b', 'c', 'd']);
  assert.deepEqual(rule({ op: 'ego', ids: ['d', 'e'], depth: 0 }), ['d', 'e']);
  assert.deepEqual(rule({ op: 'ego', ids: ['d'] }), ['c', 'd'], 'one link by default');
  // An ID no node has keeps nothing
  assert.deepEqual(rule({ op: 'ego', ids: ['zz'], depth: 3 }), []);
});

test('degree, k-core, the largest cluster and cluster size', () => {
  assert.deepEqual(rule({ op: 'degree', min: 2, max: null }), ['a', 'b', 'c']);
  assert.deepEqual(rule({ op: 'degree', min: null, max: 0 }), ['g']);
  assert.deepEqual(rule({ op: 'degree', min: 1, max: 1 }), ['d', 'e', 'f']);
  assert.deepEqual(rule({ op: 'k-core', k: 2 }), ['a', 'b', 'c']);
  assert.deepEqual(rule({ op: 'k-core', k: 1 }), ['a', 'b', 'c', 'd', 'e', 'f']);
  assert.deepEqual(rule({ op: 'giant-component' }), ['a', 'b', 'c', 'd']);
  assert.deepEqual(rule({ op: 'cluster-size', min: 2, max: 3 }), ['e', 'f']);
  assert.deepEqual(rule({ op: 'cluster-size', min: null, max: 1 }), ['g']);
  // A node with no cluster is one of its own, and never the largest
  const loose = [{ _id: 'x' }, { _id: 'y', cluster: 4 }, { _id: 'z', cluster: 4 }];
  const r = evaluateFilters(loose, { rules: [{ op: 'cluster-size', min: null, max: 1 }] });
  assert.deepEqual(Array.from(r.pass), [1, 0, 0]);
  assert.deepEqual(Array.from(evaluateFilters(loose, { rules: [{ op: 'giant-component' }] }).pass), [0, 1, 1]);
});

test('rules on the structure combine with rules on values, by AND or OR', () => {
  assert.deepEqual(keptIn({ match: 'all', rules: [{ field: 'state', op: 'equals', value: 'TX' }, { op: 'degree', min: 1, max: null }] }), ['d', 'e', 'f']);
  assert.deepEqual(keptIn({ match: 'any', rules: [{ field: 'state', op: 'equals', value: 'GA' }, { op: 'degree', min: null, max: 0 }] }), ['a', 'b', 'c', 'g']);
});

test('the network is built only when a rule needs it, and without one no node has a link', () => {
  let built = 0;
  const lazy = () => { built++; return net; };
  evaluateFilters(graphNodes, { rules: [{ field: 'state', op: 'equals', value: 'GA' }] }, { network: lazy });
  assert.equal(built, 0);
  evaluateFilters(graphNodes, { rules: [{ op: 'degree', min: 1, max: null }, { op: 'k-core', k: 2 }] }, { network: lazy });
  assert.equal(built, 1);
  assert.equal(evaluateFilters(graphNodes, { rules: [{ op: 'degree', min: null, max: 0 }] }).kept, graphNodes.length);
});

test('filters that select keep their action, and the default is to hide', () => {
  assert.equal(evaluateFilters(graphNodes, { rules: [{ op: 'giant-component' }], action: 'select' }).action, 'select');
  assert.equal(evaluateFilters(graphNodes, { rules: [{ op: 'giant-component' }] }).action, 'filter');
  assert.equal(normalizeFilters({ action: 'explode' }).action, 'filter');
});

test('a stored rule on the structure is checked like any other', () => {
  assert.deepEqual(normalizeRule({ op: 'ego', ids: ['a', 'a', 3, { x: 1 }], depth: '2' }), { op: 'ego', ids: ['a', '3'], depth: 2 });
  assert.equal(normalizeRule({ op: 'ego', ids: [] }), null);
  assert.equal(normalizeRule({ op: 'ego', ids: ['a'], depth: 1.5 }), null);
  assert.equal(normalizeRule({ op: 'ego', ids: ['a'], depth: MAX_DEPTH + 1 }), null);
  assert.equal(normalizeRule({ op: 'ego', ids: 'a' }), null);
  assert.deepEqual(normalizeRule({ op: 'k-core', k: '3', field: 'ignored' }), { op: 'k-core', k: 3 });
  assert.equal(normalizeRule({ op: 'k-core', k: 0 }), null);
  assert.equal(normalizeRule({ op: 'degree' }), null);
  assert.equal(normalizeRule({ op: 'degree', min: 5, max: 1 }), null);
  assert.deepEqual(normalizeRule({ op: 'giant-component', extra: 1 }), { op: 'giant-component' });
  assert.equal(normalizeRule(Object.create({ op: 'giant-component' })), null);
});

test('rules on the structure, and the whole combination, read as words', () => {
  assert.equal(describeRule({ op: 'ego', ids: ['a'], depth: 1 }), 'within 1 link of "a"');
  assert.equal(describeRule({ op: 'ego', ids: ['a', 'b'], depth: 2 }), 'within 2 links of "a", "b"');
  assert.equal(describeRule({ op: 'ego', ids: ['a', 'b', 'c', 'd'], depth: 2 }), 'within 2 links of 4 chosen nodes');
  assert.equal(describeRule({ op: 'degree', min: 2, max: 5 }), 'has 2 to 5 links');
  assert.equal(describeRule({ op: 'degree', min: 2, max: null }), 'has at least 2 links');
  assert.equal(describeRule({ op: 'degree', min: null, max: 0 }), 'has at most 0 links');
  assert.equal(describeRule({ op: 'k-core', k: 3 }), 'in the 3-core (at least 3 links among its nodes)');
  assert.equal(describeRule({ op: 'giant-component' }), 'in the largest cluster');
  assert.equal(describeRule({ op: 'cluster-size', min: 3, max: null }), 'in a cluster of at least 3 nodes');
  assert.equal(describeFilters({ match: 'any', rules: [{ field: 's', op: 'equals', value: 'GA' }, { op: 'giant-component' }] }), 'Show nodes: s is "GA" or in the largest cluster');
  assert.equal(describeFilters({ rules: [{ op: 'giant-component' }, { op: 'k-core', k: 2 }], action: 'select' }), 'Select nodes: in the largest cluster and in the 2-core (at least 2 links among its nodes)');
  assert.equal(describeFilters({ rules: [] }), '');
});

test('saved combinations: by unique name, checked as stored, capped', () => {
  const gaOnly = { rules: [{ field: 's', op: 'equals', value: 'GA' }] };
  let list = savePreset([], ' GA ', gaOnly);
  assert.deepEqual(list, [{ name: 'GA', filters: { match: 'all', rules: [{ field: 's', op: 'equals', value: 'GA' }], action: 'filter' } }]);
  list = savePreset(list, 'GA', { rules: [{ op: 'giant-component' }], action: 'select' });
  assert.equal(list.length, 1);
  assert.equal(list[0].filters.action, 'select');
  assert.equal(savePreset(list, '  ', gaOnly), null);
  assert.deepEqual(normalizePresets([{ name: '__proto__', filters: gaOnly }, { name: '__proto__' }, null, { name: 3 }, 'x']).map(p => p.name), ['__proto__']);
  assert.deepEqual(normalizePresets('nonsense'), []);
  const full = Array.from({ length: MAX_PRESETS }, (_, i) => ({ name: 'p' + i, filters: gaOnly }));
  assert.equal(savePreset(full, 'one more', gaOnly), null);
  assert.equal(savePreset(full, 'p3', gaOnly).length, MAX_PRESETS);
});
