// Unit tests for workers/spawn-sequences.js, the Generate button's sequences, which evolve
// from one another (#472) and are written straight to FASTA bytes in a worker (#473), with a
// CSV node list of their genealogy and made-up data (#513, #549).
// Run with: npm test
import test from 'node:test';
import assert from 'node:assert';
import { spawnSequences, spawnGenealogy, poisson, random, randomRoot, handle, spawnData, DATA_COLUMNS } from '../../workers/spawn-sequences.js';

const decoder = new TextDecoder();

// The records of the generated FASTA files, as { id, seq }, in file order
function records(files) {
  const out = [];
  files.forEach(bytes => {
    const lines = decoder.decode(bytes).split('\n');
    assert.strictEqual(lines.pop(), '', 'each file ends in a line break');
    assert.strictEqual(lines.length % 2, 0, 'a header line and a sequence line each');
    for (let i = 0; i < lines.length; i += 2) {
      assert.ok(lines[i].startsWith('>'), lines[i]);
      out.push({ id: lines[i].slice(1), seq: lines[i + 1] });
    }
  });
  return out;
}

// The records with their parent and generation (from the genealogy spawnSequences returns, as
// spawnData writes it in the node list), as { id, seq, parent, generation }
function rows(out, idPrefix = 'gen-') {
  return records(out.files).map((r, i) => ({ ...r, parent: i ? idPrefix + out.parents[i] : '', generation: out.generations[i] }));
}

const differences = (a, b) => {
  let n = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++;
  return n;
};

const root = randomRoot(2100, 7);

test('each sequence names its parent and generation, the true genealogy (#472)', () => {
  const out = spawnSequences({ idPrefix: 'g-', count: 500, reference: root, rate: 0.0045, seed: 3 });
  const { parents, generations } = out;
  const seqs = rows(out, 'g-');
  assert.strictEqual(seqs.length, 500);
  assert.deepStrictEqual(seqs.map(s => s.id), Array.from({ length: 500 }, (_, i) => 'g-' + i));
  assert.deepStrictEqual(seqs[0], { id: 'g-0', seq: root, parent: '', generation: 0 }, 'the first is the root');
  const byId = new Map(seqs.map(s => [s.id, s]));
  let deeper = 0;
  seqs.slice(1).forEach((s, k) => {
    const i = k + 1, parent = byId.get(s.parent);
    assert.ok(parent, s.id + "'s parent is generated");
    assert.strictEqual(s.parent, 'g-' + parents[i]);
    assert.ok(parents[i] < i, 'a parent comes before its children');
    assert.strictEqual(s.generation, parent.generation + 1);
    assert.strictEqual(s.generation, generations[i]);
    assert.strictEqual(s.seq.length, root.length);
    assert.match(s.seq, /^[ACGT]+$/);
    if (s.generation > 1) deeper++;
  });
  assert.ok(deeper > 400, 'most sequences descend from other generated sequences, not the root');
});

test('a sequence differs from its parent by its substitutions, about rate x length of them', () => {
  const out = spawnSequences({ count: 2000, reference: root, rate: 0.0045, seed: 11 });
  const { substitutions } = out;
  const seqs = rows(out), byId = new Map(seqs.map(s => [s.id, s]));
  let total = 0, changed = 0;
  seqs.slice(1).forEach((s, k) => {
    const i = k + 1, n = substitutions[i + 1] - substitutions[i], d = differences(s.seq, byId.get(s.parent).seq);
    // (Two substitutions at one site count once, or not at all if the second undoes the first)
    assert.ok(d <= n, `${s.id}: ${d} differences from ${n} substitutions`);
    total += n;
    changed += d;
  });
  const mean = total / 1999;
  assert.ok(Math.abs(mean - 0.0045 * 2100) < 0.5, 'the mean number of substitutions is rate x length, ' + mean);
  assert.ok(changed > 0.98 * total, 'nearly every substitution changes the base');
});

