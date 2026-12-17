// Unit tests for src/data-check.js, the check of the loaded files the Files view shows before
// Launch (#582, #624): each finding is a count, a few examples and the full list.
// Run with: node --test test/unit
import test from 'node:test';
import assert from 'node:assert';
import { checkData, checkPlaces } from '../../src/data-check.js';

const find = (findings, key) => findings.find(f => f.key === key);
const NOW = new Date(2026, 11, 17).getTime();
const node = (id, values = {}) => ({ _id: id, ...values });

test('nothing is found in files that agree', () => {
  const findings = checkData([
    { name: 'nodes.csv', nodes: [node('A'), node('B')], fields: [] },
    { name: 'links.csv', links: [['A', 'B']] }
  ], { now: NOW });
  assert.deepStrictEqual(findings, []);
});

test('IDs only in the links, and nodes with no link, are found with their files (#582)', () => {
  const findings = checkData([
    { name: 'nodes.csv', nodes: [node('A'), node('B'), node('lonely')], fields: [] },
    { name: 'links.csv', links: [['A', 'B'], [' X1 ', 'A']] },
    { name: 'more.csv', links: [['X1', 'X2']] }
  ], { now: NOW });
  const only = find(findings, 'only-in-links');
  assert.strictEqual(only.count, 2);
  assert.deepStrictEqual(only.examples, ['"X1"', '"X2"']);
  assert.deepStrictEqual(only.all, ['X1 (in links.csv, more.csv)', 'X2 (in more.csv)']);
  assert.match(only.text, /^2 node IDs are only in the links \(from links\.csv, more\.csv\)/);
  const alone = find(findings, 'no-link');
  assert.strictEqual(alone.count, 1);
  assert.deepStrictEqual(alone.all, ['lonely (in nodes.csv)']);
});

test('only links, or only nodes, is no disagreement', () => {
  assert.deepStrictEqual(checkData([{ name: 'links.csv', links: [['A', 'B']] }]), []);
  assert.deepStrictEqual(checkData([{ name: 'nodes.csv', nodes: [node('A'), node('B')], fields: [] }]), []);
});

test('nodes with sequences are linked by their distances; those without are alone', () => {
  const findings = checkData([
    { name: 'seqs.fasta', nodes: [node('A', { seq: 'ACGT' }), node('B', { seq: 'ACGA' })], fields: [] },
    { name: 'nodes.csv', nodes: [node('A'), node('C')], fields: [] }
  ], { now: NOW });
  const alone = find(findings, 'no-link');
  assert.deepStrictEqual(alone.all, ['C (in nodes.csv)']);
  assert.match(alone.text, /no link and no sequence/);
});

test('a matrix or tree links the IDs it names', () => {
  const findings = checkData([
    { name: 'tree.nwk', linked: ['A', 'B', 'Z'] },
    { name: 'nodes.csv', nodes: [node('A'), node('B')], fields: [] }
  ], { now: NOW });
  assert.deepStrictEqual(find(findings, 'only-in-links').all, ['Z (in tree.nwk)']);
  assert.strictEqual(find(findings, 'no-link'), undefined);
});

test('repeated IDs within a file, and IDs that differ only by case or spaces (#412)', () => {
  const findings = checkData([
    { name: 'nodes.csv', nodes: [node('A'), node('A '), node('B'), node('ab 1')], fields: [] },
    { name: 'other.csv', nodes: [node('AB1'), node('b')], fields: [] }
  ], { now: NOW });
  const repeated = find(findings, 'repeated-ids:nodes.csv');
  assert.strictEqual(repeated.count, 1);
  assert.deepStrictEqual(repeated.all, ['A (2 times)']);
  assert.strictEqual(find(findings, 'repeated-ids:other.csv'), undefined);
  const clashes = find(findings, 'case-ids');
  assert.strictEqual(clashes.count, 2);
  assert.deepStrictEqual(clashes.examples, ['"B" and "b"', '"ab 1" and "AB1"']);
  assert.deepStrictEqual(clashes.all[1], '"ab 1" (in nodes.csv), "AB1" (in other.csv)');
});

test('dates that do not parse, are ambiguous or are in the future (#624)', () => {
  const nodes = [
    node('A', { date: '03/04/2020' }), node('B', { date: '05/06/2021' }), node('C', { date: 'unknown' }),
    node('D', { date: '2031-01-01' }), node('E', { date: '' })
  ];
  const findings = checkData([{ name: 'n.csv', nodes, fields: ['date'] }], { now: NOW });
  const bad = find(findings, 'bad-dates:n.csv, column "date"');
  assert.deepStrictEqual(bad.all, ['unknown']);
  const ambiguous = find(findings, 'ambiguous-dates:n.csv, column "date"');
  assert.strictEqual(ambiguous.count, 2);
  assert.match(ambiguous.text, /day first or month first/);
  assert.deepStrictEqual(find(findings, 'future-dates:n.csv, column "date"').all, ['2031-01-01']);
});

