// @ts-check
// The threshold sweep (#452): how many links, clusters (two or more nodes), the largest
// cluster and singletons the network has at each of a range of link thresholds. One pass
// puts each link in the first threshold that admits it, then union-find adds the links
// threshold by threshold, keeping the counts as components merge. That is one scan of
// the distances and nearly linear work after it, rather than a network built per step.
import { debugTime, serve } from './serve.js';
import { thresholdCut } from '../src/threshold.js';

// The decimals of a number as written (0.0005 -> 4, 1e-7 -> 7, 16 -> 0)
const decimals = x => {
  const [mantissa, exponent] = String(x).toLowerCase().split('e');
  const places = (mantissa.split('.')[1] || '').length - Number(exponent || 0);
  return Math.max(0, places);
};

// The thresholds from `from` to `to` (both included, when a step lands on it) in steps
// of `step`, rounded to the decimals of the three, so 0.0005 * 30 is 0.015 and not
// 0.015000000000000001 (which a link at 0.015 would fall under). At most `max` of
// them; null when the range makes no sense.
export function thresholdList(from, to, step, max = 1000) {
  if (![from, to, step].every(Number.isFinite) || step <= 0 || to < from) return null;
  const count = Math.floor((to - from) / step + 1e-9) + 1;
  if (count > max) return null;
  const places = Math.min(15, Math.max(decimals(from), decimals(to), decimals(step)));
  const out = new Float64Array(count);
  for (let i = 0; i < count; i++) out[i] = Number((from + i * step).toFixed(places));
  return out;
}

// Grows a typed array to hold at least size values
const grow = (array, size) => {
  if (size <= array.length) return array;
  const out = new /** @type {any} */ (array.constructor)(Math.max(size, array.length * 2, 1024));
  out.set(array);
  return out;
};

/**
 * The sweep. `input` is what src/threshold-sweep.js gathers from the graph:
 * - thresholds: ascending thresholds, judged in Float32 as MTGraph.computeVisible judges
 *   them, whatever the storage (#227, #623);
 * - nodeCount, and present: 1 for each node of the graph that is a node of the session
 *   (only those are counted in clusters, as MT.tagClusters counts them);
 * - src, tgt, values, flags: the explicit links (values NaN where a link has none);
 * - nnOnly: only links flagged as kept by pruning (MTGraph.NN) count;
 * - dense: null, or the computed distances: rows (graph node of each row), tri (the
 *   condensed triangle), shadow (pairs that are explicit links, a bit each) and, with
 *   nnOnly, nn: the positions in tri of the pairs flagged as kept.
 * A link with no value counts at every threshold if it is flagged unmeasured (a file
 * with no distance column, #426) and at none otherwise, as in the network. NaN never
 * passes a threshold; Infinity only an infinite one.
 * @param {any} input
 */
