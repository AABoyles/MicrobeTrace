// @ts-check
// Communities inside clusters (#586): groups of nodes more tightly linked to each other than to
// the rest of their cluster, found by maximising modularity with the Leiden method (Traag, Waltman
// and van Eck 2019). A cluster is a connected component at the link threshold, so a large one can
// hold several sub-outbreaks joined by a bridging link or two; this finds them without touching the
// threshold. Pure functions: no DOM, no MT and no globals, so workers/communities.js imports this
// file as it is, and the page imports it to name what the worker found.
//
// The network is a list of undirected, weighted links over nodes 0..n-1:
//
//   leiden(n, src, tgt, weight, { resolution, seed })   {community (Int32Array), count,
//                                                        modularity, quality}
//   modularity(n, src, tgt, weight, community, res?)    the modularity of a partition
//   closenessWeight(distance, scale)                    a link's weight from its distance
//   weightScale(threshold, distances)                   the scale closenessWeight divides by
//   communityLabels(community, cluster, previous)       names per node: "3a", "3b", ... within
//                                                       cluster 3, matched to the last run's
//
// Modularity at resolution r is Q = sum over communities c of (in_c / m - r (tot_c / 2m)^2), where
// in_c is the weight of the links inside c, tot_c the summed weight of its nodes' links and m the
// weight of all links. A higher resolution finds more, smaller communities; 1 is the usual score.
// `modularity` in leiden's result is always at resolution 1, so runs at different resolutions can
// be compared; `quality` is at the resolution asked for (what the method maximises).
//
// Leiden improves on Louvain, whose communities can be badly connected or even disconnected: each
// level moves nodes between communities (only the nodes whose neighbourhood changed are looked at
// again), then refines each community from singletons, merging only nodes well connected within it,
// and aggregates the refined communities into the next level's nodes. The node order is shuffled
// with a seeded generator, so a run is deterministic given its seed and its input. As a last guard,
// a community that is not connected is split into its connected parts (which only raises modularity).

/**
 * A seeded random number generator in [0, 1) (mulberry32)
 * @param {number} seed
 * @returns {() => number}
 */
export function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 0..n-1 in a random order
 * @param {number} n
 * @param {() => number} rnd
 */
function shuffled(n, rnd) {
  const out = new Int32Array(n);
  for (let i = 0; i < n; i++) out[i] = i;
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    const t = out[i]; out[i] = out[j]; out[j] = t;
  }
  return out;
}

/**
 * A weighted network in compressed rows: node i's links are adj[off[i]..off[i+1]) with weights w,
 * each link listed from both ends; links of a node to itself (which aggregated nodes have) are
 * kept apart in self, each counted once. k is each node's strength (its links' weights, a link to
 * itself twice), m2 their sum (twice the weight of all links).
 * @typedef {{ n: number, off: Int32Array, adj: Int32Array, w: Float64Array, self: Float64Array, k: Float64Array, m2: number }} WeightedNetwork
 */

/**
 * Links with a weight that is not a positive number are left out: they are no tie.
 * @param {number} n
 * @param {ArrayLike<number>} src
 * @param {ArrayLike<number>} tgt
 * @param {ArrayLike<number> | null} weight null for 1 each
 * @returns {WeightedNetwork}
 */
export function weightedNetwork(n, src, tgt, weight) {
  const deg = new Int32Array(n + 1);
  const self = new Float64Array(n);
  const used = (/** @type {number} */ e) => {
    const x = weight ? weight[e] : 1;
    return x > 0 && x < Infinity;
  };
  for (let e = 0; e < src.length; e++) {
    if (!used(e)) continue;
    if (src[e] === tgt[e]) continue;
    deg[src[e] + 1]++;
    deg[tgt[e] + 1]++;
  }
  for (let i = 0; i < n; i++) deg[i + 1] += deg[i];
  const off = deg;
  const fill = Int32Array.from(off.subarray(0, n));
  const adj = new Int32Array(off[n]), w = new Float64Array(off[n]);
  for (let e = 0; e < src.length; e++) {
    if (!used(e)) continue;
    const s = src[e], t = tgt[e], x = weight ? weight[e] : 1;
    if (s === t) { self[s] += x; continue; }
    adj[fill[s]] = t; w[fill[s]++] = x;
    adj[fill[t]] = s; w[fill[t]++] = x;
  }
  return withStrengths({ n, off, adj, w, self, k: new Float64Array(0), m2: 0 });
}

