// @ts-check
// Algorithms on the network of links (#588), in one place for the node filters, the WebMCP query
// tools and the views that analyse the network. Pure functions: no DOM, no MT and no globals, so a
// worker can import this file as it is.
//
// The network is an adjacency list over node indexes 0..n-1:
//
//   /** @type {Network} */ ({ nbr, eds })
//
// `nbr[x]` lists the indexes of x's neighbours, one entry per link (a node linked twice to another
// lists it twice), and `eds[x][i]` is the edge (the link's index in the graph store) that joins x to
// `nbr[x][i]`. Links are undirected here. Build one with:
//
//   buildNetwork(n, edges, source, target)  from a list of edges and functions giving their ends
//   networkFromGraph(g, scope)              from the graph store (src/graph.js): its visible links
//                                           (scope "visible", the default) or every link ("all")
//   networkOfNodes(nodes, net, indexOf)     the same network re-indexed by position in a node list
//
// What it computes (x, s and t are node indexes; results are typed arrays indexed by node unless
// said otherwise):
//
//   degrees(net)                       links per node (Uint32Array)
//   bfsDistances(net, sources, max?)   links from the nearest source, -1 if unreached (Int32Array)
//   egoNetwork(net, seeds, depth)      the nodes within depth links of a seed (sorted indexes)
//   shortestPath(net, s, t, options)   the shortest path by links (by: "links", the default) or by
//                                      the summed weight (by: "weight"): {found, links, distance,
//                                      path, edges, ties}. distance is the weight summed along the
//                                      path (NaN when a link on it has none), ties how many shortest
//                                      paths there are (by links, or by weight)
//   connectedComponents(net)           {component (Int32Array), sizes, largest}
//   coreNumbers(net)                   each node's k-core number (Uint32Array)
//   kCore(net, k)                      1 for each node in the k-core (Uint8Array)
//   brandes(net)                       {betweenness, closeness, connected}, as get_centrality gives
//   eigenvectorCentrality(net, opts)   scaled so the largest is 1 (Float64Array)
//   degreeSummary(degrees)             {count, mean, median, max, singletons, distribution}
//   meanDegree(n, links), density(n, links)
//   clusteringCoefficient(net)         {local (Float64Array), average}
//   pathLengths(net)                   {diameter, averagePathLength, pairs} over connected pairs
//
// Weights come from a function of the edge. Genetic distances may be NaN (no comparable sites) or
// Infinity (saturated): by weight, a link with a NaN weight is not used and a negative one counts as
// 0; by links, the path among the shortest with the least summed weight is chosen, counting a NaN
// weight as Infinity, and its summed weight is reported as it is (NaN when a link has none).

/**
 * @typedef {{ nbr: number[][], eds: number[][] }} Network
 */

/**
 * @param {number} n the number of nodes
 * @param {Iterable<number>} edges
 * @param {(edge: number) => number} source
 * @param {(edge: number) => number} target
 * @returns {Network & { count: number }}
 */
export function buildNetwork(n, edges, source, target) {
  const nbr = new Array(n), eds = new Array(n);
  for (let i = 0; i < n; i++) { nbr[i] = []; eds[i] = []; }
  let count = 0;
  for (const e of edges) {
    const s = source(e), t = target(e);
    nbr[s].push(t); eds[s].push(e);
    nbr[t].push(s); eds[t].push(e);
    count++;
  }
  return { nbr, eds, count };
}

/**
 * The edges of the graph store: its visible links, or every link
 * @param {any} g the graph store (src/graph.js)
 * @param {'visible' | 'all'} [scope]
 * @returns {number[]}
 */
export function graphEdges(g, scope = 'visible') {
  if (scope === 'all') {
    const out = [];
    g.forEachEdge(e => { out.push(e); });
    return out;
  }
  return Array.from(g.visible.subarray(0, g.visibleCount));
}

/**
 * The network of the graph store, indexed as the store indexes its nodes (g.ids, g.index)
 * @param {any} g
 * @param {'visible' | 'all'} [scope]
 */
export function networkFromGraph(g, scope = 'visible') {
  return buildNetwork(g.nodeCount, graphEdges(g, scope), e => g.source(e), e => g.target(e));
}

/**
 * The network re-indexed by position in a list of nodes: node i of the result is nodes[i]. Nodes
 * that indexOf can't place (-1 or undefined) have no links; links to a node not in the list are
 * left out.
 * @param {any[]} nodes
 * @param {Network} net
 * @param {(node: any, i: number) => (number | undefined)} indexOf the node's index in net
 * @returns {Network}
 */
