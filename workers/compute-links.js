// @ts-check
import init, { SequenceSet } from '../vendor/bx_distance_models.mjs';
import { debugTime, serve } from './serve.js';
import { openStore } from '../src/opfs-store.js';
import { SUBDIRECTORY, writeRows } from '../src/distance-store.js';
import { sequencesOf } from '../src/shared-sequences.js';
import { thresholdCut, widenedCut, withinCut } from '../src/threshold.js';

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
 const { metrics, mode, fraction, rowStart, rowEnd } = data;
 // Strings, or packed in shared memory where the page is cross-origin isolated (#481)
 const seqs = sequencesOf(data.seqs);
 const thresholds = data.thresholds ? data.thresholds.map(parseFloat) : null;

 const hivtrace = mode === 'hivtrace-g';
 const set = new SequenceSet(seqs, hivtrace ? 'resolve' : mode,
  hivtrace ? { maxAmbiguityFraction: fraction } : undefined);
 const results = metrics.map((metric, m) => {
  const threshold = thresholds && thresholds[m];
  // Float32 is what the graph stores, and halves the transfer
  if (threshold === null || threshold === undefined) return { distances: Float32Array.from(set.distances(metric, rowStart, rowEnd)) };
  const links = set.links(metric, widenedCut(thresholdCut(threshold)), rowStart, rowEnd);
  const part = withinThreshold(links, threshold);
  links.free();
  return part;
 });
 set.free();
 return results;
}

// The pairs of a links() result that are within the threshold as the graph reads it, in Float32
// (#623): links() was asked for a little more, so the pairs that don't round to a Float32 at or
// under the threshold are dropped here. Returns { source, target, distance } as arrays.
export function withinThreshold(links, threshold) {
 const cut = thresholdCut(threshold);
 const kept = [];
 for (let k = 0; k < links.distance.length; k++) if (withinCut(links.distance[k], cut)) kept.push(k);
 return {
  source: Uint32Array.from(kept, k => links.source[k]),
  target: Uint32Array.from(kept, k => links.target[k]),
  distance: Float64Array.from(kept, k => links.distance[k])
 };
}

// Writes every distance of rows [rowStart, rowEnd), for each metric, to its own file in
// `directory` (data.files, one per metric; src/distance-store.js writeRows, #468), row-major
// Float32. Slower than links() (which stops on a pair that can't pass), so the page runs it
// in the background, after the links are shown. Resolves to { stored: true }, or
// { stored: false, reason: 'unsupported' | 'quota' | 'error', message }.
export async function storeDistances(data, directory) {
 const { metrics, mode, fraction, rowStart, rowEnd, files } = data;
 const seqs = sequencesOf(data.seqs);
 const hivtrace = mode === 'hivtrace-g';
 const set = new SequenceSet(seqs, hivtrace ? 'resolve' : mode,
  hivtrace ? { maxAmbiguityFraction: fraction } : undefined);
 try {
  // A count of differing sites can't pass the longest sequence's length, which decides if it fits 16 bits (#501)
  let limit = 0;
  for (const seq of seqs) if (seq.length > limit) limit = seq.length;
  return await writeRows(directory, files, { n: seqs.length, rowStart, rowEnd, counts: data.counts, limit },
   (a, b) => metrics.map(metric => Float32Array.from(set.distances(metric, a, b))));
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