test('pairwise distances are roughly normal (#472)', () => {
  const { files } = spawnSequences({ count: 1000, reference: root, rate: 0.0045, seed: 5 });
  const seqs = records(files).map(s => s.seq), r01 = random(99), d = [];
  for (let k = 0; k < 4000; k++) {
    const a = Math.floor(r01() * 1000), b = Math.floor(r01() * 1000);
    if (a !== b) d.push(differences(seqs[a], seqs[b]));
  }
  const mean = d.reduce((x, y) => x + y) / d.length;
  const sd = Math.sqrt(d.reduce((x, y) => x + (y - mean) ** 2, 0) / d.length);
  const skew = d.reduce((x, y) => x + ((y - mean) / sd) ** 3, 0) / d.length;
  const kurtosis = d.reduce((x, y) => x + ((y - mean) / sd) ** 4, 0) / d.length - 3;
  assert.ok(mean > 60 && mean < 200, 'mean ' + mean);
  assert.ok(Math.abs(skew) < 0.5, 'skewness ' + skew);
  assert.ok(Math.abs(kurtosis) < 1, 'excess kurtosis ' + kurtosis);
  // About 68% within a standard deviation, as in a normal distribution
  const within = d.filter(x => Math.abs(x - mean) <= sd).length / d.length;
  assert.ok(within > 0.6 && within < 0.76, 'within one sd: ' + within);
});

test('the same seed makes the same sequences, and another seed others', () => {
  const make = seed => records(spawnSequences({ count: 50, reference: root, rate: 0.0045, seed }).files);
  assert.deepStrictEqual(make(1), make(1));
  assert.notDeepStrictEqual(make(1), make(2));
});

test('sequences split into files of perFile sequences', () => {
  const { files } = spawnSequences({ idPrefix: 'x', count: 23, reference: 'ACGT'.repeat(10), rate: 0.05, seed: 4, perFile: 5 });
  assert.deepStrictEqual(files.map(f => records([f]).length), [5, 5, 5, 5, 3]);
  assert.deepStrictEqual(records(files).map(s => s.id), Array.from({ length: 23 }, (_, i) => 'x' + i));
});

test('a reference is used as it is: case kept, other characters never changed, line breaks dropped', () => {
  const reference = ('acgtNN--ACGT"x,y').repeat(20);
  const { files } = spawnSequences({ count: 30, reference: reference.slice(0, 7) + '\r\n' + reference.slice(7), rate: 0.05, seed: 8 });
  const seqs = records(files);
  assert.strictEqual(seqs.length, 30);
  seqs.forEach(({ seq }) => {
    assert.strictEqual(seq.length, reference.length);
    for (let i = 0; i < seq.length; i++) {
      if (!/[ACGTacgt]/.test(reference[i])) assert.strictEqual(seq[i], reference[i]);
      else assert.strictEqual(/[a-z]/.test(seq[i]), /[a-z]/.test(reference[i]), 'case is kept');
    }
  });
  // (A FASTA ID ends at a space)
  assert.throws(() => spawnSequences({ idPrefix: 'a b', count: 2, reference, rate: 0.01 }), /ID prefix/);
});

test('one sequence, or none to change, still works', () => {
  assert.deepStrictEqual(rows(spawnSequences({ count: 1, reference: 'ACGT', rate: 0.1 })), [{ id: 'gen-0', seq: 'ACGT', parent: '', generation: 0 }]);
  const same = records(spawnSequences({ count: 4, reference: 'NN--', rate: 0.1 }).files);
  assert.ok(same.every(s => s.seq === 'NN--'));
});

test('poisson draws have the mean asked for, small or large', () => {
  const r01 = random(1);
  for (const mean of [0, 3, 9.45, 120]) {
    let sum = 0;
    for (let i = 0; i < 20000; i++) sum += poisson(mean, r01);
    assert.ok(Math.abs(sum / 20000 - mean) < 0.05 * mean + 0.01, `mean ${mean}: ${sum / 20000}`);
  }
});

test('spawnGenealogy makes a tree: every parent earlier, generations one more than the parent\'s', () => {
  const g = spawnGenealogy(1000, 100, 0.05, random(2));
  assert.strictEqual(g.parents[0], -1);
  for (let i = 1; i < 1000; i++) {
    assert.ok(g.parents[i] >= 0 && g.parents[i] < i);
    assert.strictEqual(g.generations[i], g.generations[g.parents[i]] + 1);
  }
});