export function networkOfNodes(nodes, net, indexOf) {
  const n = nodes.length;
  const at = new Int32Array(net.nbr.length).fill(-1);
  const from = nodes.map((d, i) => {
    const x = indexOf(d, i);
    if (x === undefined || x < 0 || x >= at.length) return -1;
    at[x] = i;
    return x;
  });
  const nbr = new Array(n), eds = new Array(n);
  for (let i = 0; i < n; i++) {
    nbr[i] = []; eds[i] = [];
    const x = from[i];
    if (x < 0) continue;
    net.nbr[x].forEach((y, k) => {
      if (at[y] < 0) return;
      nbr[i].push(at[y]);
      eds[i].push(net.eds[x][k]);
    });
  }
  return { nbr, eds };
}

/** @param {Network} net */
export function degrees(net) {
  return Uint32Array.from(net.nbr, list => list.length);
}

/**
 * Links from the nearest source, breadth first. -1 for the nodes not reached (within maxDepth).
 * @param {Network} net
 * @param {number | Iterable<number>} sources
 * @param {number} [maxDepth]
 */
export function bfsDistances(net, sources, maxDepth = Infinity) {
  const n = net.nbr.length;
  const dist = new Int32Array(n).fill(-1);
  const queue = [];
  for (const s of typeof sources === 'number' ? [sources] : sources) {
    if (s >= 0 && s < n && dist[s] < 0) { dist[s] = 0; queue.push(s); }
  }
  for (let h = 0; h < queue.length; h++) {
    const v = queue[h];
    if (dist[v] >= maxDepth) continue;
    for (const w of net.nbr[v]) {
      if (dist[w] < 0) { dist[w] = dist[v] + 1; queue.push(w); }
    }
  }
  return dist;
}

/**
 * The nodes within depth links of a seed, seeds included, as sorted indexes
 * @param {Network} net
 * @param {Iterable<number>} seeds
 * @param {number} depth
 */
export function egoNetwork(net, seeds, depth) {
  const dist = bfsDistances(net, seeds, depth);
  const out = [];
  dist.forEach((d, x) => { if (d >= 0) out.push(x); });
  return out;
}

// Binary min-heap of [key, value]
class Heap {
  constructor() { /** @type {[number, number][]} */ this.a = []; }
  /** @param {number} k @param {number} v */
  push(k, v) {
    const a = this.a;
    a.push([k, v]);
    let i = a.length - 1;
    while (i) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; }
  }
  pop() {
    const a = this.a, top = a[0], last = /** @type {[number, number]} */ (a.pop());
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < a.length && a[l][0] < a[m][0]) m = l;
        if (r < a.length && a[r][0] < a[m][0]) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
  get size() { return this.a.length; }
}

/**
 * @typedef {{ found: boolean, links: number, distance: number, path: number[], edges: number[], ties: number }} PathResult
 */

/**
 * The shortest path from s to t. By links (the default): the fewest links, and among paths that
 * tie, the one with the least summed weight. By weight: the least summed weight, leaving out links
 * with a NaN weight (a negative one counts as 0). `distance` is the weight summed along the path
 * (the number of links when no weight is given), `ties` how many paths are as short.
 * @param {Network} net
 * @param {number} s
 * @param {number} t
 * @param {{ by?: 'links' | 'weight', weight?: (edge: number) => number }} [options]
 * @returns {PathResult}
 */
