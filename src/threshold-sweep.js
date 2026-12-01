// @ts-check
// The threshold sweep (#452), on the page's side: what the worker
// (workers/threshold-sweep.js) needs from the graph, the range swept when none is set,
// and the run itself, kept while nothing it depends on changes.
//
// The sweep counts what the network would show at each threshold: the links of the
// field the network filters on (link-sort-variable), only those kept by pruning when
// link-prune is on, links with no distance from a file with no distance column at every
// threshold (#426), and the same Float32 rounding of the threshold (#227). It doesn't
// apply the minimum cluster size or the timeline: those hide clusters and nodes after
// the clusters are found, and the sweep is about how the clusters form.
import { MTGraph } from './graph.js';
import { thresholdList } from '../workers/threshold-sweep.js';

export { thresholdList };

// The most thresholds one sweep takes
export const MAX_STEPS = 1000;

// A round step near x: 1, 2 or 5 times a power of ten
const niceStep = x => {
  const p = Math.pow(10, Math.floor(Math.log10(x)));
  const m = x / p;
  return Number(((m <= 1.0001 ? 1 : m <= 2.0001 ? 2 : m <= 5.0001 ? 5 : 10) * p).toPrecision(1));
};

/**
 * The range swept when none is set: from 0 to twice the metric's default threshold
 * (0 to 0.03 for TN93, in steps of 0.0005), or else twice the current threshold, or
 * else the largest finite value; in about 60 steps, whole ones for a count.
 * @param {{ threshold: number, count?: boolean } | null | undefined} metric
 * @param {number} threshold the current link threshold
 * @param {number} largest the largest finite value of the field (or -Infinity)
 */
export function defaultRange(metric, threshold, largest) {
  let base = metric ? metric.threshold : threshold > 0 ? threshold : largest > 0 ? largest / 2 : 0.5;
  if (!(base > 0) || !Number.isFinite(base)) base = 0.5;
  const to = Number((2 * base).toPrecision(6));
  const step = metric && metric.count ? Math.max(1, niceStep(to / 60)) : niceStep(to / 60);
  return { from: 0, to, step };
}

/**
 * What the worker needs (its message, and the buffers to transfer), from the graph and
 * the session's node IDs. Copies, so the graph keeps its own arrays.
 * @param {MTGraph} g
 * @param {string[]} nodeIds
 * @param {string} field
 * @param {boolean} nnOnly
 * @param {Float64Array} thresholds
 */
export function sweepInput(g, nodeIds, field, nnOnly, thresholds) {
  // A node of the session the graph hasn't met is a singleton (MT.tagClusters adds it)
  let missing = 0;
  const present = new Uint8Array(g.nodeCount);
  nodeIds.forEach(id => {
    const x = g.index.get('' + id);
    if (x === undefined) missing++;
    else present[x] = 1;
  });
  const m = g.m;
  const src = g.src.slice(0, m), tgt = g.tgt.slice(0, m), flags = g.flags.slice(0, m);
  const values = new Float64Array(m).fill(NaN);
  const col = g.columns.get(field);
  if (col && col.numeric) {
    values.set(col.data.subarray(0, Math.min(m, col.data.length)));
  } else if (col) {
    // Text values compare as numbers, as computeVisible's <= compares them
    for (let e = 0; e < m && e < col.data.length; e++) {
      const v = col.data[e];
      if (v != null) values[e] = Number(v);
    }
  }
  const tri = g.denseValues(field);
  let dense = null;
  /** @type {ArrayBufferLike[]} */
  const transfer = [src.buffer, tgt.buffer, flags.buffer, values.buffer, present.buffer];
  if (tri && g.dense) {
    /** @type {Uint32Array | null} */
    let nn = null;
    if (nnOnly) {
      const kept = [];
      g.implicitFlags.forEach((f, k) => { if (f & MTGraph.NN) kept.push(k); });
      nn = Uint32Array.from(kept);
    }
    dense = { rows: g.dense.rows.slice(), tri: tri.slice(), shadow: g.dense.shadow.slice(), nn };
    transfer.push(dense.rows.buffer, dense.tri.buffer, dense.shadow.buffer);
    if (nn) transfer.push(nn.buffer);
  }
  const message = {
    thresholds: Float64Array.from(thresholds),
    float32: !!tri,
    nodeCount: g.nodeCount,
    present, src, tgt, values, flags, nnOnly, dense
  };
  transfer.push(message.thresholds.buffer);
  return { message, transfer, missing };
}