test('the worker replies with a FASTA blob per file and a node list, after progress', async () => {
  const replies = [];
  handle({ idPrefix: 'w-', count: 300, length: 100, rate: 0.01, seed: 1, perFile: 200 }, reply => replies.push(reply));
  const last = replies.pop();
  assert.ok(replies.length > 0 && replies.every(r => typeof r.progress === 'number' && r.progress > 0 && r.progress <= 1));
  assert.strictEqual(last.files.length, 2);
  const seqs = records(await Promise.all(last.files.map(async b => new Uint8Array(await b.arrayBuffer()))));
  assert.strictEqual(seqs.length, 300);
  assert.strictEqual(seqs[0].seq.length, 100, 'a random root of the length asked for, with no reference');
  // The node list names every sequence, with its parent (a generated sequence) and generation
  const { header, rows: nodes } = dataRows([await last.nodes.text()]);
  assert.deepStrictEqual(header, ['id', 'parent', 'generation']);
  assert.deepStrictEqual(nodes.map(r => r.id), seqs.map(s => s.id));
  const generation = new Map(nodes.map(r => [r.id, Number(r.generation)]));
  assert.deepStrictEqual(nodes[0], { id: 'w-0', parent: '', generation: '0' });
  nodes.slice(1).forEach(r => assert.strictEqual(Number(r.generation), generation.get(r.parent) + 1, r.id));
});

// The made-up data about each case (#513), parsed: a header and a row per case
const dataRows = parts => {
  const lines = parts.join('').split('\n');
  assert.strictEqual(lines.pop(), '');
  // (Values with commas are quoted: "St. Louis" has none, "Washington" none; parse the plain CSV)
  const split = line => line.match(/("([^"]|"")*"|[^,]*)(,|$)/g).slice(0, -1).map(f => f.replace(/,$/, '').replace(/^"|"$/g, '').replace(/""/g, '"'));
  const header = split(lines.shift());
  return { header, rows: lines.map(line => Object.fromEntries(split(line).map((v, i) => [header[i], v]))) };
};

test('made-up data has the columns asked for, a row per case, with the ids the sequences have (#513)', () => {
  const g = spawnGenealogy(500, 100, 0.01, random(3));
  const all = dataRows(spawnData({ idPrefix: 'gen-', parents: g.parents, demographics: true, places: true, dates: true, seed: 3 }));
  assert.deepStrictEqual(all.header, ['id', 'parent', 'generation', ...DATA_COLUMNS.demographics, ...DATA_COLUMNS.places, ...DATA_COLUMNS.dates]);
  assert.strictEqual(all.rows.length, 500);
  assert.deepStrictEqual(all.rows.slice(0, 3).map(r => r.id), ['gen-0', 'gen-1', 'gen-2']);
  for (const kind of ['demographics', 'places', 'dates']) {
    const one = dataRows(spawnData({ parents: g.parents, [kind]: true, seed: 3 }));
    assert.deepStrictEqual(one.header, ['id', 'parent', 'generation', ...DATA_COLUMNS[kind]], kind);
  }
  // The same seed makes the same data
  assert.deepStrictEqual(spawnData({ parents: g.parents, places: true, seed: 3 }), spawnData({ parents: g.parents, places: true, seed: 3 }));
});

test('made-up demographics follow the Bubbles demo\'s weights, and agree with each other', () => {
  const g = spawnGenealogy(20000, 10, 0.01, random(5));
  const { rows } = dataRows(spawnData({ parents: g.parents, demographics: true, places: true, seed: 5 }));
  const share = (field, value) => rows.filter(r => r[field] === value).length / rows.length;
  assert.ok(Math.abs(share('Sex at Birth', 'Male') - 0.81) < 0.02);
  assert.ok(Math.abs(share('Care', 'In HIV Care') - 0.73) < 0.02);
  assert.ok(Math.abs(share('Age at Diagnosis', '20-29') - 14740 / 39660) < 0.02);
  for (const r of rows) {
    assert.ok(r['Sex at Birth'] === 'Male' ? ['Cis Man', 'Trans Woman'].includes(r.Gender) : ['Cis Woman', 'Trans Man'].includes(r.Gender), r.id);
    if (r['Sex at Birth'] === 'Female') assert.ok(!r['Transmission Category'].startsWith('MSM'), r.id);
    assert.ok(['South', 'Northeast', 'West', 'Midwest'].includes(r.Region), r.id);
  }
});