/** @param {WeightedNetwork} G */
function withStrengths(G) {
  const k = new Float64Array(G.n);
  let m2 = 0;
  for (let i = 0; i < G.n; i++) {
    let s = 2 * G.self[i];
    for (let p = G.off[i]; p < G.off[i + 1]; p++) s += G.w[p];
    k[i] = s;
    m2 += s;
  }
  G.k = k;
  G.m2 = m2;
  return G;
}

/**
 * Labels renumbered 0, 1, ... in order of first appearance
 * @param {ArrayLike<number>} labels
 * @returns {{ labels: Int32Array, count: number }}
 */
function compact(labels) {
  const n = labels.length;
  const map = new Map();
  const out = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    let c = map.get(labels[i]);
    if (c === undefined) { c = map.size; map.set(labels[i], c); }
    out[i] = c;
  }
  return { labels: out, count: map.size };
}

/**
 * The modularity of a partition of a weighted network (0 when it has no links)
 * @param {WeightedNetwork} G
 * @param {ArrayLike<number>} comm a label per node, each below G.n
 * @param {number} resolution
 */
export function qualityOf(G, comm, resolution = 1) {
  if (!(G.m2 > 0)) return 0;
  const inside = new Float64Array(G.n), tot = new Float64Array(G.n);
  for (let i = 0; i < G.n; i++) {
    const c = comm[i];
    tot[c] += G.k[i];
    inside[c] += G.self[i];
    for (let p = G.off[i]; p < G.off[i + 1]; p++) if (comm[G.adj[p]] === c) inside[c] += G.w[p] / 2;
  }
  const m = G.m2 / 2;
  let q = 0;
  for (let c = 0; c < G.n; c++) {
    if (tot[c] === 0 && inside[c] === 0) continue;
    q += inside[c] / m - resolution * (tot[c] / G.m2) ** 2;
  }
  return q;
}

/**
 * The modularity of a partition: community[i] is node i's (any integers)
 * @param {number} n
 * @param {ArrayLike<number>} src
 * @param {ArrayLike<number>} tgt
 * @param {ArrayLike<number> | null} weight null for 1 each
 * @param {ArrayLike<number>} community
 * @param {number} [resolution]
 */
export function modularity(n, src, tgt, weight, community, resolution = 1) {
  return qualityOf(weightedNetwork(n, src, tgt, weight), compact(community).labels, resolution);
}

// Moves smaller than this (relative to the node's strength) are rounding, not gains: without it,
// two equal choices could swap back and forth for ever
const EPS = 1e-10;

/**
 * Leiden's fast local moving: each node in turn joins the neighbouring community (or an empty one)
 * that raises the quality most; a node that moves puts its neighbours outside its new community
 * back in the queue. Changes comm in place; says whether any node moved.
 * @param {WeightedNetwork} G
 * @param {Int32Array} comm labels below G.n
 * @param {number} gamma
 * @param {() => number} rnd
 */
function moveNodes(G, comm, gamma, rnd) {
  const { n, off, adj, w, k, m2 } = G;
  const tot = new Float64Array(n), size = new Int32Array(n);
  for (let i = 0; i < n; i++) { tot[comm[i]] += k[i]; size[comm[i]]++; }
  const empty = [];
  for (let c = n - 1; c >= 0; c--) if (size[c] === 0) empty.push(c);
  const queue = shuffled(n, rnd), inQueue = new Uint8Array(n).fill(1);
  let head = 0, length = n;
  const toward = new Float64Array(n), touched = new Int32Array(n);
  let moved = false;
  while (length > 0) {
    const v = queue[head];
    head = head + 1 === n ? 0 : head + 1;
    length--;
    inQueue[v] = 0;
    const cv = comm[v];
    let t = 0;
    for (let p = off[v]; p < off[v + 1]; p++) {
      const c = comm[adj[p]];
      if (toward[c] === 0) touched[t++] = c;
      toward[c] += w[p];
    }
    tot[cv] -= k[v];
    size[cv]--;
    const scale = gamma * k[v] / m2, eps = EPS * k[v];
    let best = cv, bestGain = toward[cv] - scale * tot[cv];
    for (let i = 0; i < t; i++) {
      const c = touched[i];
      if (c === cv) continue;
      const gain = toward[c] - scale * tot[c];
      if (gain > bestGain + eps) { best = c; bestGain = gain; }
    }
    // Alone, in an empty community, the node gains 0 (when its own isn't empty already)
    if (size[cv] > 0 && 0 > bestGain + eps) best = /** @type {number} */ (empty.pop());
    for (let i = 0; i < t; i++) toward[touched[i]] = 0;
    tot[best] += k[v];
    size[best]++;
    if (best === cv) continue;
    if (size[cv] === 0) empty.push(cv);
    comm[v] = best;
    moved = true;
    for (let p = off[v]; p < off[v + 1]; p++) {
      const u = adj[p];
      if (inQueue[u] || comm[u] === best) continue;
      queue[(head + length) % n] = u;
      length++;
      inQueue[u] = 1;
    }
  }
  return moved;
}

