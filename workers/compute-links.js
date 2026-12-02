import init, { SequenceSet } from '../vendor/bx_distance_models.mjs';
import { debugTime, serve } from './serve.js';
import { openStore } from '../src/opfs-store.js';
import { SUBDIRECTORY, pairsIn } from '../src/distance-store.js';

// Computes genetic distances with bx-distance-models (WebAssembly) for rows
// [rowStart, rowEnd) of the upper triangle of the pairwise matrix: pairs (i, j),
// i < j, row by row. MT.computeLinks splits the rows across several of these
// workers and concatenates their results.
//
// mode is one of HIV-TRACE's `tn93 -a` modes ('skip', 'resolve', 'average' or
// 'gapmm') or 'hivtrace-g', which is `tn93 -a resolve -g F` (F is `fraction`):
// each pair is resolved, unless the sites resolution touched are at least F of
// its compared sites, in which case it is averaged. bx-distance-models decides
// that pair by pair, as tn93 does.
//
// metrics are computed from one parsed set of sequences, and returned in
// order as results. With thresholds (one per metric), only the pairs at or
// under a metric's threshold are returned for it (as source, target and
// distance arrays). Without, every pair's distance is (Float32).

// Starts the WebAssembly, once. A browser fetches it by URL; Node can't fetch a file:
// URL, so a test passes the .wasm's bytes (#334).
let ready = null;
export function load(wasm = new URL('../vendor/bx_distance_models_bg.wasm', import.meta.url)) {
 return ready || (ready = init({ module_or_path: wasm }));
}

export function computeLinks(data) {
 const { seqs, metrics, mode, fraction, rowStart, rowEnd } = data;
 const thresholds = data.thresholds ? data.thresholds.map(parseFloat) : null;

 const hivtrace = mode === 'hivtrace-g';
 const set = new SequenceSet(seqs, hivtrace ? 'resolve' : mode,
  hivtrace ? { maxAmbiguityFraction: fraction } : undefined);
 const results = metrics.map((metric, m) => {
  const threshold = thresholds && thresholds[m];
  // Float32 is what the graph stores, and halves the transfer
  if (threshold === null || threshold === undefined) return { distances: Float32Array.from(set.distances(metric, rowStart, rowEnd)) };
  const links = set.links(metric, threshold, rowStart, rowEnd);
  const part = { source: links.source, target: links.target, distance: links.distance };
  links.free();
  return part;
 });
 set.free();
 return results;
}

// Pairs computed and written at a time while storing (4 million: 32 MB as Float64, 16 MB
// as Float32), so a worker's run of rows is never in memory whole
const STORE_CHUNK = 1 << 22;

// Writes every distance of rows [rowStart, rowEnd), for each metric, to its own file in
// `directory` (data.files, one per metric; src/distance-store.js, #468), row-major Float32.
// Each file is this worker's alone, so its sync access handle (exclusive in Chromium) is
// never wanted by another. Slower than links() (which stops on a pair that can't pass), so
// the page runs it in the background, after the links are shown. Resolves to { stored: true },
// or { stored: false, reason: 'unsupported' | 'quota' | 'error', message }.
export async function storeDistances(data, directory) {
 const { seqs, metrics, mode, fraction, rowStart, rowEnd, files } = data;
 const n = seqs.length;
 const hivtrace = mode === 'hivtrace-g';
 const set = new SequenceSet(seqs, hivtrace ? 'resolve' : mode,
  hivtrace ? { maxAmbiguityFraction: fraction } : undefined);
 try {
  for (let m = 0; m < metrics.length; m++) {
   const handle = await directory.getFileHandle(files[m], { create: true });
   if (typeof handle.createSyncAccessHandle !== 'function') return { stored: false, reason: 'unsupported', message: 'This browser cannot write files from a worker.' };
   const access = await handle.createSyncAccessHandle();
   try {
    access.truncate(0);
    let at = 0;
    for (let a = rowStart, b; a < rowEnd; a = b) {
     // At least one row, then as many as fit in a chunk
     b = a + 1;
     let pairs = n - 1 - a;
     while (b < rowEnd && pairs + (n - 1 - b) <= STORE_CHUNK) pairs += n - 1 - b++;
     const values = Float32Array.from(set.distances(metrics[m], a, b));
     const written = access.write(values, { at });
     if (written !== values.byteLength) throw Object.assign(new Error('The disk is full.'), { name: 'QuotaExceededError' });
     at += written;
    }
    if (at !== 4 * pairsIn(n, rowStart, rowEnd)) throw new Error('Not every distance was written.');
    access.flush();
   } finally {
    access.close();
   }
  }
  return { stored: true };
 } catch (error) {
  const quota = error && (error.name === 'QuotaExceededError' || error.name === 'QuotaExceeded');
  return { stored: false, reason: quota ? 'quota' : 'error', message: (error && error.message) || String(error) };
 } finally {
  set.free();
 }
}

export async function handle(data, post) {
 await load();
 if (data.store) {
  let directory;
  try { directory = (await openStore(SUBDIRECTORY)).directory; } catch (error) {
   return post({ stored: false, reason: 'unsupported', message: (error && error.message) || String(error) });
  }
  const start = Date.now();
  const result = await storeDistances(data, directory);
  debugTime('Distances Store (rows ' + data.rowStart + '-' + data.rowEnd + ', ' + data.metrics.join(', ') + ')', start);
  return post(result);
 }
 let start = Date.now();
 const results = computeLinks(data);
 debugTime('Links Compute (rows ' + data.rowStart + '-' + data.rowEnd + ', ' + data.metrics.join(', ') + ')', start);
 const buffers = results.flatMap(r => Object.values(r).map(v => v.buffer));
 post({ results, start: Date.now() }, buffers);
}

serve(handle);