test('made-up places mostly follow the case that infected them, and are real cities\' coordinates', () => {
  const g = spawnGenealogy(5000, 10, 0.01, random(7));
  const { rows } = dataRows(spawnData({ parents: g.parents, places: true, seed: 7 }));
  let same = 0;
  for (let i = 1; i < rows.length; i++) if (rows[i].City === rows[g.parents[i]].City) same++;
  // 75% copy the parent's city, and some of the rest draw it again by chance
  assert.ok(same / (rows.length - 1) > 0.72 && same / (rows.length - 1) < 0.85, String(same / rows.length));
  for (const r of rows) {
    const [lat, lon] = [Number(r.latitude), Number(r.longitude)];
    assert.ok(lat > 24 && lat < 49 && lon > -125 && lon < -66, r.id);
    assert.ok(r.State.length > 3, r.id);
  }
});

test('made-up dates follow the genealogy: exposed after the case that infected them, and in order', () => {
  const g = spawnGenealogy(3000, 10, 0.01, random(11));
  const { rows } = dataRows(spawnData({ parents: g.parents, dates: true, seed: 11 }));
  const day = text => Date.parse(text + 'T00:00:00Z');
  assert.strictEqual(rows[0].exposureDate, '2015-01-01');
  let ended = 0;
  rows.forEach((r, i) => {
    for (const f of DATA_COLUMNS.dates) if (f !== 'treatmentEnds' || r[f]) assert.match(r[f], /^\d{4}-\d\d-\d\d$/, `${r.id} ${f}`);
    if (i) assert.ok(day(r.exposureDate) > day(rows[g.parents[i]].exposureDate), r.id);
    assert.ok(day(r.riskBegins) <= day(r.exposureDate), r.id);
    assert.ok(day(r.exposureDate) < day(r.interviewDate), r.id);
    assert.ok(day(r.interviewDate) <= day(r.treatmentBegins), r.id);
    assert.ok(day(r.riskEnds) > day(r.exposureDate), r.id);
    if (r.treatmentEnds) {
      ended++;
      assert.ok(day(r.treatmentEnds) > day(r.treatmentBegins), r.id);
    }
  });
  assert.ok(ended / rows.length > 0.3 && ended / rows.length < 0.4);
});

// A deep genealogy used to date its later cases years in the future (#656): 100,000 cases ran to
// 2038. The gaps are shrunk to fit instead, the same seed still giving the same dates.
test('made-up dates stay in the past for large counts, and the same seed gives the same dates (#656)', () => {
  const g = spawnGenealogy(100000, 10, 0.01, random(3));
  const parts = spawnData({ parents: g.parents, dates: true, seed: 3 });
  const { rows } = dataRows(parts);
  const day = text => Date.parse(text + 'T00:00:00Z');
  const end = Date.UTC(2026, 0, 1);
  let latest = 0;
  rows.forEach((r, i) => {
    for (const f of DATA_COLUMNS.dates) if (r[f]) latest = Math.max(latest, day(r[f]));
    if (i) assert.ok(day(r.exposureDate) > day(rows[g.parents[i]].exposureDate), r.id);
  });
  assert.ok(latest < end, 'the latest date is ' + new Date(latest).toISOString().slice(0, 10));
  assert.strictEqual(rows[0].exposureDate, '2015-01-01');
  assert.deepStrictEqual(spawnData({ parents: g.parents, dates: true, seed: 3 }), parts);
  // A small run keeps the full gaps, and its dates end in the past too
  const small = dataRows(spawnData({ parents: spawnGenealogy(200, 10, 0.01, random(3)).parents, dates: true, seed: 3 })).rows;
  assert.ok(small.every(r => DATA_COLUMNS.dates.every(f => !r[f] || day(r[f]) < end)));
});

test('the worker adds the data when asked, and not otherwise', async () => {
  const run = message => { const replies = []; handle({ idPrefix: 'w-', count: 50, length: 30, rate: 0.01, seed: 2, ...message }, r => replies.push(r)); return replies.pop(); };
  assert.deepStrictEqual(dataRows([await run({}).nodes.text()]).header, ['id', 'parent', 'generation']);
  assert.deepStrictEqual(dataRows([await run({ data: { demographics: false, places: false, dates: false } }).nodes.text()]).header, ['id', 'parent', 'generation']);
  const { rows, header } = dataRows([await run({ data: { dates: true } }).nodes.text()]);
  assert.deepStrictEqual(header, ['id', 'parent', 'generation', ...DATA_COLUMNS.dates]);
  assert.deepStrictEqual(rows.map(r => r.id), Array.from({ length: 50 }, (_, i) => 'w-' + i));
});
