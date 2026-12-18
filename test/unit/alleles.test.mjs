// Allele profiles (#305): the missing-call conventions of chewBBACA, BioNumerics, EnteroBase
// and PubMLST, the profile table format and its detection, the composite hook's profiles part,
// and the allele distance (Hamming over loci) with missing calls skipped pairwise or counted,
// checked by hand on a small fixture and against a plain implementation on random profiles.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { alleleCall, isAlleleLike, encodeProfiles, alleleDistances } from '../../src/alleles.js';
import * as profile from '../../src/formats/profile.js';
import { detectFormat, guessByName, loadRank } from '../../src/formats/index.js';
import { readParts } from '../../src/formats/composite.js';
import { parseProfiles } from '../../workers/parse-profiles.js';
import { handle } from '../../workers/compute-allele-links.js';

globalThis.Papa = createRequire(import.meta.url)('papaparse');
const fixture = fs.readFileSync(new URL('../e2e/fixtures/listeria_cgmlst.tsv', import.meta.url), 'utf8');

// The distance between two lists of calls, written plainly, to check the packed one against
function plain(a, b, { missing = 'pairwise', minShared = 1, fraction = false } = {}) {
  let shared = 0, diff = 0;
  for (let k = 0; k < a.length; k++) {
    const x = alleleCall(a[k]), y = alleleCall(b[k]);
    if (x === '' && y === '') continue;
    if ((x === '' || y === '') && missing !== 'absolute') continue;
    shared++;
    if (x !== y) diff++;
  }
  if (shared < Math.max(1, minShared)) return NaN;
  return fraction ? diff / shared : diff;
}

// Every pair's distance from alleleDistances, as a map of "i,j" to the distance
function pairsOf(p, options) {
  const [{ distances }] = alleleDistances(p, options);
  const out = new Map();
  let k = 0;
  for (let i = 0; i < p.n; i++) for (let j = i + 1; j < p.n; j++) out.set(i + ',' + j, distances[k++]);
  return out;
}

test('missing calls are those of chewBBACA, BioNumerics, EnteroBase and PubMLST', () => {
  for (const missing of ['', ' ', '0', '00', '-', '?', 'N', 'NA', 'n/a', 'LNF', 'ASM', 'ALM', 'NIPH', 'NIPHEM', 'PLOT3', 'PLOT5', 'LOTSC', 'PAMA', null, undefined]) {
    assert.strictEqual(alleleCall(missing), '', String(missing));
  }
  assert.strictEqual(alleleCall('INF-12'), '12');
  assert.strictEqual(alleleCall('*12'), '12');
  assert.strictEqual(alleleCall('007'), '7');
  assert.strictEqual(alleleCall(7), '7');
  assert.strictEqual(alleleCall('-3'), '-3'); // EnteroBase's partial allele is an allele
  assert.strictEqual(alleleCall('a1b2c3d4e5f60718'), 'a1b2c3d4e5f60718');
  assert.ok(isAlleleLike('12') && isAlleleLike('LNF') && isAlleleLike('INF-3') && isAlleleLike('deadbeef00') && isAlleleLike(''));
  assert.ok(!isAlleleLike('ST1') && !isAlleleLike('2021-03-04') && !isAlleleLike('Ohio') && !isAlleleLike('1.5'));
});