export function shortestPath(net, s, t, { by = 'links', weight } = {}) {
  const none = { found: false, links: 0, distance: NaN, path: [], edges: [], ties: 0 };
  const n = net.nbr.length;
  if (!(s >= 0 && s < n && t >= 0 && t < n)) return none;
  if (by === 'weight' && weight) return byWeight(net, s, t, weight, none);
  // Breadth first, counting the shortest paths to each node (sigma), and keeping the predecessor
  // with the least summed weight so far
  const w = weight || (() => 1);
  const cost = e => { const v = +w(e); return isNaN(v) ? Infinity : v; };
  const dist = new Int32Array(n).fill(-1), sigma = new Float64Array(n), best = new Float64Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1), prevEdge = new Int32Array(n).fill(-1);
  dist[s] = 0; sigma[s] = 1; best[s] = 0;
  const queue = [s];
  for (let h = 0; h < queue.length; h++) {
    const v = queue[h];
    if (dist[t] >= 0 && dist[v] >= dist[t]) break;
    net.nbr[v].forEach((y, i) => {
      if (dist[y] < 0) { dist[y] = dist[v] + 1; queue.push(y); }
      if (dist[y] !== dist[v] + 1) return;
      sigma[y] += sigma[v];
      const e = net.eds[v][i], c = best[v] + cost(e);
      if (prev[y] < 0 || c < best[y]) { best[y] = c; prev[y] = v; prevEdge[y] = e; }
    });
  }
  if (dist[t] < 0) return none;
  const path = [t], edges = [];
  for (let x = t; x !== s; x = prev[x]) { edges.unshift(prevEdge[x]); path.unshift(prev[x]); }
  const distance = weight ? edges.reduce((sum, e) => sum + (+weight(e)), 0) : edges.length;
  return { found: true, links: edges.length, distance, path, edges, ties: sigma[t] };
}

/**
 * @param {Network} net @param {number} s @param {number} t
 * @param {(edge: number) => number} weight @param {PathResult} none
 * @returns {PathResult}
 */
function byWeight(net, s, t, weight, none) {
  const dist = new Map([[s, 0]]), prev = new Map(), count = new Map([[s, 1]]), heap = new Heap();
  heap.push(0, s);
  const done = new Set();
  while (heap.size) {
    const [d, x] = heap.pop();
    if (done.has(x)) continue;
    done.add(x);
    if (x === t) break;
    net.nbr[x].forEach((y, i) => {
      if (done.has(y)) return;
      let w = +weight(net.eds[x][i]);
      if (isNaN(w)) return;
      if (w < 0) w = 0;
      const nd = d + w, old = dist.get(y);
      if (old === undefined || nd < old) {
        dist.set(y, nd); prev.set(y, [x, net.eds[x][i]]); count.set(y, count.get(x) || 0); heap.push(nd, y);
      } else if (nd === old) {
        count.set(y, (count.get(y) || 0) + (count.get(x) || 0));
      }
    });
  }
  if (!dist.has(t)) return none;
  const path = [t], edges = [];
  for (let x = t; x !== s;) { const [p, e] = prev.get(x); edges.unshift(e); path.unshift(p); x = p; }
  return { found: true, links: edges.length, distance: /** @type {number} */ (dist.get(t)), path, edges, ties: count.get(t) || 1 };
}

/**
 * The connected components, numbered in order of their first node
 * @param {Network} net
 * @returns {{ component: Int32Array, sizes: number[], largest: number }} largest is the number of
 *   the largest component (the first of those that tie), -1 when there are no nodes
 */
export function connectedComponents(net) {
  const n = net.nbr.length;
  const component = new Int32Array(n).fill(-1);
  const sizes = [];
  let largest = -1;
  for (let s = 0; s < n; s++) {
    if (component[s] >= 0) continue;
    const c = sizes.length;
    component[s] = c;
    const stack = [s];
    let size = 0;
    while (stack.length) {
      const v = /** @type {number} */ (stack.pop());
      size++;
      for (const w of net.nbr[v]) if (component[w] < 0) { component[w] = c; stack.push(w); }
    }
    sizes.push(size);
    if (largest < 0 || size > sizes[largest]) largest = c;
  }
  return { component, sizes, largest };
}

/**
 * Each node's core number: the largest k for which it is in the k-core, the part of the network
 * where every node has at least k links to others in it (Batagelj and Zaversnik's bucket method).
 * A link a node has to itself doesn't count, and a pair linked twice counts once.
 * @param {Network} net
 */
export function coreNumbers(net) {
  const n = net.nbr.length;
  const adj = net.nbr.map((list, x) => Array.from(new Set(list)).filter(y => y !== x));
  const deg = Uint32Array.from(adj, list => list.length);
  let maxDeg = 0;
  for (let x = 0; x < n; x++) if (deg[x] > maxDeg) maxDeg = deg[x];
  const bin = new Uint32Array(maxDeg + 1);
  for (let x = 0; x < n; x++) bin[deg[x]]++;
  for (let d = 0, start = 0; d <= maxDeg; d++) { const k = bin[d]; bin[d] = start; start += k; }
  const pos = new Uint32Array(n), vert = new Uint32Array(n);
  for (let x = 0; x < n; x++) { pos[x] = bin[deg[x]]; vert[pos[x]] = x; bin[deg[x]]++; }
  for (let d = maxDeg; d > 0; d--) bin[d] = bin[d - 1];
  bin[0] = 0;
  for (let i = 0; i < n; i++) {
    const v = vert[i];
    for (const u of adj[v]) {
      if (deg[u] <= deg[v]) continue;
      const du = deg[u], pu = pos[u], pw = bin[du], w = vert[pw];
      if (u !== w) { pos[u] = pw; vert[pu] = w; pos[w] = pu; vert[pw] = u; }
      bin[du]++;
      deg[u]--;
    }
  }
  return deg;
}

