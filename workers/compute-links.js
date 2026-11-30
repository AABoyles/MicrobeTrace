import init, { SequenceSet } from '../vendor/bx_distance_models.mjs';
import { debugTime, serve } from './serve.js';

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

export async function handle(data, post) {
 await load();
 let start = Date.now();
 const results = computeLinks(data);
 debugTime('Links Compute (rows ' + data.rowStart + '-' + data.rowEnd + ', ' + data.metrics.join(', ') + ')', start);
 const buffers = results.flatMap(r => Object.values(r).map(v => v.buffer));
 post({ results, start: Date.now() }, buffers);
}

serve(handle);
