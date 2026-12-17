// @ts-check
// Measures what storing distances as Float16 instead of Float32 would change (#485): the links at the
// usual thresholds, the clusters they make, the threshold sweep, nearest neighbours and the minimum
// spanning tree, and the bytes saved. It changes nothing in the app.
//
//   node scripts/measure-float16.mjs [--n 800]      (Node 26: Math.f16round)
//
// Datasets: the demo outbreak (real HIV sequences), generated sequences (the Generate button's
// genealogy, workers/spawn-sequences.js) at three rates, and the SNP counts of the same sequences.
// TN93 is the formula of test/golden/reference.js over plain ACGT sites (gaps are skipped pairwise).
import { readFileSync } from 'node:fs';
import { spawnSequences, randomRoot } from '../workers/spawn-sequences.js';

const i = process.argv.indexOf('--n');
const N = (i > 0 && Number(process.argv[i + 1])) || 800;
const f16 = Math.f16round;
const f32 = Math.fround;

const BASE = { A: 0, C: 1, G: 2, T: 3 };
const codes = s => Uint8Array.from(s.toUpperCase(), c => (c in BASE ? BASE[c] : -1));

// TN93 and SNP count, Float64, as the upper triangle row by row
function triangles(seqs) {
  const n = seqs.length, cs = seqs.map(codes), L = cs[0].length;
  const tn = new Float64Array(n * (n - 1) / 2), snp = new Float64Array(tn.length);
  let k = 0;
  for (let x = 0; x < n; x++) for (let y = x + 1; y < n; y++, k++) {
    const a = cs[x], b = cs[y], pi = [0, 0, 0, 0];
    let ag = 0, ct = 0, tv = 0, sites = 0;
    for (let p = 0; p < L; p++) {
      const u = a[p], v = b[p];
      if (u < 0 || v < 0) continue;
      sites++; pi[u]++; pi[v]++;
      if (u === v) continue;
      const m = u + v * 4;
      if (m === 2 + 0 * 4 || m === 0 + 2 * 4) ag++; // A<->G
      else if (m === 1 + 3 * 4 || m === 3 + 1 * 4) ct++; // C<->T
      else tv++;
    }
    snp[k] = ag + ct + tv;
    const P1 = ag / sites, P2 = ct / sites, Q = tv / sites;
    const [pA, pC, pG, pT] = pi.map(f => f / (2 * sites)), gR = pA + pG, gY = pC + pT;
    const k1 = 2 * pA * pG / gR, k2 = 2 * pC * pT / gY;
    const k3 = 2 * (gR * gY - pA * pG * gY / gR - pC * pT * gR / gY);
    tn[k] = -k1 * Math.log(1 - P1 / k1 - Q / (2 * gR)) - k2 * Math.log(1 - P2 / k2 - Q / (2 * gY)) -
      k3 * Math.log(1 - Q / (2 * gR * gY));
  }
  return { n, tn, snp };
}

// Union-find clusters of the pairs at or under t: the size of each node's cluster
function clusterLabels(n, values, t) {
  const parent = Int32Array.from({ length: n }, (_, x) => x);
  const find = x => { while (parent[x] !== x) x = parent[x] = parent[parent[x]]; return x; };
  let k = 0, links = 0;
  for (let x = 0; x < n; x++) for (let y = x + 1; y < n; y++, k++) {
    if (values[k] <= t) { links++; parent[find(x)] = find(y); }
  }
  return { links, label: Array.from({ length: n }, (_, x) => find(x)) };
}
// Whether two labelings are the same partition
function samePartition(a, b) {
  const m = new Map(), r = new Map();
  for (let x = 0; x < a.length; x++) {
    if (m.has(a[x]) ? m.get(a[x]) !== b[x] : false) return false;
    if (r.has(b[x]) ? r.get(b[x]) !== a[x] : false) return false;
    m.set(a[x], b[x]); r.set(b[x], a[x]);
  }
  return true;
}

