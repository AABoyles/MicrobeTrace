// @ts-check
// Measures four ways to keep a count metric's distances on disk (#501): Float32 as now, integers
// (Uint16, with NaN and Infinity as reserved values), and each of those in independent gzip frames
// (zlib here, as CompressionStream would in a browser). Reports size, write time (encoding and
// compressing the values, not the compute) and the time to scan for a threshold range, and checks
// every scan finds exactly what the Float32 file does. It changes nothing in the app.
//
//   node scripts/measure-count-storage.mjs [--n 5000] [--metric snps] [--rate 0.002]    (Node 26, after npm run bundle)
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import init, { SequenceSet } from '../vendor/bx_distance_models.mjs';
import { spawnSequences, randomRoot } from '../workers/spawn-sequences.js';
import { scanChunk, scanCounts, encodeCounts, pairsIn } from '../src/distance-store.js';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const N = Number(arg('n', 5000)), METRIC = arg('metric', 'snps'), RATE = Number(arg('rate', 0.002));
const FRAME = 1 << 22; // values per frame (16 MB of Float32)
await init({ module_or_path: readFileSync(new URL('../vendor/bx_distance_models_bg.wasm', import.meta.url)) });

const { files } = spawnSequences({ count: N, reference: randomRoot(2100, 7), rate: RATE, seed: 5 });
const seqs = [];
// (FASTA: every other line is a sequence)
for (const f of files) seqs.push(...new TextDecoder().decode(f).trim().split('\n').filter((_, i) => i % 2 === 1));
const n = seqs.length, pairs = pairsIn(n, 0, n);
const set = new SequenceSet(seqs, 'resolve');

// All distances as Float32, in row order
const f32 = new Float32Array(pairs);
let t = performance.now(), at = 0;
for (let a = 0; a < n; a += 64) { const d = set.distances(METRIC, a, Math.min(n, a + 64)); f32.set(d, at); at += d.length; }
console.log(`n=${n} metric=${METRIC} pairs=${pairs} compute ${(performance.now() - t).toFixed(0)} ms`);

let max = 0, fractional = 0, nan = 0, inf = 0;
for (const v of f32) { if (Number.isNaN(v)) nan++; else if (v === Infinity) inf++; else { if (v > max) max = v; if (v !== Math.floor(v)) fractional++; } }
console.log(`max ${max}, fractional ${fractional}, NaN ${nan}, Infinity ${inf}`);

// The encoding the app uses (src/distance-store.js)
const ints = encodeCounts(f32);
if (!ints) throw new Error('Not every value is a count, so the app would keep this metric as Float32.');
const bytes = a => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);

const dir = mkdtempSync(join(tmpdir(), 'count-'));
const encodings = {
  float32: { values: f32, frames: false },
  uint16: { values: ints, frames: false },
  'float32+gzip': { values: f32, frames: true },
  'uint16+gzip': { values: ints, frames: true }
};
for (const [name, e] of Object.entries(encodings)) {
  const frames = [];
  t = performance.now();
  if (e.frames) for (let x = 0; x < pairs; x += FRAME) frames.push(gzipSync(bytes(e.values.subarray(x, Math.min(pairs, x + FRAME)))));
  else frames.push(Buffer.from(bytes(e.values)));
  e.file = join(dir, name);
  writeFileSync(e.file, Buffer.concat(frames));
  e.writeMs = performance.now() - t;
  e.size = frames.reduce((s, b) => s + b.length, 0);
  e.frameSizes = frames.map(b => b.length);
}

// Scan a file for [low, high], reading it a frame at a time as the worker does
function scan(name, low, high) {
  const e = encodings[name], buf = readFileSync(e.file), out = { source: [], target: [], distance: [] };
  const cursor = { i: 0, j: 1 };
  const size = e.values.BYTES_PER_ELEMENT;
  for (let x = 0, f = 0, off = 0; x < pairs; x += FRAME, f++) {
    const count = Math.min(FRAME, pairs - x);
    let raw;
    if (e.frames) { raw = gunzipSync(buf.subarray(off, off + e.frameSizes[f])); off += e.frameSizes[f]; } else raw = buf.subarray(x * size, (x + count) * size);
    const copy = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
    if (size === 2) scanCounts(new Uint16Array(copy), cursor, n, low, high, out);
    else scanChunk(new Float32Array(copy), cursor, n, low, high, out);
  }
  return out;
}
// (Every pair at once is only tried on small sets: 200 million pairs make arrays JavaScript cannot hold)
const ranges = [[-Infinity, 16], [16, 32], [3, 3], [5.5, 9.5], ...(pairs < 5e7 ? [[-Infinity, Infinity]] : [])];
const ref = ranges.map(([l, h]) => scan('float32', l, h));
console.log('encoding           size MB   %f32  write ms  scan(-inf,16]  scan(16,32]  scan all(small) identical');
for (const name of Object.keys(encodings)) {
  const e = encodings[name], times = [];
  let same = true;
  ranges.forEach(([l, h], k) => {
    const s = performance.now(), r = scan(name, l, h);
    if (k < 2 || k === 4) times.push((performance.now() - s).toFixed(0));
    same = same && r.distance.length === ref[k].distance.length && r.distance.every((v, x) => v === ref[k].distance[x] && r.source[x] === ref[k].source[x] && r.target[x] === ref[k].target[x]);
  });
  console.log(`${name.padEnd(16)} ${(e.size / 1e6).toFixed(1).padStart(9)} ${(100 * e.size / encodings.float32.size).toFixed(0).padStart(5)}% ${e.writeMs.toFixed(0).padStart(8)} ${times.map(x => (x + ' ms').padStart(13)).join(' ')}  ${same}`);
}
rmSync(dir, { recursive: true });