/**
 * Leiden's refinement: within each community, every node starts alone, and a node still alone
 * that is well connected to its community joins the neighbouring sub-community (itself well
 * connected) that raises the quality most. So every refined community is connected, and the next
 * level is built from them. Returns the refined labels (below G.n).
 * @param {WeightedNetwork} G
 * @param {Int32Array} comm
 * @param {number} gamma
 * @param {() => number} rnd
 */
function refine(G, comm, gamma, rnd) {
  const { n, off, adj, w, k, m2 } = G;
  const ref = new Int32Array(n), size = new Int32Array(n).fill(1);
  const tot = Float64Array.from(k), totComm = new Float64Array(n), outside = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    ref[i] = i;
    totComm[comm[i]] += k[i];
    for (let p = off[i]; p < off[i + 1]; p++) if (comm[adj[p]] === comm[i]) outside[i] += w[p];
  }
  // outside[c]: the weight of the links from refined community c to the rest of its community
  const toward = new Float64Array(n), touched = new Int32Array(n);
  const order = shuffled(n, rnd);
  for (let o = 0; o < n; o++) {
    const v = order[o], cv = ref[v];
    if (size[cv] !== 1) continue;
    const S = comm[v], kS = totComm[S];
    if (outside[cv] < gamma * k[v] * (kS - k[v]) / m2) continue;
    let t = 0;
    for (let p = off[v]; p < off[v + 1]; p++) {
      const u = adj[p];
      if (comm[u] !== S) continue;
      const c = ref[u];
      if (c === cv) continue;
      if (toward[c] === 0) touched[t++] = c;
      toward[c] += w[p];
    }
    const eps = EPS * k[v];
    let best = -1, bestGain = 0;
    for (let i = 0; i < t; i++) {
      const c = touched[i];
      if (outside[c] < gamma * tot[c] * (kS - tot[c]) / m2) continue;
      const gain = toward[c] - gamma * k[v] * tot[c] / m2;
      if (gain > bestGain + eps) { best = c; bestGain = gain; }
    }
    if (best >= 0) {
      outside[best] += outside[cv] - 2 * toward[best];
      tot[best] += k[v];
      size[best]++;
      size[cv] = 0;
      tot[cv] = 0;
      outside[cv] = 0;
      ref[v] = best;
    }
    for (let i = 0; i < t; i++) toward[touched[i]] = 0;
  }
  return ref;
}

/**
 * The next level: a node per refined community, joined by the summed weight of the links between
 * them. Its partition starts from comm (each refined community lies inside one).
 * @param {WeightedNetwork} G
 * @param {Int32Array} ref
 * @param {Int32Array} comm
 */
function aggregate(G, ref, comm) {
  const { labels: node, count: N } = compact(ref);
  const start = new Int32Array(N + 1);
  for (let i = 0; i < G.n; i++) start[node[i] + 1]++;
  for (let a = 0; a < N; a++) start[a + 1] += start[a];
  const fill = Int32Array.from(start.subarray(0, N)), members = new Int32Array(G.n);
  for (let i = 0; i < G.n; i++) members[fill[node[i]]++] = i;
  const firstComm = new Int32Array(N);
  for (let i = 0; i < G.n; i++) firstComm[node[i]] = comm[i];
  const nextComm = compact(firstComm).labels;

  const self = new Float64Array(N), off = new Int32Array(N + 1);
  const acc = new Float64Array(N), touched = new Int32Array(N);
  /** @type {number[]} */ const adjList = [];
  /** @type {number[]} */ const wList = [];
  for (let a = 0; a < N; a++) {
    let t = 0;
    for (let q = start[a]; q < start[a + 1]; q++) {
      const i = members[q];
      self[a] += G.self[i];
      for (let p = G.off[i]; p < G.off[i + 1]; p++) {
        const b = node[G.adj[p]];
        if (b === a) { self[a] += G.w[p] / 2; continue; }
        if (acc[b] === 0) touched[t++] = b;
        acc[b] += G.w[p];
      }
    }
    for (let x = 0; x < t; x++) { adjList.push(touched[x]); wList.push(acc[touched[x]]); acc[touched[x]] = 0; }
    off[a + 1] = adjList.length;
  }
  const graph = withStrengths({ n: N, off, adj: Int32Array.from(adjList), w: Float64Array.from(wList), self, k: new Float64Array(0), m2: 0 });
  return { graph, node, comm: nextComm };
}