// Nearest neighbour of each node (first lowest wins), and the MST by Prim (ties to the lowest index)
function nearest(n, values) {
  const at = (x, y) => values[x < y ? x * n - x * (x + 1) / 2 + y - x - 1 : y * n - y * (y + 1) / 2 + x - y - 1];
  const nn = new Int32Array(n);
  for (let x = 0; x < n; x++) {
    let best = -1, bv = Infinity;
    for (let y = 0; y < n; y++) if (y !== x && (best < 0 || at(x, y) < bv)) { best = y; bv = at(x, y); }
    nn[x] = best;
  }
  const inTree = new Uint8Array(n), key = new Float64Array(n).fill(Infinity), from = new Int32Array(n).fill(-1);
  key[0] = 0;
  const edges = new Set();
  for (let c = 0; c < n; c++) {
    let u = -1;
    for (let x = 0; x < n; x++) if (!inTree[x] && (u < 0 || key[x] < key[u])) u = x;
    inTree[u] = 1;
    if (from[u] >= 0) edges.add(Math.min(u, from[u]) * n + Math.max(u, from[u]));
    for (let y = 0; y < n; y++) if (!inTree[y] && at(u, y) < key[y]) { key[y] = at(u, y); from[y] = u; }
  }
  return { nn, edges };
}

const pct = (a, b) => (b ? (100 * a / b).toFixed(4) + '%' : '0');
const rows = [];

/**
 * @param {string} name
 * @param {{ n: number, values: Float64Array, thresholds: number[], integer?: boolean }} data
 */
function measure(name, { n, values, thresholds, integer }) {
  const pairs = values.length;
  const v32 = Float32Array.from(values), v16 = Float16Array.from(values);
  let nonfinite16 = 0, changed32 = 0, changed16 = 0, maxRel = 0;
  for (let k = 0; k < pairs; k++) {
    if (v16[k] !== v32[k] && !(Number.isNaN(v16[k]) && Number.isNaN(v32[k]))) changed16++;
    if (Number.isFinite(values[k]) && !Number.isFinite(v16[k])) nonfinite16++;
    if (v32[k] !== values[k]) changed32++;
    if (values[k] > 0 && Number.isFinite(values[k])) maxRel = Math.max(maxRel, Math.abs(v16[k] - values[k]) / values[k]);
  }
  console.log(`\n== ${name}: ${n} sequences, ${pairs} pairs; ${changed16} (${pct(changed16, pairs)}) differ from their Float32 value as Float16; max relative error ${maxRel.toExponential(2)}; finite values overflowing to Infinity ${nonfinite16}`);
  console.log('threshold | links f64 | links f32 | links f16 | f16 flips (in/out vs f32) | clusters differ? | nodes in a different cluster');
  for (const t of thresholds) {
    const l64 = values.filter(v => v <= t).length;
    const l32 = v32.filter(v => v <= t).length;
    let l16 = 0, gain = 0, lose = 0;
    for (let k = 0; k < pairs; k++) {
      const a = v32[k] <= t, b = v16[k] <= t;
      if (b) l16++;
      if (b && !a) gain++;
      if (a && !b) lose++;
    }
    const c32 = clusterLabels(n, v32, t), c16 = clusterLabels(n, v16, t);
    const same = samePartition(c32.label, c16.label);
    let moved = 0;
    if (!same) {
      const size = new Map();
      c32.label.forEach(l => size.set(l, (size.get(l) || 0) + 1));
      const size16 = new Map();
      c16.label.forEach(l => size16.set(l, (size16.get(l) || 0) + 1));
      for (let x = 0; x < n; x++) if (size.get(c32.label[x]) !== size16.get(c16.label[x])) moved++;
    }
    console.log(`${t} | ${l64} | ${l32} | ${l16} | +${gain}/-${lose} | ${same ? 'identical' : 'DIFFERENT'} | ${moved}`);
    rows.push({ name, t, l64, l32, l16, gain, lose, same });
  }
  if (!integer) {
    // The sweep (#452) is the same counts over many thresholds: how many of 0.0005..0.05 steps differ
    let differ = 0, steps = 0;
    const differing = [];
    for (let t = 0.0005; t <= 0.05 + 1e-12; t += 0.0005) {
      steps++;
      const th = Number(t.toFixed(4));
      let a = 0, b = 0;
      for (let k = 0; k < pairs; k++) { if (v32[k] <= th) a++; if (v16[k] <= th) b++; }
      if (a !== b) { differ++; differing.push(th + ':' + (b - a > 0 ? '+' : '') + (b - a)); }
    }
    console.log(`sweep 0.0005..0.05 step 0.0005: ${differ} of ${steps} thresholds have a different link count under Float16${differing.length ? ' (' + differing.join(', ') + ')' : ''}`);
  }
  if (n <= 1500) {
    const a = nearest(n, v32), b = nearest(n, v16);
    let nnDiff = 0;
    for (let x = 0; x < n; x++) if (a.nn[x] !== b.nn[x]) nnDiff++;
    const common = [...a.edges].filter(e => b.edges.has(e)).length;
    console.log(`nearest neighbour differs for ${nnDiff} of ${n} nodes; MST edges shared ${common} of ${n - 1}`);
  }
  console.log(`size: Float32 ${(pairs * 4 / 1e6).toFixed(2)} MB, Float16 ${(pairs * 2 / 1e6).toFixed(2)} MB`);
}