/**
 * 1 for each node in the k-core
 * @param {Network} net
 * @param {number} k
 */
export function kCore(net, k) {
  const core = coreNumbers(net);
  return Uint8Array.from(core, c => c >= k ? 1 : 0);
}

/**
 * Betweenness and closeness by Brandes' algorithm over links, as get_centrality has always given
 * them. Only nodes with a link count (`connected`). Betweenness is normalized by (c-1)(c-2) for c
 * connected nodes (so 0..1 for an undirected network); closeness is the inverse mean distance in
 * links to the nodes a node reaches, scaled by the fraction of the other connected nodes it reaches.
 * @param {Network} net
 */
export function brandes(net) {
  const nbr = net.nbr, n = nbr.length;
  const connected = [];
  for (let i = 0; i < n; i++) if (nbr[i].length) connected.push(i);
  const bet = new Float64Array(n), close = new Float64Array(n);
  connected.forEach(s => {
    const stack = [], pred = Array.from({ length: n }, () => /** @type {number[] | null} */ (null));
    const sigma = new Float64Array(n), dist = new Int32Array(n).fill(-1), delta = new Float64Array(n);
    sigma[s] = 1; dist[s] = 0;
    const queue = [s];
    let sum = 0, reached = 0;
    for (let h = 0; h < queue.length; h++) {
      const v = queue[h];
      stack.push(v);
      nbr[v].forEach(w => {
        if (dist[w] < 0) { dist[w] = dist[v] + 1; queue.push(w); sum += dist[w]; reached++; }
        if (dist[w] === dist[v] + 1) { sigma[w] += sigma[v]; (pred[w] || (pred[w] = [])).push(v); }
      });
    }
    while (stack.length) {
      const w = /** @type {number} */ (stack.pop());
      (pred[w] || []).forEach(v => { delta[v] += sigma[v] / sigma[w] * (1 + delta[w]); });
      if (w !== s) bet[w] += delta[w];
    }
    close[s] = reached ? (reached / sum) * (reached / (connected.length - 1 || 1)) : 0;
  });
  // Undirected: each pair is counted from both ends, which the normalization by (c-1)(c-2) takes in
  const norm = connected.length > 2 ? 1 / ((connected.length - 1) * (connected.length - 2)) : 0;
  for (let i = 0; i < n; i++) bet[i] *= norm;
  return { betweenness: bet, closeness: close, connected: connected.length };
}

/**
 * Eigenvector centrality by power iteration (on the adjacency plus the identity, which has the same
 * leading eigenvector and converges on bipartite networks too), scaled so the largest is 1. Nodes
 * with no links score 0.
 * @param {Network} net
 * @param {{ maxIterations?: number, tolerance?: number }} [options]
 */
export function eigenvectorCentrality(net, { maxIterations = 200, tolerance = 1e-9 } = {}) {
  const nbr = net.nbr, n = nbr.length;
  let x = new Float64Array(n).fill(1);
  for (let it = 0; it < maxIterations; it++) {
    const next = new Float64Array(n);
    let max = 0;
    for (let v = 0; v < n; v++) {
      if (!nbr[v].length) continue;
      let sum = x[v];
      for (const w of nbr[v]) sum += x[w];
      next[v] = sum;
      if (sum > max) max = sum;
    }
    if (!max) return next;
    let change = 0;
    for (let v = 0; v < n; v++) { next[v] /= max; change += Math.abs(next[v] - x[v]); }
    x = next;
    if (change < tolerance * n) break;
  }
  return x;
}

/**
 * The degree distribution: how many nodes have 0, 1, 2, ... links, with its summary. median is
 * interpolated between the middle two for an even count. mean, median and max are null for no nodes.
 * @param {ArrayLike<number>} degreeList
 */