export function sweep(input) {
  const { thresholds, nodeCount, present, src, tgt, values, flags, nnOnly, dense } = input;
  const steps = thresholds.length;
  // Every value is judged in Float32, as the network judges it (src/threshold.js, #227, #623)
  const cut = Float64Array.from(thresholds, thresholdCut);
  const top = steps ? cut[steps - 1] : -Infinity;
  // The first threshold a value is within, or -1
  const bucketOf = v => {
    const w = Math.fround(v);
    if (!(w <= top)) return -1;
    let lo = 0, hi = steps - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (w <= cut[mid]) hi = mid;
      else lo = mid + 1;
    }
    return lo;
  };

  // The links within the largest threshold, as (a, b, bucket)
  let ea = new Uint32Array(1024), eb = new Uint32Array(1024), ek = new Uint32Array(1024), count = 0;
  const add = (a, b, k) => {
    if (count >= ea.length) {
      ea = grow(ea, count + 1);
      eb = grow(eb, count + 1);
      ek = grow(ek, count + 1);
    }
    ea[count] = a;
    eb[count] = b;
    ek[count++] = k;
  };
  const NN = 1, UNMEASURED = 4;
  let unmeasured = 0;
  for (let e = 0; e < src.length; e++) {
    const f = flags[e];
    if (nnOnly && !(f & NN)) continue;
    const v = values[e];
    let k;
    if (v !== v) {
      if (!(f & UNMEASURED)) continue;
      k = 0;
      unmeasured++;
    } else {
      k = bucketOf(v);
    }
    if (k >= 0) add(src[e], tgt[e], k);
  }
  if (dense) {
    const { rows, tri, shadow, nn } = dense;
    const n = rows.length;
    const shadowed = k => (shadow[k >> 3] >> (k & 7)) & 1;
    if (nnOnly) {
      // The pairs kept by pruning are few: find their rows from their positions
      const rowStart = new Float64Array(n);
      for (let i = 1; i < n; i++) rowStart[i] = rowStart[i - 1] + (n - i);
      for (let x = 0; x < (nn ? nn.length : 0); x++) {
        const p = nn[x];
        if (shadowed(p)) continue;
        const k = bucketOf(tri[p]);
        if (k < 0) continue;
        let lo = 0, hi = n - 2;
        while (lo < hi) {
          const mid = (lo + hi + 1) >> 1;
          if (rowStart[mid] <= p) lo = mid;
          else hi = mid - 1;
        }
        add(rows[lo + 1 + (p - rowStart[lo])], rows[lo], k);
      }
    } else {
      let p = 0;
      for (let i = 0; i < n; i++) {
        const t = rows[i];
        for (let j = i + 1; j < n; j++, p++) {
          const v = tri[p];
          // (Most pairs are beyond the range: one comparison skips them)
          if (!(v <= top) || shadowed(p)) continue;
          add(rows[j], t, bucketOf(v));
        }
      }
    }
  }

  // The links in threshold order (a counting sort by bucket)
  const start = new Uint32Array(steps + 1);
  for (let x = 0; x < count; x++) start[ek[x] + 1]++;
  for (let k = 0; k < steps; k++) start[k + 1] += start[k];
  const order = new Uint32Array(count), fill = start.slice(0, steps);
  for (let x = 0; x < count; x++) order[fill[ek[x]]++] = x;

  // Union-find by size, counting only the session's nodes
  const parent = new Int32Array(nodeCount), size = new Uint32Array(nodeCount);
  let singletons = 0, nodes = 0;
  for (let i = 0; i < nodeCount; i++) {
    parent[i] = i;
    size[i] = present[i] ? 1 : 0;
    nodes += size[i];
  }
  singletons = nodes;
  const find = i => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  let clusters = 0, largest = nodes ? 1 : 0;
  const out = {
    thresholds: Float64Array.from(thresholds),
    links: new Float64Array(steps),
    clusters: new Uint32Array(steps),
    largest: new Uint32Array(steps),
    singletons: new Uint32Array(steps),
    nodes,
    unmeasured
  };
  for (let k = 0; k < steps; k++) {
    for (let y = start[k]; y < start[k + 1]; y++) {
      const x = order[y];
      let a = find(ea[x]), b = find(eb[x]);
      if (a === b) continue;
      const sa = size[a], sb = size[b];
      if (sa < sb) [a, b] = [b, a];
      parent[b] = a;
      const s = sa + sb;
      size[a] = s;
      // What the two components were, and what they make
      singletons -= (sa === 1 ? 1 : 0) + (sb === 1 ? 1 : 0) - (s === 1 ? 1 : 0);
      clusters -= (sa > 1 ? 1 : 0) + (sb > 1 ? 1 : 0) - (s > 1 ? 1 : 0);
      if (s > largest) largest = s;
    }
    out.links[k] = start[k + 1];
    out.clusters[k] = clusters;
    out.largest[k] = largest;
    out.singletons[k] = singletons;
  }
  return out;
}

export function handle(message, post) {
  const begin = Date.now();
  const out = sweep(message);
  debugTime('Threshold Sweep', begin);
  post(out, [out.thresholds.buffer, out.links.buffer, out.clusters.buffer, out.largest.buffer, out.singletons.buffer]);
}

serve(handle);