test('a column of dates is found by its values too, and a day-first column is not ambiguous', () => {
  const nodes = ['25/12/2020', '13/01/2021', '01/02/2021'].map((when, i) => node('n' + i, { sampled: when }));
  assert.deepStrictEqual(checkData([{ name: 'n.csv', nodes, fields: ['sampled'] }], { now: NOW }), []);
  const mixed = ['25/12/2020', '12/25/2020'].map((when, i) => node('n' + i, { sampled: when }));
  const finding = find(checkData([{ name: 'n.csv', nodes: mixed, fields: ['sampled'] }], { now: NOW }), 'ambiguous-dates:n.csv, column "sampled"');
  assert.match(finding.text, /some dates are day first and some month first/);
});

test('a column named for something at birth is not a date column (#549)', () => {
  const nodes = ['Male', 'Female', 'Male', 'Female', 'Male'].map((sex, i) => node('n' + i, { 'Sex at Birth': sex, Birthday: '2001-02-0' + (i + 1) }));
  assert.deepStrictEqual(checkData([{ name: 'n.csv', nodes, fields: ['Sex at Birth', 'Birthday'] }], { now: NOW }), []);
  const bad = [node('a', { Birthday: 'unknown' })];
  assert.ok(find(checkData([{ name: 'n.csv', nodes: bad, fields: ['Birthday'] }], { now: NOW }), 'bad-dates:n.csv, column "Birthday"'));
});

test('a column of mostly numbers with a few that are not (#624)', () => {
  const ages = [30, 41, '52', 18, 'unknown', 67, 25, 33, 44, 29].map((age, i) => node('n' + i, { age, name: 'x' + i }));
  const findings = checkData([{ name: 'n.csv', nodes: ages, fields: ['age', 'name'] }], { now: NOW });
  const outliers = find(findings, 'type-outliers:n.csv, column "age"');
  assert.strictEqual(outliers.count, 1);
  assert.deepStrictEqual(outliers.all, ['unknown']);
  assert.match(outliers.text, /though the other 9 are/);
  // A text column with a few numbers, and a short column, say nothing
  assert.strictEqual(find(findings, 'type-outliers:n.csv, column "name"'), undefined);
  const short = [1, 2, 'x'].map((v, i) => node('n' + i, { v }));
  assert.deepStrictEqual(checkData([{ name: 's.csv', nodes: short, fields: ['v'] }]), []);
});

test('sequences of very different lengths, or mostly ambiguous bases (#624)', () => {
  const nodes = [
    node('A', { seq: 'ACGTACGTAC' }), node('B', { seq: 'ACGTACGTAA' }), node('C', { seq: 'ACG-TACGTA' }),
    node('short', { seq: 'ACG' }), node('Ns', { seq: 'NNNNNNNNAC' }), node('protein', { seq: 'MEEPQSDPSV' })
  ];
  const findings = checkData([{ name: 's.fasta', nodes, fields: [] }], { now: NOW });
  const lengths = find(findings, 'sequence-lengths');
  assert.deepStrictEqual(lengths.all, ['short: 3 bases']);
  const ambiguous = find(findings, 'ambiguous-sequences');
  assert.deepStrictEqual(ambiguous.all, ['Ns: 20% plain bases']);
});

test('examples are three at most, and the full list has every case', () => {
  const nodes = Array.from({ length: 8 }, (_, i) => node('N' + i));
  const findings = checkData([{ name: 'nodes.csv', nodes, fields: [] }, { name: 'links.csv', links: [['L1', 'L2']] }]);
  const alone = find(findings, 'no-link');
  assert.strictEqual(alone.examples.length, 3);
  assert.strictEqual(alone.all.length, 8);
  assert.strictEqual(alone.count, 8);
});

test('values are returned as text, never interpreted', () => {
  const hostile = '<img src=x onerror=alert(1)>';
  const findings = checkData([{ name: 'n.csv', nodes: [node(hostile)], fields: [] }, { name: 'l.csv', links: [['a', 'b']] }]);
  assert.ok(find(findings, 'no-link').text.includes(hostile));
});

test('place values the map cannot place are found with its finders (#624)', () => {
  const nodes = [
    node('A', { country: 'France', lat: '45', lon: '2' }), node('B', { country: 'Atlantis', lat: '95', lon: '2' }),
    node('C', { country: 'Atlantis' }), node('D', { country: '' })
  ];
  const known = new Set(['France']);
  const findings = checkPlaces(nodes, { country: 'country', lat: 'lat', lon: 'lon' }, { country: d => known.has(d.country) ? {} : undefined });
  const countries = find(findings, 'places:country');
  assert.strictEqual(countries.count, 2);
  assert.deepStrictEqual(countries.all, ['Atlantis (2 nodes)']);
  assert.match(countries.text, /^2 nodes have a "country" the map can't place \(1 different value\)/);
  assert.deepStrictEqual(find(findings, 'places:lat').all, ['95 (1 node)']);
  assert.strictEqual(find(findings, 'places:lon'), undefined);
});

test('a file the check could not read leaves the files uncompared', () => {
  const findings = checkData([
    { name: 'nodes.csv', nodes: [node('A'), node('lonely')], fields: [] },
    { name: 'links.csv', links: [['A', 'B']] },
    { name: 'tree.nwk', unread: true }
  ]);
  assert.deepStrictEqual(findings, []);
});