/**
 * Each community split into its connected parts, numbered in order of first appearance
 * @param {WeightedNetwork} G
 * @param {Int32Array} comm
 */
function splitDisconnected(G, comm) {
  const out = new Int32Array(G.n).fill(-1);
  const stack = new Int32Array(G.n);
  let next = 0;
  for (let i = 0; i < G.n; i++) {
    if (out[i] >= 0) continue;
    const label = next++;
    out[i] = label;
    let top = 0;
    stack[top++] = i;
    while (top > 0) {
      const v = stack[--top];
      for (let p = G.off[v]; p < G.off[v + 1]; p++) {
        const u = G.adj[p];
        if (out[u] >= 0 || comm[u] !== comm[v]) continue;
        out[u] = label;
        stack[top++] = u;
      }
    }
  }
  return { labels: out, count: next };
}

/**
 * One run of Leiden from a partition of the original network
 * @param {WeightedNetwork} G0
 * @param {Int32Array} initial labels below G0.n
 * @param {number} gamma
 * @param {() => number} rnd
 */
function leidenRun(G0, initial, gamma, rnd) {
  let G = G0;
  /** @type {Int32Array} */
  let comm = Int32Array.from(initial);
  const nodeOf = new Int32Array(G0.n);
  for (let i = 0; i < G0.n; i++) nodeOf[i] = i;
  // (Each level has fewer nodes than the last, so this ends; the cap is a guard)
  for (let level = 0; level < 1000; level++) {
    moveNodes(G, comm, gamma, rnd);
    if (compact(comm).count === G.n) break;
    const ref = refine(G, comm, gamma, rnd);
    if (compact(ref).count === G.n) break;
    const next = aggregate(G, ref, comm);
    for (let i = 0; i < G0.n; i++) nodeOf[i] = next.node[nodeOf[i]];
    G = next.graph;
    comm = next.comm;
  }
  const flat = new Int32Array(G0.n);
  for (let i = 0; i < G0.n; i++) flat[i] = comm[nodeOf[i]];
  return splitDisconnected(G0, flat);
}

/**
 * Communities by the Leiden method. Links whose weight is not a positive number are left out;
 * a node with no links is a community of its own.
 * @param {number} n
 * @param {ArrayLike<number>} src
 * @param {ArrayLike<number>} tgt
 * @param {ArrayLike<number> | null} weight null for 1 each
 * @param {{ resolution?: number, seed?: number, rounds?: number }} [options] rounds: at most this
 *   many runs, each from the last one's communities, while the quality rises (default 10)
 * @returns {{ community: Int32Array, count: number, modularity: number, quality: number }}
 */
export function leiden(n, src, tgt, weight, options = {}) {
  const gamma = options.resolution != null && options.resolution >= 0 ? options.resolution : 1;
  const rnd = random(options.seed != null ? options.seed : 1);
  const G = weightedNetwork(n, src, tgt, weight);
  let result = { labels: new Int32Array(n), count: n };
  for (let i = 0; i < n; i++) result.labels[i] = i;
  if (G.m2 > 0) {
    let quality = qualityOf(G, result.labels, gamma);
    const rounds = options.rounds || 10;
    for (let r = 0; r < rounds; r++) {
      const next = leidenRun(G, result.labels, gamma, rnd);
      const q = qualityOf(G, next.labels, gamma);
      if (r > 0 && !(q > quality + EPS * Math.abs(quality))) break;
      result = next;
      quality = q;
    }
  }
  return {
    community: result.labels,
    count: result.count,
    modularity: qualityOf(G, result.labels, 1),
    quality: qualityOf(G, result.labels, gamma)
  };
}

// ---- Weights ----

/**
 * A link's weight from its distance: 1 / (1 + distance / scale), so a distance of 0 weighs 1 and
 * one of the scale (the link threshold) 0.5; closer is stronger. A link with no distance (NaN or
 * null: no comparable sites, or a file with no distance column) weighs as one at the threshold,
 * the weakest a link in the network can be. An infinite (saturated) distance weighs 0, no tie;
 * a negative one counts as 0.
 * @param {number | null | undefined} distance
 * @param {number} scale above 0
 */