export function degreeSummary(degreeList) {
  const ks = Array.from(degreeList).sort((a, b) => a - b);
  const n = ks.length;
  const hist = new Map();
  ks.forEach(k => hist.set(k, (hist.get(k) || 0) + 1));
  const mid = (n - 1) / 2, lo = Math.floor(mid), hi = Math.ceil(mid);
  return {
    count: n,
    mean: n ? ks.reduce((a, b) => a + b, 0) / n : null,
    median: n ? ks[lo] + (ks[hi] - ks[lo]) * (mid - lo) : null,
    max: n ? ks[n - 1] : null,
    singletons: ks.filter(k => k === 0).length,
    distribution: Array.from(hist, ([degree, count]) => ({ degree, count }))
  };
}

/** The mean links per node, or null for no nodes @param {number} n @param {number} links */
export const meanDegree = (n, links) => n ? 2 * links / n : null;

/** The fraction of the possible links present, or null for fewer than two nodes @param {number} n @param {number} links */
export const density = (n, links) => n > 1 ? 2 * links / (n * (n - 1)) : null;

/**
 * The local clustering coefficient of each node (the fraction of pairs of its neighbours that are
 * linked; 0 with fewer than two), and their average over all nodes
 * @param {Network} net
 */
export function clusteringCoefficient(net) {
  const n = net.nbr.length;
  const sets = net.nbr.map((list, x) => new Set(list.filter(y => y !== x)));
  const local = new Float64Array(n);
  let total = 0;
  for (let x = 0; x < n; x++) {
    const list = Array.from(sets[x]), k = list.length;
    if (k < 2) continue;
    let links = 0;
    for (let i = 0; i < k; i++) for (let j = i + 1; j < k; j++) if (sets[list[i]].has(list[j])) links++;
    local[x] = 2 * links / (k * (k - 1));
    total += local[x];
  }
  return { local, average: n ? total / n : null };
}

/**
 * The diameter (the longest shortest path, in links) and the mean shortest path over the pairs of
 * nodes that are connected; null for both when no pair is. Costs a breadth-first search per node.
 * @param {Network} net
 */
export function pathLengths(net) {
  const n = net.nbr.length;
  let diameter = 0, sum = 0, pairs = 0;
  for (let s = 0; s < n; s++) {
    if (!net.nbr[s].length) continue;
    const dist = bfsDistances(net, s);
    for (let t = s + 1; t < n; t++) {
      if (dist[t] <= 0) continue;
      sum += dist[t];
      pairs++;
      if (dist[t] > diameter) diameter = dist[t];
    }
  }
  return pairs ? { diameter, averagePathLength: sum / pairs, pairs } : { diameter: null, averagePathLength: null, pairs: 0 };
}

// --- The Network Statistics view (#572) ---------------------------------------------------------
//
//   brandesFrom(net, sources, onProgress?)  Brandes' searches from some sources: every connected
//                                      node for exact values, or a sample for estimates, with the
//                                      path lengths the same searches find
//   sampleNodes(list, k, seed?)        k of a list, picked at random but the same for a seed
//   pageRank(net, options)             PageRank (Float64Array, summing to 1 over the nodes)

/**
 * Brandes' algorithm from the given sources, with what its searches say about path lengths. From
 * every connected node (a node with a link, as brandes() counts them) the results are exact, and
 * betweenness and closeness are what brandes() gives. From a sample of k of the c connected nodes
 * they are estimates: betweenness sums are scaled by c/k (Brandes and Pich), and each node's
 * closeness comes from its distances to the sources, which stand for its distances to every node
 * (Eppstein and Wang; in an undirected network the distance from s to t is the one from t to s).
 *
 * eccentricity is the longest shortest path from each source (-1 for a node not searched from);
 * diameter, averagePathLength and pairs are over the (ordered) pairs of a source and a node it
 * reaches, so exact values agree with pathLengths(). diameter and averagePathLength are null when
 * no source reaches another node. A sample's diameter is a lower bound.
 * @param {Network} net
 * @param {ArrayLike<number>} sources
 * @param {(done: number, total: number) => void} [onProgress] called after each source
 */