// The worker's answer as rows, one per threshold (the CSV's columns)
export function sweepRows(result, missing = 0) {
  return Array.from(result.thresholds, (threshold, i) => ({
    threshold,
    links: result.links[i],
    clusters: result.clusters[i],
    largest_cluster: Math.max(result.largest[i], missing && !result.nodes ? 1 : 0),
    singletons: result.singletons[i] + missing
  }));
}

// The last sweep of each graph, kept while the graph, the field, pruning, the nodes and
// the range are as they were
const kept = new WeakMap();

/**
 * Runs the sweep in a worker. options: from, to, step (each defaults to defaultRange).
 * Resolves to { rows, field, pruned, range, nodes, unmeasured, storedUpTo }, or rejects
 * with a plain message when the range makes no sense.
 * @param {any} MT
 * @param {any} session
 * @param {{ from?: number | null, to?: number | null, step?: number | null }} [options]
 */
export function runThresholdSweep(MT, session, options = {}) {
  const g = session.data.graph;
  const field = MT.settings.get('link-sort-variable');
  const nnOnly = MT.settings.get('link-prune') !== 'none';
  const range = sweepRange(MT, session, options);
  const thresholds = thresholdList(range.from, range.to, range.step, MAX_STEPS);
  if (!thresholds) {
    return Promise.reject(new Error(`The sweep needs a step above 0, an end at or above its start, and at most ${MAX_STEPS.toLocaleString()} thresholds.`));
  }
  const ids = session.data.nodes.map(d => d._id);
  const key = [g.version, field, nnOnly, ids.length, range.from, range.to, range.step].join('\u0000');
  const last = kept.get(g);
  if (last && last.key === key) return last.promise;
  const storedAll = MT.settings.get('link-stored-thresholds') || {};
  const stored = Object.hasOwn(storedAll, field) ? Number(storedAll[field]) : null;
  const { message, transfer, missing } = sweepInput(g, ids, field, nnOnly, thresholds);
  const promise = MT.runWorker('workers/threshold-sweep.js', message, { transfer, name: 'The threshold sweep' }).then(result => ({
    rows: sweepRows(result, missing),
    field,
    pruned: nnOnly ? MT.settings.get('link-prune') : null,
    range,
    nodes: result.nodes + missing,
    unmeasured: result.unmeasured,
    // With sparse storage only links up to this were kept, so counts above it are too low (#228)
    storedUpTo: stored != null && Number.isFinite(stored) && stored < range.to ? stored : null
  }));
  kept.set(g, { key, promise });
  // A failed run isn't kept
  promise.catch(() => { if (kept.get(g)?.promise === promise) kept.delete(g); });
  return promise;
}

// The range to sweep: the given or stored values, and the default for the rest
export function sweepRange(MT, session, options = {}) {
  const field = MT.settings.get('link-sort-variable');
  const pick = (value, key) => value != null ? Number(value) : MT.settings.get(key) != null ? Number(MT.settings.get(key)) : null;
  const from = pick(options.from, 'threshold-sweep-from');
  const to = pick(options.to, 'threshold-sweep-to');
  const step = pick(options.step, 'threshold-sweep-step');
  let fallback = null;
  if (from == null || to == null || step == null) fallback = automaticRange(MT, session, field);
  return {
    from: from != null ? from : fallback.from,
    to: to != null ? to : fallback.to,
    step: step != null ? step : fallback.step
  };
}

// The default range for the field the network filters on
export function automaticRange(MT, session, field) {
  const metric = MT.distanceMetrics[MT.fieldMetric(field)];
  let largest = -Infinity;
  if (!metric) {
    session.data.graph.forEachValue(field, v => {
      v = Number(v);
      if (Number.isFinite(v) && v > largest) largest = v;
    });
  }
  return defaultRange(metric, Number(MT.settings.get('link-threshold')), largest);
}