export function closenessWeight(distance, scale) {
  if (distance == null) return 0.5;
  const d = Number(distance);
  if (Number.isNaN(d)) return 0.5;
  if (d === Infinity) return 0;
  if (d <= 0) return 1;
  return 1 / (1 + d / scale);
}

/**
 * The scale closenessWeight divides by: the link threshold when it is a positive number, else the
 * largest finite distance above 0, else 1
 * @param {number} threshold
 * @param {Iterable<number | null | undefined>} distances
 */
export function weightScale(threshold, distances) {
  if (threshold > 0 && threshold < Infinity) return threshold;
  let largest = 0;
  for (const d of distances) if (d != null && d > largest && d < Infinity) largest = d;
  return largest > 0 ? largest : 1;
}

// ---- Names ----

/**
 * The letters for a community's number in its cluster: 0 a, 25 z, 26 aa, 27 ab, ...
 * @param {number} k
 */
export function letters(k) {
  let s = '';
  k++;
  while (k > 0) {
    const r = (k - 1) % 26;
    s = String.fromCharCode(97 + r) + s;
    k = Math.floor((k - 1) / 26);
  }
  return s;
}

/**
 * The letters of a name as a number (a 0, aa 26); -1 if they are not letters
 * @param {string} s
 */
function letterNumber(s) {
  if (!/^[a-z]+$/.test(s)) return -1;
  let k = 0;
  for (const ch of s) k = k * 26 + (ch.charCodeAt(0) - 96);
  return k - 1;
}

/**
 * Names the communities: those of cluster 3 are 3a, 3b, ... (letters, so the field reads as
 * categories, not numbers or dates). So that a run after a small change doesn't reshuffle every
 * color, a community takes the last run's name that most of its nodes had, when that name was in
 * the same cluster and no larger overlap claimed it; the rest are named, largest first, with the
 * first letters not taken. Nodes in no community (community -1) get null.
 * @param {ArrayLike<number>} community per node, -1 for none
 * @param {ArrayLike<any>} cluster per node
 * @param {ArrayLike<any> | null} [previous] per node, the names from the last run
 * @returns {(string | null)[]}
 */
export function communityLabels(community, cluster, previous) {
  const n = community.length;
  /** @typedef {{ id: number, cluster: string, first: number, size: number, overlap: Map<number, number> }} Found */
  /** @type {Map<number, Found>} */
  const byId = new Map();
  for (let i = 0; i < n; i++) {
    const c = community[i];
    if (c < 0) continue;
    let entry = byId.get(c);
    if (!entry) { entry = { id: c, cluster: String(cluster[i]), first: i, size: 0, overlap: new Map() }; byId.set(c, entry); }
    entry.size++;
    const old = previous ? previous[i] : null;
    if (typeof old === 'string' && old.startsWith(entry.cluster)) {
      const k = letterNumber(old.slice(entry.cluster.length));
      if (k >= 0) entry.overlap.set(k, (entry.overlap.get(k) || 0) + 1);
    }
  }
  /** @type {Map<string, Found[]>} */
  const byCluster = new Map();
  for (const found of byId.values()) {
    const list = byCluster.get(found.cluster);
    if (list) list.push(found);
    else byCluster.set(found.cluster, [found]);
  }
  /** @type {Map<number, string>} */
  const name = new Map();
  byCluster.forEach((entries, prefix) => {
    const taken = new Set(), named = new Set();
    // The last run's names, largest overlaps first
    const pairs = [];
    entries.forEach(e => e.overlap.forEach((count, k) => pairs.push({ e, k, count })));
    pairs.sort((a, b) => b.count - a.count || a.k - b.k || a.e.first - b.e.first);
    pairs.forEach(({ e, k }) => {
      if (taken.has(k) || named.has(e.id)) return;
      taken.add(k);
      named.add(e.id);
      name.set(e.id, prefix + letters(k));
    });
    // New ones, largest first, with the first free letters
    let k = 0;
    entries.filter(e => !named.has(e.id))
      .sort((a, b) => b.size - a.size || a.first - b.first)
      .forEach(e => {
        while (taken.has(k)) k++;
        taken.add(k);
        name.set(e.id, prefix + letters(k));
      });
  });
  const out = new Array(n);
  for (let i = 0; i < n; i++) out[i] = community[i] < 0 ? null : /** @type {string} */ (name.get(community[i]));
  return out;
}