export function brandesFrom(net, sources, onProgress) {
  const nbr = net.nbr, n = nbr.length, k = sources.length;
  let connected = 0;
  for (let i = 0; i < n; i++) if (nbr[i].length) connected++;
  const bet = new Float64Array(n), reachedBy = new Float64Array(n), distanceTo = new Float64Array(n);
  const eccentricity = new Int32Array(n).fill(-1);
  const isSource = new Uint8Array(n);
  const sigma = new Float64Array(n), dist = new Int32Array(n).fill(-1), delta = new Float64Array(n);
  const pred = Array.from({ length: n }, () => /** @type {number[]} */ ([]));
  const queue = new Int32Array(n);
  let diameter = 0, sum = 0, pairs = 0;
  for (let i = 0; i < k; i++) {
    const s = sources[i];
    isSource[s] = 1;
    sigma[s] = 1; dist[s] = 0;
    let head = 0, tail = 0, far = 0;
    queue[tail++] = s;
    while (head < tail) {
      const v = queue[head++];
      for (const w of nbr[v]) {
        if (dist[w] < 0) {
          dist[w] = dist[v] + 1;
          queue[tail++] = w;
          reachedBy[w]++; distanceTo[w] += dist[w];
          sum += dist[w]; pairs++;
          if (dist[w] > far) far = dist[w];
        }
        if (dist[w] === dist[v] + 1) { sigma[w] += sigma[v]; pred[w].push(v); }
      }
    }
    eccentricity[s] = far;
    if (far > diameter) diameter = far;
    // The queue in reverse is the order of non-increasing distance Brandes' stack gives
    for (let h = tail - 1; h >= 0; h--) {
      const w = queue[h];
      for (const v of pred[w]) delta[v] += sigma[v] / sigma[w] * (1 + delta[w]);
      if (w !== s) bet[w] += delta[w];
    }
    // (Only the nodes this search reached need clearing for the next)
    for (let h = 0; h < tail; h++) { const w = queue[h]; sigma[w] = 0; dist[w] = -1; delta[w] = 0; pred[w].length = 0; }
    if (onProgress) onProgress(i + 1, k);
  }
  const scale = k ? connected / k : 0;
  const norm = connected > 2 ? scale / ((connected - 1) * (connected - 2)) : 0;
  const closeness = new Float64Array(n);
  for (let t = 0; t < n; t++) {
    bet[t] *= norm;
    // The sources other than t itself, which could have reached it
    const others = k - isSource[t];
    const r = reachedBy[t];
    closeness[t] = r && others ? (r / distanceTo[t]) * (r / others) : 0;
  }
  return {
    betweenness: bet, closeness, eccentricity, connected, sources: k, exact: k >= connected,
    diameter: pairs ? diameter : null, averagePathLength: pairs ? sum / pairs : null, pairs
  };
}

/**
 * k items of a list (all of them when k is at least its length), picked at random with a seeded
 * generator, so the same list and seed give the same sample
 * @template T
 * @param {T[]} list
 * @param {number} k
 * @param {number} [seed]
 * @returns {T[]}
 */
export function sampleNodes(list, k, seed = 1) {
  if (k >= list.length) return list.slice();
  const copy = list.slice();
  // (mulberry32)
  let state = seed >>> 0;
  const random = () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = 0; i < k; i++) {
    const j = i + Math.floor(random() * (copy.length - i));
    const swap = copy[i]; copy[i] = copy[j]; copy[j] = swap;
  }
  return copy.slice(0, k);
}

/**
 * PageRank by power iteration, over the links in both directions. A node with no links shares its
 * rank among all the nodes, as the usual definition has it. The ranks sum to 1.
 * @param {Network} net
 * @param {{ damping?: number, maxIterations?: number, tolerance?: number }} [options]
 */
export function pageRank(net, { damping = 0.85, maxIterations = 100, tolerance = 1e-10 } = {}) {
  const nbr = net.nbr, n = nbr.length;
  let rank = new Float64Array(n).fill(n ? 1 / n : 0);
  for (let it = 0; it < maxIterations; it++) {
    const next = new Float64Array(n);
    let dangling = 0;
    for (let v = 0; v < n; v++) {
      const k = nbr[v].length;
      if (!k) { dangling += rank[v]; continue; }
      const share = rank[v] / k;
      for (const w of nbr[v]) next[w] += share;
    }
    const base = (1 - damping) / n + damping * dangling / n;
    let change = 0;
    for (let v = 0; v < n; v++) {
      next[v] = base + damping * next[v];
      change += Math.abs(next[v] - rank[v]);
    }
    rank = next;
    if (change < tolerance) break;
  }
  return rank;
}
