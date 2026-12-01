// Unit tests for MT.generateSeqs, the Generate button's random sequences. With MT.r01 seeded,
// its output is fixed: these pin it down, so that splitting the function into helpers (#434)
// can be checked to change nothing. They run against a real MT (createMT) with a fake env.
// Run with: npm test
import test from 'node:test';
import assert from 'node:assert';
import { createHash } from 'node:crypto';
import { createMT } from '../../src/common.js';

// A stand-in for anything common.js touches in the page as it loads
const stub = () => new Proxy(function() {}, {
  get: (t, k) => k === Symbol.toPrimitive ? () => '' : stub(),
  apply: () => stub(),
  construct: () => stub()
});
globalThis.document = stub();

// A small seeded generator (mulberry32), standing in for Math.random
function seeded(a) {
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeMT(seed) {
  const env = { session: null, temp: null };
  const MT = createMT(env);
  env.session = MT.sessionSkeleton();
  env.temp = MT.tempSkeleton();
  MT.r01 = seeded(seed);
  MT.time = () => {};
  return { MT, env };
}

const digest = seqs => createHash('sha256').update(JSON.stringify(seqs)).digest('hex').slice(0, 16);

test('generateSeqs makes the same sequences from the same random numbers', () => {
  const { MT } = makeMT(1);
  const seed = 'ATGGCAGCCAAAGACTGCTTCGGACACATAAAGCTAATGAACCCACAAAGACGTAGCACAGTATGGTACGAA'.repeat(8);
  const seqs = MT.generateSeqs('gen-', 40, 6, seed);
  assert.strictEqual(seqs.length, 40);
  assert.deepStrictEqual(seqs[0], { id: 'gen-0', seq: seed }, 'the first is the seed');
  assert.deepStrictEqual(seqs.map(s => s.id), Array.from({ length: 40 }, (_, i) => 'gen-' + i));
  assert.ok(new Set(seqs.map(s => s.seq)).size > 20, 'they differ');
  assert.strictEqual(digest(seqs), '066fabdf454e19cf');
});

test('generateSeqs starts from the reference, or a random seed of the default length', () => {
  let { MT, env } = makeMT(2);
  env.session.data.reference = 'ACGT'.repeat(50);
  assert.strictEqual(MT.generateSeqs('r', 3)[0].seq, 'ACGT'.repeat(50));
  ({ MT, env } = makeMT(3));
  const seqs = MT.generateSeqs('x', 5);
  assert.strictEqual(seqs[0].seq.length, MT.generatedSeedLength);
  assert.match(seqs[0].seq, /^[ACGT]+$/);
  assert.strictEqual(digest(seqs), '39d8ab4c1334e9e4');
});