test('the fixture: chewBBACA layout, its IDs, loci, metadata and calls', () => {
  const t = profile.parse(fixture, { delimiter: '\t' });
  assert.deepStrictEqual(t.nodes.map(n => n._id), ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']);
  assert.strictEqual(t.loci.length, 24);
  assert.strictEqual(t.loci[0], 'lmo0001.fasta');
  assert.deepStrictEqual(t.fields, ['ST', 'loci_called']);
  assert.strictEqual(t.nodes[0].ST, 'ST1');
  assert.strictEqual(t.nodes[3].loci_called, 23);
  assert.strictEqual(t.nodes[7].loci_called, 2);
  assert.strictEqual('ST' in t.nodes[7], false);
  assert.strictEqual(t.profiles[5].calls[17], 'INF-7');
  // The worker reads it the same way
  const fromWorker = parseProfiles({ text: fixture, delimiter: '\t', idColumn: 'FILE' });
  assert.deepStrictEqual(fromWorker.loci, t.loci);
  assert.deepStrictEqual(fromWorker.profiles, t.profiles);
});

test('the fixture\'s distances, checked by hand, with missing calls skipped pairwise', () => {
  const t = profile.parse(fixture, { delimiter: '\t' });
  const p = encodeProfiles(t.profiles, t.loci.length);
  assert.strictEqual(p.lane, 1);
  const d = pairsOf(p, {});
  const at = (a, b) => d.get('ABCDEFGH'.indexOf(a) + ',' + 'ABCDEFGH'.indexOf(b));
  assert.strictEqual(at('A', 'B'), 2);
  assert.strictEqual(at('A', 'C'), 3);
  assert.strictEqual(at('B', 'C'), 5);
  assert.strictEqual(at('A', 'D'), 1); // LNF at lmo0001 is not compared
  assert.strictEqual(at('B', 'D'), 2);
  assert.strictEqual(at('A', 'G'), 1); // a hashed allele
  assert.strictEqual(at('E', 'F'), 1); // INF-7 is allele 7; PLOT3 in both is not compared
  assert.strictEqual(at('A', 'E'), 10);
  assert.strictEqual(at('A', 'H'), 0); // over the two loci H has
  assert.strictEqual(at('D', 'H'), 0); // over one
  // Absolute: a locus called in one and not the other is a difference
  const abs = pairsOf(p, { missing: 'absolute' });
  assert.strictEqual(abs.get('0,3'), 2);
  assert.strictEqual(abs.get('0,4'), 11);
  assert.strictEqual(abs.get('0,7'), 22);
  assert.strictEqual(abs.get('4,5'), 1);
  // Too few loci compared: no distance
  const few = pairsOf(p, { minShared: 3 });
  assert.ok(Number.isNaN(few.get('0,7')) && Number.isNaN(few.get('3,7')));
  assert.strictEqual(few.get('0,1'), 2);
  // The fraction of loci compared that differ
  const [, fraction] = alleleDistances(p, { metrics: ['alleles', 'allele_fraction'] });
  assert.ok(Math.abs(fraction.distances[0] - 2 / 24) < 1e-6);
  assert.ok(Math.abs(fraction.distances[2] - 1 / 23) < 1e-6);
});

test('with thresholds only the pairs within them are given, the same as every pair filtered', () => {
  const t = profile.parse(fixture, { delimiter: '\t' });
  const p = encodeProfiles(t.profiles, t.loci.length);
  const all = pairsOf(p, {});
  const [links, fractions] = alleleDistances(p, { metrics: ['alleles', 'allele_fraction'], thresholds: [2, 0.05] });
  const expected = [...all].filter(([, v]) => v <= 2).map(([k, v]) => k + '=' + v);
  assert.deepStrictEqual(Array.from(links.distance, (v, l) => links.source[l] + ',' + links.target[l] + '=' + v), expected);
  assert.ok(Array.from(fractions.distance).every(v => v <= 0.05));
  // Split into runs of rows, the parts are the whole
  const top = alleleDistances(p, { rowStart: 0, rowEnd: 3 })[0].distances, rest = alleleDistances(p, { rowStart: 3, rowEnd: 8 })[0].distances;
  assert.deepStrictEqual(Array.from(top).concat(Array.from(rest)), Array.from(all.values()));
});

test('packed distances match the plain ones for every lane width and both policies', () => {
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const codes = ['LNF', '0', '-', 'PLOT5', 'INF-3'];
  for (const alleles of [5, 400]) {
    const loci = 37, n = alleles > 255 ? 300 : 24;
    const rows = Array.from({ length: n }, (_, i) => ({ id: 'r' + i, calls: Array.from({ length: loci }, () => rnd() < 0.15 ? codes[Math.floor(rnd() * codes.length)] : String(1 + Math.floor(rnd() * alleles))) }));
    // (Enough distinct alleles at one locus to need two bytes a call)
    if (alleles > 255) rows.forEach((r, i) => { r.calls[0] = String(1000 + i); });
    const p = encodeProfiles(rows, loci);
    assert.strictEqual(p.lane, alleles > 255 ? 2 : 1);
    for (const missing of ['pairwise', 'absolute']) {
      for (const minShared of [1, 30]) {
        const got = pairsOf(p, { missing, minShared });
        for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
          const want = plain(rows[i].calls, rows[j].calls, { missing, minShared });
          const have = got.get(i + ',' + j);
          assert.ok(Number.isNaN(want) ? Number.isNaN(have) : have === want, `${missing} ${minShared} ${i},${j}: ${have} vs ${want}`);
        }
      }
    }
  }
  // Four bytes a call: more than 65,535 alleles at a locus, checked on the last rows' pairs
  const n = 66000;
  const rows = Array.from({ length: n }, (_, i) => ({ id: String(i), calls: [String(i), i % 2 ? '1' : '2', i % 3 ? 'LNF' : '1'] }));
  const p = encodeProfiles(rows, 3);
  assert.strictEqual(p.lane, 4);
  const [{ distances }] = alleleDistances(p, { rowStart: n - 3, rowEnd: n, missing: 'absolute' });
  const want = [];
  for (let i = n - 3; i < n; i++) for (let j = i + 1; j < n; j++) want.push(plain(rows[i].calls, rows[j].calls, { missing: 'absolute' }));
  assert.deepStrictEqual(Array.from(distances), want);
});

