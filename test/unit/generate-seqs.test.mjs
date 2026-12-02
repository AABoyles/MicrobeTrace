// Unit tests for workers/spawn-sequences.js, the Generate button's sequences, which evolve
// from one another (#472) and are written straight to CSV bytes in a worker (#473).
// Run with: npm test
import test from 'node:test';
import assert from 'node:assert';
import { spawnSequences, spawnGenealogy, poisson, random, randomRoot, handle } from '../../workers/spawn-sequences.js';

const decoder = new TextDecoder();

// The rows of the generated files, as { id, seq, parent, generation }
function rows(files) {
  const out = [];
  files.forEach(bytes => {
    const lines = decoder.decode(bytes).split('\n');
    assert.strictEqual(lines.pop(), '', 'each file ends in a line break');
    assert.strictEqual(lines.shift(), 'id,seq,parent,generation');
    lines.forEach(line => {
      const [id, seq, parent, generation] = line.split(',');
      out.push({ id, seq, parent, generation: Number(generation) });
    });
  });
  return out;
}

const differences = (a, b) => {
  let n = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++;
  return n;
};

const root = randomRoot(2100, 7);

test('each sequence names its parent and generation, the true genealogy (#472)', () => {
  const { files, parents, generations } = spawnSequences({ idPrefix: 'g-', count: 500, reference: root, rate: 0.0045, seed: 3 });
  const seqs = rows(files);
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
  const { files, substitutions } = spawnSequences({ count: 2000, reference: root, rate: 0.0045, seed: 11 });
  const seqs = rows(files), byId = new Map(seqs.map(s => [s.id, s]));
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
  const seqs = rows(files).map(s => s.seq), r01 = random(99), d = [];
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
  const make = seed => rows(spawnSequences({ count: 50, reference: root, rate: 0.0045, seed }).files);
  assert.deepStrictEqual(make(1), make(1));
  assert.notDeepStrictEqual(make(1), make(2));
});

test('rows split into files of perFile rows, each with its own header', () => {
  const { files } = spawnSequences({ idPrefix: 'x', count: 23, reference: 'ACGT'.repeat(10), rate: 0.05, seed: 4, perFile: 5 });
  assert.deepStrictEqual(files.map(f => rows([f]).length), [5, 5, 5, 5, 3]);
  assert.deepStrictEqual(rows(files).map(s => s.id), Array.from({ length: 23 }, (_, i) => 'x' + i));
});

test('a reference is used as it is: case kept, other characters never changed, quoted for CSV', () => {
  const reference = 'acgtNN--ACGT"x,y'.repeat(20);
  const { files } = spawnSequences({ count: 30, reference, rate: 0.05, seed: 8 });
  const text = decoder.decode(files[0]);
  const lines = text.split('\n').slice(1, -1);
  assert.strictEqual(lines.length, 30);
  lines.forEach(line => {
    const quoted = line.slice(line.indexOf(',') + 1, line.lastIndexOf(',', line.lastIndexOf(',') - 1));
    assert.ok(quoted.startsWith('"') && quoted.endsWith('"'));
    const seq = quoted.slice(1, -1).replace(/""/g, '"');
    assert.strictEqual(seq.length, reference.length);
    for (let i = 0; i < seq.length; i++) {
      if (!/[ACGTacgt]/.test(reference[i])) assert.strictEqual(seq[i], reference[i]);
      else assert.strictEqual(/[a-z]/.test(seq[i]), /[a-z]/.test(reference[i]), 'case is kept');
    }
  });
  assert.throws(() => spawnSequences({ idPrefix: 'a,b', count: 2, reference, rate: 0.01 }), /ID prefix/);
});

test('one sequence, or none to change, still works', () => {
  assert.deepStrictEqual(rows(spawnSequences({ count: 1, reference: 'ACGT', rate: 0.1 }).files), [{ id: 'gen-0', seq: 'ACGT', parent: '', generation: 0 }]);
  const same = rows(spawnSequences({ count: 4, reference: 'NN--', rate: 0.1 }).files);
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

test('the worker replies with a blob per file, after progress', async () => {
  const replies = [];
  handle({ idPrefix: 'w-', count: 300, length: 100, rate: 0.01, seed: 1, perFile: 200 }, reply => replies.push(reply));
  const last = replies.pop();
  assert.ok(replies.length > 0 && replies.every(r => typeof r.progress === 'number' && r.progress > 0 && r.progress <= 1));
  assert.strictEqual(last.files.length, 2);
  const seqs = rows(await Promise.all(last.files.map(async b => new Uint8Array(await b.arrayBuffer()))));
  assert.strictEqual(seqs.length, 300);
  assert.strictEqual(seqs[0].seq.length, 100, 'a random root of the length asked for, with no reference');
});
