// @ts-check
// The index arithmetic under the network store (src/graph.js), split out of it (#667): where a
// pair sits in a condensed upper triangle, the CSR adjacency index over the explicit edges, and
// the typed-array helpers they use. Pure functions over typed arrays, with no state of their
// own, so they can be tested apart from the store. A leaf module: it imports nothing.

/**
 * Any of the typed arrays the store grows (edge endpoints, flags, origin IDs, the visible list).
 * @typedef {Uint32Array | Uint16Array | Uint8Array} GrowableArray
 */

/**
 * The array, or a copy at least size long (doubling, so pushing one at a time stays linear).
 * @template {GrowableArray} T
 * @param {T} array
 * @param {number} size
 * @returns {T}
 */
export const grow = (array, size) => {
  if (size <= array.length) return array;
  const Ctor = /** @type {new (length: number) => T} */ (array.constructor);
  const out = new Ctor(Math.max(size, array.length * 2, 16));
  out.set(array);
  return out;
};

/**
 * The index of value in a sorted array that holds it (#618).
 * @param {ArrayLike<number>} sorted
 * @param {number} value
 * @returns {number}
 */
export const indexOfSorted = (sorted, value) => {
  let lo = 0, hi = sorted.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] < value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
};

/**
 * Position of pair (i, j), i < j, in the condensed upper triangle of n rows.
 * @param {number} i
 * @param {number} j
 * @param {number} n
 * @returns {number}
 */
export const pairIndex = (i, j, n) => i * n - i * (i + 1) / 2 + (j - i - 1);

/**
 * Inverse of pairIndex: the rows [i, j], i < j, of pair k.
 * @param {number} k
 * @param {number} n
 * @returns {[number, number]}
 */
export const pairRows = (k, n) => {
  let i = Math.floor(n - 0.5 - Math.sqrt((n - 0.5) * (n - 0.5) - 2 * k));
  if (i < 0) i = 0;
  while (i > 0 && pairIndex(i, i + 1, n) > k) i--;
  while (i < n - 2 && pairIndex(i + 1, i + 2, n) <= k) i++;
  return [i, k - pairIndex(i, i + 1, n) + i + 1];
};

/**
 * A CSR adjacency index: row x's neighbors are nbr[offsets[x]] to nbr[offsets[x + 1] - 1], in
 * ascending order, and eid holds the edge to each.
 * @typedef {{ offsets: Uint32Array, nbr: Uint32Array, eid: Uint32Array }} CSR
 */

/**
 * Builds the CSR adjacency index of the first m edges (src[e], tgt[e]) over n nodes.
 * @param {ArrayLike<number>} src
 * @param {ArrayLike<number>} tgt
 * @param {number} n
 * @param {number} m
 * @returns {CSR}
 */
export function buildCSR(src, tgt, n, m) {
  const offsets = new Uint32Array(n + 1);
  for (let e = 0; e < m; e++) {
    offsets[src[e] + 1]++;
    offsets[tgt[e] + 1]++;
  }
  for (let i = 0; i < n; i++) offsets[i + 1] += offsets[i];
  // Two counting-sort passes, O(links) rather than a sort of each row (#618): the half-edges
  // are first grouped by neighbor (bucket x holds the half-edges that reach x, in link order);
  // then, reading the buckets in neighbor order, each row is filled with its neighbors in
  // ascending order, for binary search. Bucket x has the same span as row x (both are its degree).
  const fromRow = new Uint32Array(2 * m), fromEdge = new Uint32Array(2 * m);
  const place = offsets.slice(0, n);
  for (let e = 0; e < m; e++) {
    const s = src[e], t = tgt[e];
    fromRow[place[t]] = s; fromEdge[place[t]++] = e;
    fromRow[place[s]] = t; fromEdge[place[s]++] = e;
  }
  const nbr = new Uint32Array(2 * m), eid = new Uint32Array(2 * m);
  const fill = offsets.slice(0, n);
  for (let x = 0; x < n; x++) {
    for (let i = offsets[x]; i < offsets[x + 1]; i++) {
      const row = fromRow[i];
      nbr[fill[row]] = x; eid[fill[row]++] = fromEdge[i];
    }
  }
  return { offsets, nbr, eid };
}

/**
 * The edge between nodes a and b in a CSR index, or -1.
 * @param {CSR} csr
 * @param {number} a
 * @param {number} b
 * @returns {number}
 */
export function csrEdge({ offsets, nbr, eid }, a, b) {
  if (a >= offsets.length - 1) return -1;
  let lo = offsets[a], hi = offsets[a + 1] - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (nbr[mid] === b) return eid[mid];
    if (nbr[mid] < b) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
}

/**
 * Connected components by union-find over count edges, edge x joining source(x) and target(x).
 * Returns a component number per node, numbered in node order from 0.
 * @param {number} n
 * @param {number} count
 * @param {(x: number) => number} source
 * @param {(x: number) => number} target
 * @returns {Int32Array}
 */
export function componentLabels(n, count, source, target) {
  const parent = new Int32Array(n);
  for (let i = 0; i < n; i++) parent[i] = i;
  const find = (/** @type {number} */ i) => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  for (let x = 0; x < count; x++) {
    const a = find(source(x)), b = find(target(x));
    if (a !== b) parent[Math.max(a, b)] = Math.min(a, b);
  }
  const label = new Int32Array(n).fill(-1);
  const out = new Int32Array(n);
  let next = 0;
  for (let i = 0; i < n; i++) {
    const r = find(i);
    if (label[r] < 0) label[r] = next++;
    out[i] = label[r];
  }
  return out;
}