test('the worker gives its results as transferable typed arrays', () => {
  const t = profile.parse(fixture, { delimiter: '\t' });
  const p = encodeProfiles(t.profiles, t.loci.length);
  let reply, transfer;
  handle({ profile: p, metrics: ['alleles'], thresholds: [3], rowStart: 0, rowEnd: 8 }, (r, b) => { reply = r; transfer = b; });
  assert.ok(reply.results[0].distance instanceof Float32Array);
  assert.strictEqual(transfer.length, 3);
});

test('a profile table is detected from its contents, and a node list is not', () => {
  assert.deepStrictEqual(detectFormat(fixture, 'x.tsv'), { kind: 'profile', delimiter: '\t' });
  assert.strictEqual(guessByName('results_alleles.tsv'), 'profile');
  assert.strictEqual(guessByName('cgMLST.csv'), 'profile');
  assert.strictEqual(loadRank('profile'), 5);
  const nodes = 'id,age,year,count\na,30,2020,1\nb,40,2021,2\n';
  assert.strictEqual(detectFormat(nodes, 'x.csv').kind, 'node');
  // Small integers in fewer than 20 columns, with no missing codes, stay a node list
  const counts = 'id,' + Array.from({ length: 10 }, (_, i) => 'c' + i).join(',') + '\n' + ['a', 'b', 'c'].map(id => id + ',' + Array(10).fill(3).join(',')).join('\n');
  assert.strictEqual(detectFormat(counts, 'x.csv').kind, 'node');
  // The same with an LNF is a profile
  assert.strictEqual(detectFormat(counts.replace(/,3$/, ',LNF'), 'x.csv').kind, 'profile');
  // A link list is never one
  const links = 'source,target,' + Array.from({ length: 20 }, (_, i) => 'c' + i).join(',') + '\na,b,' + Array(20).fill(1).join(',');
  assert.notStrictEqual(detectFormat(links + '\nb,c,' + Array(20).fill(1).join(','), 'x.csv').kind, 'profile');
});

test('metadata columns are told from loci, and a chosen ID column and loci are used', () => {
  const text = 'Key,Country,Year,ST,abcZ,adk,aroE\nx1,Ohio,2021,3,1,2,3\nx2,Peru,2022,9,1,LNF,4\n';
  const t = profile.parse(text, { field1: 'Key' });
  assert.deepStrictEqual(t.loci, ['abcZ', 'adk', 'aroE']);
  assert.deepStrictEqual(t.fields, ['Country', 'Year', 'ST', 'loci_called']);
  assert.strictEqual(t.nodes[1].Year, '2022');
  const chosen = profile.parse(text, { field1: 'Key', loci: ['adk'] });
  assert.deepStrictEqual(chosen.loci, ['adk']);
  // A repeated locus name is numbered; a repeated ID is a node again, counted
  const repeated = profile.parse('id,a,a,b\nx,1,2,3\nx,1,2,3\n,4,4,4\n');
  assert.deepStrictEqual(repeated.loci, ['a', 'a (2)', 'b']);
  assert.strictEqual(repeated.duplicates, 1);
  assert.strictEqual(repeated.blanks, 1);
});

