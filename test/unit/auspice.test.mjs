// Unit tests for the Auspice JSON reader (#309). Run with: node --test test/unit
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { formats, detectFormat, isComposite, loadRank } from '../../src/formats/index.js';
import * as auspice from '../../src/formats/auspice.js';
import * as newick from '../../src/formats/newick.js';
import { readParts } from '../../src/formats/composite.js';

globalThis.Papa = createRequire(import.meta.url)('papaparse');
globalThis.patristic = createRequire(import.meta.url)('patristic');

const sample = fs.readFileSync(new URL('../e2e/fixtures/auspice.json', import.meta.url), 'utf8');
const tip = (name, attrs) => ({ name, node_attrs: attrs });
const file = tree => JSON.stringify({ version: 'v2', meta: {}, tree });

test('Auspice is a composite format that carries a tree and nodes, listed before Newick', () => {
  assert.ok(isComposite('auspice'));
  assert.deepStrictEqual(auspice.carries, ['newick', 'node']);
  assert.strictEqual(loadRank('auspice'), loadRank('newick'));
  const at = name => formats.findIndex(f => f.name === name);
  assert.ok(at('auspice') > -1 && at('auspice') < at('newick'));
});

test('it is detected from its contents, and not other JSON', () => {
  assert.strictEqual(detectFormat(sample, 'x.json').kind, 'auspice');
  assert.strictEqual(detectFormat(sample, 'noname').kind, 'auspice');
  const others = [
    '{"files":[],"style":{},"data":{"nodes":[],"links":[]}}',
    '{"meta":{"x":1},"tree":{"name":"a"}}',
    '{"version":"v1","meta":{},"tree":{"name":"a"}}',
    '{"version":"v2","meta":{},"trees":[{"name":"a"}]}', // a Microreact-like project
    '{"version":"v2","meta":{},"tree":"(A,B);"}',
    '{"version":"v2","meta":{},"tree":{"name":"a"}',
    '[{"version":"v2","meta":{},"tree":{"name":"a"}}]',
    'version v2 meta tree'
  ];
  for (const text of others) assert.notStrictEqual(detectFormat(text, 'x.json').kind, 'auspice', text);
  assert.ok(auspice.matchName('json', 'ncov_auspice.json'));
  assert.ok(!auspice.matchName('json', 'session.json'));
});

test('the tree has branch lengths from the divergence, and the tips are the nodes', () => {
  const { tree, nodes } = auspice.parse(sample);
  assert.deepStrictEqual(nodes.map(n => n._id), ['Alpha/Peru/2020', 'Beta/Peru/2020', 'Gamma/Chile/2021', 'Delta/Chile/2021', 'Epsilon_Brazil']);
  const parsed = newick.parse(tree, { origin: ['t'], metric: 'tn93' });
  assert.strictEqual(parsed.nodes.length, 5);
  const distances = {};
  parsed.labels.forEach((_, i) => { for (const l of parsed.linksOf(i)) distances[l.source + '|' + l.target] = distances[l.target + '|' + l.source] = l.tn93; });
  // Alpha (0.004) and Beta (0.0045) meet at NODE_1 (0.002): 0.002 + 0.0025
  assert.ok(Math.abs(distances['Alpha/Peru/2020|Beta/Peru/2020'] - 0.0045) < 1e-9);
  // Alpha to Gamma through the root: 0.004 + 0.006
  assert.ok(Math.abs(distances['Alpha/Peru/2020|Gamma/Chile/2021'] - 0.01) < 1e-9);
  assert.deepStrictEqual(readParts({ tree, nodes }).kinds, ['newick', 'node']);
});

test('node fields come from the values, with dates added for the timeline', () => {
  const { nodes } = auspice.parse(sample);
  const alpha = nodes.find(n => n._id === 'Alpha/Peru/2020');
  assert.deepStrictEqual(Object.keys(alpha).slice(0, 3), ['_id', 'country', 'clade_membership']);
  assert.strictEqual(alpha.country, 'Peru');
  assert.strictEqual(alpha.author, 'Smith et al');
  assert.strictEqual(alpha.accession, 'EPI_ISL_1');
  assert.strictEqual(alpha.div, 0.004);
  assert.strictEqual(alpha.num_date, 2020.2);
  assert.strictEqual(alpha.date, '2020-03-14');
  assert.strictEqual(alpha.num_date_lower, 2020.19);
  assert.strictEqual(alpha.num_date_upper, 2020.21);
  // No interval, no extra fields
  assert.ok(!('num_date_lower' in nodes.find(n => n._id === 'Beta/Peru/2020')));
  assert.strictEqual(auspice.isoDate(2021.0), '2021-01-01');
  assert.strictEqual(auspice.isoDate(2020.5), '2020-07-02');
  assert.strictEqual(auspice.isoDate(NaN), undefined);
});