const TN93_T = [0.005, 0.01, 0.015, 0.02, 0.05];

// Demo outbreak: real sequences, and its distance matrix as MicrobeTrace shows it
{
  const seqs = readFileSync(new URL('../demo/Demo_outbreak_Sequences.fas', import.meta.url), 'utf8')
    .split('>').slice(1).map(b => b.split('\n').slice(1).join('').trim());
  const { n, tn, snp } = triangles(seqs);
  measure('demo outbreak TN93', { n, values: tn, thresholds: TN93_T });
  measure('demo outbreak SNPs', { n, values: snp, thresholds: [0, 1, 2, 3, 5, 10], integer: true });
}

// Generated sequences (the Generate button): a 2,100-site root and three substitution rates
for (const rate of [0.0005, 0.002, 0.0045]) {
  const { files } = spawnSequences({ count: N, reference: randomRoot(2100, 7), rate, seed: 5 });
  const text = new TextDecoder().decode(files[0]);
  const seqs = text.trim().split('\n').filter((_, i) => i % 2 === 1); // (FASTA: every other line)
  const { n, tn, snp } = triangles(seqs);
  measure(`generated rate ${rate} TN93`, { n, values: tn, thresholds: TN93_T });
  // p-distance (SNPs / sites): a pair of 21 SNPs in 2,100 sites is exactly 0.01, 105 is exactly 0.05, so
  // a threshold typed as 0.05 sits exactly on a pair's value; Float16 of that value is above 0.05
  const p = Float64Array.from(snp, v => v / seqs[0].length);
  measure(`generated rate ${rate} p-distance (SNPs / 2100 sites)`, { n, values: p, thresholds: [0.005, 0.01, 0.015, 0.02, 0.05] });
  if (rate === 0.0045) measure(`generated rate ${rate} SNPs`, { n, values: snp, thresholds: [5, 10, 20, 50, 100], integer: true });
}

// Integers past 2048, saturated and missing values: the edge cases of the format
{
  const ints = Float64Array.from({ length: 5000 }, (_, k) => 2000 + k % 120);
  const v16 = Float16Array.from(ints);
  const bad = [...ints].filter((v, k) => v16[k] !== v).length;
  console.log(`\nintegers 2000..2119 stored as Float16: ${bad} of ${ints.length} change (exact only up to 2048; 2049 -> ${f16(2049)}, 2051 -> ${f16(2051)}, 4097 -> ${f16(4097)})`);
  console.log(`edge values: NaN -> ${f16(NaN)}, Infinity -> ${f16(Infinity)}, 1.7 -> ${f16(1.7)}, 65504 -> ${f16(65504)}, 70000 -> ${f16(70000)} (overflow), 1e-8 -> ${f16(1e-8)} (underflow to 0; the smallest nonzero is ${f16(6e-8)})`);
  console.log(`Float32 vs Float16 of a threshold: 0.015 -> ${f32(0.015)} vs ${f16(0.015)}`);
}

// Which distances are ambiguous: the ones whose Float16 neighbours straddle a threshold
console.log('\nWhy: Float16 steps at 0.0150 are', (f16(0.0151) - f16(0.0149)) / 2, 'wide near 0.015 (relative 2^-11), so a distance within about 0.0000075 of a threshold can land on the other side.');
const total = rows.reduce((s, r) => s + (r.gain || r.lose ? 1 : 0), 0);
console.log(`\n${total} of ${rows.length} (dataset, threshold) cases had at least one link flip under Float16.`);