test('hostile tables: prototype keys, markup and ragged rows are data', () => {
  const text = 'id,__proto__,constructor,<img src=x onerror=alert(1)>,l1,l2\n"<b>x</b>",{"polluted":1},a,b,1,2\ny,1\n';
  const t = profile.parse(text);
  assert.strictEqual(({}).polluted, undefined);
  assert.strictEqual(Object.getPrototypeOf(t.nodes[0]), Object.prototype);
  assert.strictEqual(t.nodes[0]._id, '<b>x</b>');
  assert.ok(!t.loci.includes('__proto__'));
  assert.deepStrictEqual(t.loci, ['l1', 'l2']);
  assert.deepStrictEqual(t.profiles[1].calls, ['', '']);
  // Nothing at all, or a header alone
  assert.deepStrictEqual(profile.parse('').profiles, []);
  assert.deepStrictEqual(profile.parse('id,a,b\n').profiles, []);
  assert.doesNotThrow(() => encodeProfiles([], 0));
  assert.deepStrictEqual(alleleDistances(encodeProfiles([{ id: 'a', calls: [] }], 0), {})[0].distances.length, 0);
});

test('a composite format can give profiles, which are checked', () => {
  const parts = readParts({ profiles: { loci: ['a', 'b'], rows: [{ id: 'x', calls: ['1', 2] }, { id: 7, calls: [{}, '3'] }] } });
  assert.deepStrictEqual(parts.kinds, ['profile']);
  assert.deepStrictEqual(parts.profiles.rows, [{ id: 'x', calls: ['1', '2'] }, { id: '7', calls: ['', '3'] }]);
  assert.throws(() => readParts({ profiles: { loci: 'a', rows: [] } }), /loci are not a list/);
  assert.throws(() => readParts({ profiles: { loci: [], rows: [{ calls: [] }] } }), /Allele profile 1 has no ID/);
  assert.throws(() => readParts({ profiles: 3 }), /allele profiles are not a record/);
});

// Profiles from twenty lineages, each isolate a few dozen changes and missing calls from its own
function lineageProfiles(n, L) {
  let seed = 1;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const lineages = Array.from({ length: 20 }, () => Array.from({ length: L }, () => String(1 + Math.floor(rnd() * 30))));
  return Array.from({ length: n }, (_, i) => {
    const calls = lineages[i % 20].slice();
    for (let c = 0; c < 30; c++) calls[Math.floor(rnd() * L)] = rnd() < 0.3 ? 'LNF' : String(1 + Math.floor(rnd() * 200));
    return { id: 'i' + i, calls };
  });
}

test('profiles of 3,000 loci give the plain distances, and a threshold keeps those within it', () => {
  const n = 300, L = 3000;
  const rows = lineageProfiles(n, L);
  const p = encodeProfiles(rows, L);
  const [{ distances }] = alleleDistances(p, {});
  assert.strictEqual(distances.length, n * (n - 1) / 2);
  // Spot-check pairs, within a lineage and across, against the plain distance
  assert.strictEqual(distances[0], plain(rows[0].calls, rows[1].calls));
  assert.strictEqual(distances[19], plain(rows[0].calls, rows[20].calls));
  // Giving up on a pair once past the threshold changes nothing within it
  const [within] = alleleDistances(p, { thresholds: [80] });
  const kept = new Map();
  for (let k = 0; k < within.distance.length; k++) kept.set(within.source[k] + ',' + within.target[k], within.distance[k]);
  let k = 0, inside = 0;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++, k++) {
    const d = distances[k];
    if (d <= 80) {
      inside++;
      const got = kept.has(j + ',' + i) ? kept.get(j + ',' + i) : kept.get(i + ',' + j);
      assert.strictEqual(got, d, `pair ${i},${j}`);
    }
  }
  assert.ok(inside > 0);
});