test('a file with no num_date gives nodes with no date fields', () => {
  const t = { name: 'r', node_attrs: { div: 0 }, children: [tip('A', { div: 1, country: { value: 'X' } }), tip('B', { div: 2 })] };
  const { nodes } = auspice.parse(file(t));
  assert.deepStrictEqual(nodes[0], { _id: 'A', country: 'X', div: 1 });
});

test('names Newick cannot hold are changed, repeats are told apart, and it is said', () => {
  const t = { name: 'r', node_attrs: { div: 0 }, children: [tip('a b', { div: 1 }), tip('a_b', { div: 2 }), tip('c(1):x', { div: 3 })] };
  const { tree, nodes, warnings } = auspice.parse(file(t));
  assert.deepStrictEqual(nodes.map(n => n._id), ['a_b', 'a_b_2', 'c_1__x']);
  assert.strictEqual(tree, '(a_b:1,a_b_2:2,c_1__x:3);');
  assert.ok(warnings.some(w => /changed to underscores/.test(w)));
});

test('a tree with dates and no divergence uses the years between them, and says so', () => {
  const t = { name: 'r', node_attrs: { num_date: { value: 2020 } }, children: [tip('A', { num_date: { value: 2021 } }), tip('B', { num_date: { value: 2022 } })] };
  const { tree, nodes, warnings } = auspice.parse(file(t));
  assert.strictEqual(tree, '(A:1,B:2);');
  assert.strictEqual(nodes[0].date, '2021-01-01');
  assert.ok(warnings.some(w => /no divergence/.test(w)));
});

test('a tree with neither divergence nor dates, or too few tips, is refused', () => {
  assert.throws(() => auspice.parse(file({ name: 'r', children: [tip('A', {}), tip('B', {})] })), /no divergence/);
  assert.throws(() => auspice.parse(file({ name: 'r', node_attrs: { div: 0 }, children: [] })), /fewer than two tips/);
  assert.throws(() => auspice.parse('{"version":"v1","tree":{}}'), /version 2/);
  assert.throws(() => auspice.parse('not json'), /not valid JSON/);
  assert.throws(() => auspice.parse(file({ name: 'r', node_attrs: { div: 0 }, children: [1, 2] })), /not an object/);
});

test('missing divergence and negative lengths are counted in warnings', () => {
  const t = { name: 'r', node_attrs: { div: 1 }, children: [tip('A', { div: 0.5 }), tip('B', {})] };
  const { warnings } = auspice.parse(file(t));
  assert.ok(warnings.some(w => /negative/.test(w)));
  assert.ok(warnings.some(w => /no divergence at one end/.test(w)));
});

test('hostile values: __proto__, reserved names and objects are not fields', () => {
  const t = JSON.parse('{"name":"r","node_attrs":{"div":0},"children":[{"name":"A","node_attrs":{"div":1,"__proto__":{"value":"x"},"seq":{"value":"ACGT"},"_id":"q","origin":"o","deep":{"value":{"a":1}}}},{"name":"B","node_attrs":{"div":2}}]}');
  const { nodes } = auspice.parse(file(t));
  assert.strictEqual(Object.getPrototypeOf(nodes[0]), Object.prototype);
  assert.ok(!Object.hasOwn(nodes[0], '__proto__'));
  assert.strictEqual(nodes[0].auspice_seq, 'ACGT');
  assert.strictEqual(nodes[0].auspice_id, 'q');
  assert.strictEqual(nodes[0].auspice_origin, 'o');
  assert.ok(!('seq' in nodes[0]) && !('deep' in nodes[0]));
  assert.strictEqual(nodes[0]._id, 'A');
});

test('a tree 50,000 levels deep is read without recursion', () => {
  const depth = 50000;
  const open = i => `{"name":"n${i}","node_attrs":{"div":${i}},"children":[{"name":"t${i}","node_attrs":{"div":${i + 1}}},`;
  let text = '';
  for (let i = 0; i < depth; i++) text += open(i);
  text += `{"name":"end","node_attrs":{"div":${depth}}}` + ']}'.repeat(depth);
  const { tree, nodes } = auspice.parse(`{"version":"v2","meta":{},"tree":${text}}`);
  assert.strictEqual(nodes.length, depth + 1);
  assert.ok(tree.endsWith(';'));
  // (Not run through newick.parse, whose matrix of this many tips would be gigabytes)
  assert.strictEqual(globalThis.patristic.parseNewick(tree).getLeaves().length, depth + 1);
});
