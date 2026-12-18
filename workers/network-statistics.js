// @ts-check
// The Network Statistics view's measures (#572). The quick ones (counts, degrees, density,
// components and the clusters' sizes) take one pass over the links, so the page works them out
// itself with quickStatistics; the ones that search from every node (betweenness, closeness, path
// lengths and diameters) and the iterative ones (eigenvector, PageRank) and the clustering
// coefficient are done here, with progress. The page imports this file for its helpers too:
// importing it starts nothing.
//
// The network is sent as compressed rows (toCSR): offsets[x]..offsets[x+1] index the neighbours of
// node x in targets, as Uint32Arrays, so it crosses to the worker as two transferred buffers.
// The algorithms are in src/network-algorithms.js; this file only assembles them.
import { serve } from './serve.js';
import {
  brandesFrom, clusteringCoefficient, connectedComponents, degreeSummary, degrees, density,
  eigenvectorCentrality, meanDegree, pageRank, sampleNodes
} from '../src/network-algorithms.js';

/** @typedef {import('../src/network-algorithms.js').Network} Network */

/**
 * The network as compressed rows
 * @param {Network} net
 */
export function toCSR(net) {
  const n = net.nbr.length;
  const offsets = new Uint32Array(n + 1);
  for (let x = 0; x < n; x++) offsets[x + 1] = offsets[x] + net.nbr[x].length;
  const targets = new Uint32Array(offsets[n]);
  for (let x = 0; x < n; x++) targets.set(net.nbr[x], offsets[x]);
  return { offsets, targets };
}

/**
 * The network from compressed rows (without the links' edge numbers, which nothing here needs)
 * @param {ArrayLike<number>} offsets
 * @param {ArrayLike<number>} targets
 * @returns {Network}
 */
export function fromCSR(offsets, targets) {
  const n = offsets.length - 1;
  const nbr = new Array(n), eds = new Array(n);
  for (let x = 0; x < n; x++) {
    nbr[x] = Array.from({ length: offsets[x + 1] - offsets[x] }, (_, i) => targets[offsets[x] + i]);
    eds[x] = [];
  }
  return { nbr, eds };
}

/**
 * What one pass over the links gives: the summary's counts and density, the degree distribution,
 * and each cluster's size, links, density and mean degree. clusterOf[x] is node x's cluster (null
 * or undefined for none: such nodes are left out of the clusters, not of the rest).
 * @param {Network} net
 * @param {ArrayLike<any>} clusterOf
 */
export function quickStatistics(net, clusterOf) {
  const n = net.nbr.length;
  const degree = degrees(net);
  let ends = 0;
  for (let x = 0; x < n; x++) ends += degree[x];
  const links = ends / 2;
  const components = connectedComponents(net);
  /** @type {Map<any, { cluster: any, nodes: number, ends: number }>} */
  const groups = new Map();
  for (let x = 0; x < n; x++) {
    const c = clusterOf[x];
    if (c === null || c === undefined) continue;
    let group = groups.get(c);
    if (!group) groups.set(c, group = { cluster: c, nodes: 0, ends: 0 });
    group.nodes++;
    // (A link between two clusters is counted in neither: clusters are joined by none, as the
    // visible links make them, unless a filter has hidden what joined them)
    for (const y of net.nbr[x]) if (clusterOf[y] === c) group.ends++;
  }
  const clusters = Array.from(groups.values(), ({ cluster, nodes, ends }) => ({
    cluster, nodes, links: ends / 2, density: density(nodes, ends / 2), meanDegree: meanDegree(nodes, ends / 2)
  }));
  return {
    nodes: n, links, density: density(n, links), meanDegree: meanDegree(n, links),
    components: components.sizes.length, largestComponent: n ? components.sizes[components.largest] : 0,
    isolated: degree.reduce((k, d) => k + (d ? 0 : 1), 0),
    degree, degreeSummary: degreeSummary(degree), clusters
  };
}

/**
 * The longest shortest path within each cluster: the greatest eccentricity of its members. A
 * cluster is a union of components of the visible network, so a member's eccentricity is reached
 * within it. null for a cluster none of whose members was searched from.
 * @param {ArrayLike<number>} eccentricity -1 for a node not searched from
 * @param {ArrayLike<any>} clusterOf
 */
export function clusterDiameters(eccentricity, clusterOf) {
  const out = new Map();
  for (let x = 0; x < eccentricity.length; x++) {
    const c = clusterOf[x];
    if (c === null || c === undefined) continue;
    const e = eccentricity[x] >= 0 ? eccentricity[x] : null;
    const was = out.has(c) ? out.get(c) : null;
    out.set(c, e === null ? was : was === null ? e : Math.max(was, e));
  }
  return out;
}

/**
 * The measures that take a while. With sample (a number of sources) less than the connected
 * nodes, betweenness, closeness, the diameters and the mean path length are estimates from that
 * many sources (see brandesFrom); the rest are exact either way.
 * @param {Network} net
 * @param {{ sample?: number, seed?: number }} [options]
 * @param {(fraction: number) => void} [onProgress]
 */
export function heavyStatistics(net, { sample = 0, seed = 1 } = {}, onProgress) {
  const n = net.nbr.length;
  const connected = [];
  for (let x = 0; x < n; x++) if (net.nbr[x].length) connected.push(x);
  const sources = sample > 0 && sample < connected.length ? sampleNodes(connected, sample, seed) : connected;
  // The searches are most of the work: they take the bar to 90%, the rest the last tenth
  let reported = -1;
  const report = fraction => {
    const step = Math.floor(fraction * 100);
    if (onProgress && step !== reported) { reported = step; onProgress(fraction); }
  };
  const paths = brandesFrom(net, sources, (done, total) => report(0.9 * done / total));
  const clustering = clusteringCoefficient(net);
  report(0.95);
  const eigenvector = eigenvectorCentrality(net);
  const rank = pageRank(net);
  report(1);
  return {
    betweenness: paths.betweenness, closeness: paths.closeness, eccentricity: paths.eccentricity,
    eigenvector, pageRank: rank, clustering: clustering.local, averageClustering: clustering.average,
    diameter: paths.diameter, averagePathLength: paths.averagePathLength,
    sources: paths.sources, connected: paths.connected, exact: paths.exact
  };
}

/**
 * @param {import('./messages.js').WorkerRequest<'workers/network-statistics.js'>} message
 * @param {(reply: any, transfer?: Transferable[]) => void} post
 */
export function handle({ offsets, targets, sample, seed }, post) {
  const result = heavyStatistics(fromCSR(offsets, targets), { sample, seed }, progress => post({ progress }));
  post(result, [result.betweenness, result.closeness, result.eccentricity, result.eigenvector, result.pageRank, result.clustering].map(a => a.buffer));
}

serve(handle);