// A timing check, not a correctness one: shared CI runners are an order of magnitude slower
// than a laptop and run the test files side by side, so it runs only with BENCH=1. Without it the
// check is a todo, not a skip, so npm test reports nothing skipped (#669); it moves to a benchmark (#688).
test('2,000 profiles of 3,000 loci are compared within seconds', { todo: !process.env.BENCH && 'a timing check, not a unit test: set BENCH=1 to run it here, or see #688' }, () => {
  const n = 2000, L = 3000;
  const p = encodeProfiles(lineageProfiles(n, L), L);
  const start = Date.now();
  const [{ distances }] = alleleDistances(p, {});
  const took = Date.now() - start;
  assert.strictEqual(distances.length, n * (n - 1) / 2);
  // One thread here; the page splits the rows across up to eight workers. About 3 s on a laptop.
  assert.ok(took < 10000, `took ${took} ms`);
  const t0 = Date.now();
  alleleDistances(p, { thresholds: [10] });
  assert.ok(Date.now() - t0 < took);
});

// PHYLOViZ's profile and auxiliary files (#311): a tab-separated table keyed by its first column
// (usually ST), too short (seven loci) for the cgMLST detection, so it has its own test.
const phyloviz = fs.readFileSync(new URL('../e2e/fixtures/phyloviz_profile.tsv', import.meta.url), 'utf8');
const phylovizAux = fs.readFileSync(new URL('../e2e/fixtures/phyloviz_aux.tsv', import.meta.url), 'utf8');

test('a PHYLOViZ profile file with an ST key and seven loci is read as profiles, with 0 and - missing', () => {
  assert.strictEqual(detectFormat(phyloviz, 'profile.tsv').kind, 'profile');
  const table = globalThis.Papa.parse(phyloviz, { delimiter: '\t', skipEmptyLines: 'greedy' }).data;
  const read = profile.readTable(table, { idColumn: 'ST' });
  assert.deepStrictEqual(read.loci, ['adk', 'fumC', 'gyrB', 'icd', 'mdh', 'purA', 'recA']);
  assert.deepStrictEqual(read.nodes.map(n => n._id), ['1', '2', '3', '4', '5', '6']);
  assert.strictEqual(read.nodes[3].loci_called, 6);
  assert.strictEqual(read.nodes[5].loci_called, 6);
});

test('short tables that are not PHYLOViZ profiles are not stolen from the node list', () => {
  assert.notStrictEqual(detectFormat('ST,a,b,c,d\n1,2,3,4,5\n2,3,4,5,6\n', 'nodes.csv').kind, 'profile');
  assert.notStrictEqual(detectFormat('ST\tcountry\tyear\tn\tm\n1\tUSA\t2019\t3\t4\n2\tCA\t2020\t5\t6\n', 'x.tsv').kind, 'profile');
  assert.notStrictEqual(detectFormat('ST\ta\tb\tc\td\n1\t2\t3\t4\tx5\n2\t3\t4\t5\t6\n', 'x.tsv').kind, 'profile');
  // The auxiliary file is a node list
  assert.notStrictEqual(detectFormat(phylovizAux, 'aux.tsv').kind, 'profile');
});

test('a malformed PHYLOViZ file does not throw', () => {
  assert.doesNotThrow(() => detectFormat('ST\ta\tb\tc\td\n1\t2\n', 'phyloviz.tsv'));
  assert.doesNotThrow(() => detectFormat('ST\ta\tb\tc\td\n', 'phyloviz.tsv'));
});

test("an auxiliary file keyed by ST is read as a node list, and a link list is not", () => {
  assert.strictEqual(detectFormat(phylovizAux, "aux.tsv").kind, "node");
  assert.notStrictEqual(detectFormat("ST\tsource\ttarget\n1\ta\tb\n", "x.tsv").kind, "node");
});
