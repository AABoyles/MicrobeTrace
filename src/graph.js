// @ts-check
// MTGraph: the canonical store for MicrobeTrace's network. Every other view of
// the links (link objects, the distance matrix, clusters, neighbor lists) is
// derived from it.
//
// Nodes are integers inside the store; string IDs are mapped at the boundary.
//
// Links come in two kinds that share one edge-ID space:
// - Explicit edges (IDs below IMPLICIT): a columnar edge list. Source and target
//   indices, flags and origins are typed arrays; each link field is one column
//   (Float64Array while every value is numeric, a plain Array otherwise).
// - Implicit edges (IDs IMPLICIT + k): computed genetic distances, kept as
//   condensed upper triangles (4 bytes per pair, no indices), one per field
//   (a distance metric) over the same rows. Pair k of rows i < j has source
//   rows[j] and target rows[i]. A pair that also has an explicit edge is
//   "shadowed": the explicit edge carries its distances and the implicit one
//   is skipped.
//
// While links are being added, a Map finds duplicate pairs. freeze() replaces it
// with a CSR adjacency index (offsets / neighbors / edge IDs), which is much
// smaller, and adding another link thaws it again.

import { parseDistance } from './distance-value.js';
import { thresholdCut, withinCut } from './threshold.js';

const IMPLICIT = 2 ** 31;
const NN = 1, DIRECTED = 2, UNMEASURED = 4;
// An edge ID no link has (a link that is skipped in a batch, #618)
const NONE = 0xffffffff;
// Fields that describe a link's place in the store rather than its data.
const RESERVED = new Set(['source', 'target', 'origin', 'index', 'visible', 'cluster', 'nn', 'directed', 'unmeasured']);

const grow = (array, size) => {
  if (size <= array.length) return array;
  const out = new array.constructor(Math.max(size, array.length * 2, 16));
  out.set(array);
  return out;
};

// The index of value in a sorted array that holds it (#618)
const indexOfSorted = (sorted, value) => {
  let lo = 0, hi = sorted.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] < value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
};

// Position of pair (i, j), i < j, in the condensed upper triangle of n rows.
const pairIndex = (i, j, n) => i * n - i * (i + 1) / 2 + (j - i - 1);

// Inverse of pairIndex.
const pairRows = (k, n) => {
  let i = Math.floor(n - 0.5 - Math.sqrt((n - 0.5) * (n - 0.5) - 2 * k));
  if (i < 0) i = 0;
  while (i > 0 && pairIndex(i, i + 1, n) > k) i--;
  while (i < n - 2 && pairIndex(i + 1, i + 2, n) <= k) i++;
  return [i, k - pairIndex(i, i + 1, n) + i + 1];
};

/**
 * The computed-distance triangle that stands in for implicit edges.
 * @typedef {{ rows: Uint32Array, pos: Int32Array, n: number, combo: number, tris: Map<any, any>, shadow: Uint8Array, shadowCount: number }} Dense
 */

export class MTGraph {
  constructor() {
    // Nodes
    this.ids = [];
    this.index = new Map();
    // Explicit edges
    this.m = 0;
    this.src = new Uint32Array(0);
    this.tgt = new Uint32Array(0);
    this.flags = new Uint8Array(0);
    this.combo = new Uint16Array(0);
    this.columns = new Map();
    /** @type {Map<any, any> | null} */
    this.pairs = new Map();
    /** @type {{ offsets: Uint32Array, nbr: Uint32Array, eid: Uint32Array } | null} */
    this.csr = null;
    // Interned origin lists: each edge stores the ID of its list
    this.combos = [[]];
    this.comboIDs = new Map([['', 0]]);
    // Implicit edges
    /** @type {Dense | null} */
    this.dense = null;
    this.implicitFlags = new Map();
    // Derived state
    this.visible = new Uint32Array(0);
    this.visibleCount = 0;
    this.visibleVersion = 0;
    this.nodeCluster = null;
    this.version = 0;
  }

  // Nodes ------------------------------------------------------------------

  get nodeCount() { return this.ids.length; }

  node(id) {
    id = '' + id;
    let i = this.index.get(id);
    if (i === undefined) {
      i = this.ids.length;
      this.ids.push(id);
      this.index.set(id, i);
    }
    return i;
  }

  // Origins ----------------------------------------------------------------

  internOrigins(list) {
    const key = list.join('\u0000');
    let id = this.comboIDs.get(key);
    if (id === undefined) {
      id = this.combos.length;
      if (id > 0xffff) throw new Error('Too many distinct link origin combinations');
      this.combos.push(list.slice());
      this.comboIDs.set(key, id);
    }
    return id;
  }

  // New origins first, then old ones not repeated (as MT.session.addLink always did).
  mergeOrigins(comboID, origins) {
    if (!origins || origins.length === 0) return comboID;
    const seen = new Set();
    const list = [];
    origins.concat(this.combos[comboID]).forEach(o => {
      if (!seen.has(o)) {
        seen.add(o);
        list.push(o);
      }
    });
    return this.internOrigins(list);
  }

  // Columns ----------------------------------------------------------------

  column(field) {
    let col = this.columns.get(field);
    if (!col) {
      col = { numeric: true, data: new Float64Array(this.src.length).fill(NaN) };
      this.columns.set(field, col);
    }
    return col;
  }

  setValue(e, field, value) {
    this.version++;
    let col = this.column(field);
    if (col.numeric && !(value == null || typeof value === 'number')) {
      col.numeric = false;
      col.data = Array.from(col.data.subarray(0, this.m), v => isNaN(v) ? null : v);
    }
    if (col.numeric) {
      if (col.data.length < this.src.length) {
        const data = new Float64Array(this.src.length).fill(NaN);
        data.set(col.data);
        col.data = data;
      }
      col.data[e] = value == null ? NaN : value;
    } else {
      col.data[e] = value === undefined ? null : value;
    }
  }

  getValue(e, field) {
    if (e >= IMPLICIT) {
      const tri = this.denseValues(field);
      if (!tri) return null;
      const v = tri[e - IMPLICIT];
      return isNaN(v) ? null : v;
    }
    const col = this.columns.get(field);
    if (!col) return null;
    const v = col.data[e];
    if (col.numeric) return isNaN(v) ? null : v;
    return v === undefined ? null : v;
  }

  // Explicit edges ---------------------------------------------------------

  static pairKey(a, b) {
    return a < b ? a * 0x4000000 + b : b * 0x4000000 + a;
  }

  thaw() {
    if (!this.csr) return;
    this.csr = null;
    this.pairs = new Map();
    for (let e = 0; e < this.m; e++) this.pairs.set(MTGraph.pairKey(this.src[e], this.tgt[e]), e);
  }

  // Adds a link (an object with source and target IDs, an origin list and any
  // other fields) or merges it into the existing link between the same pair:
  // its fields win and the origins are combined. Returns 1 if the link is new.
  addLink(link) {
    const s = this.node(link.source), t = this.node(link.target);
    if (s === t) return 0;
    this.thaw();
    const pairs = /** @type {Map<any, any>} */ (this.pairs); // thaw() rebuilds it
    this.version++;
    const key = MTGraph.pairKey(s, t);
    let e = pairs.get(key);
    let isNew = 0;
    if (e === undefined) {
      const k = this.densePair(s, t);
      e = this.pushEdge(s, t);
      pairs.set(key, e);
      if (k >= 0) this.shadowDense(e, k);
      else isNew = 1;
    }
    this.src[e] = s;
    this.tgt[e] = t;
    let origins = link.origin;
    if (typeof origins === 'string') origins = [origins];
    this.combo[e] = this.mergeOrigins(this.combo[e], origins || []);
    if ('nn' in link) this.setFlag(e, NN, link.nn);
    if ('directed' in link) this.setFlag(e, DIRECTED, link.directed);
    if ('unmeasured' in link) this.setFlag(e, UNMEASURED, link.unmeasured);
    for (const field in link) {
      if (!RESERVED.has(field)) this.setValue(e, field, link[field]);
    }
    return isNew;
  }

  // A pair that already had computed distances (pair k of the triangle) becomes the explicit edge
  // e: the distances are copied onto it, and the implicit edge is skipped from then on.
  shadowDense(e, k) {
    const d = /** @type {Dense} */ (this.dense); // only called when dense edges exist
    d.shadow[k >> 3] |= 1 << (k & 7);
    d.shadowCount++;
    d.tris.forEach((tri, field) => this.setValue(e, field, tri[k]));
    this.combo[e] = d.combo;
    if (this.implicitFlags.has(k)) {
      this.flags[e] = this.implicitFlags.get(k);
      this.implicitFlags.delete(k);
    }
  }

  // Adds one metric's distances for many links at once (#618), as the sparse distance workers
  // return them: source[l] and target[l] are indexes into ids (the node IDs), distance[l] is the
  // link's value in field, and origin is the origin they share. The result is what addLink gives
  // for each link in order: a link over a pair that already has one (from another metric, say)
  // sets its field and combines its origins, a new pair is a new link, and a pair given twice is
  // one link. Nodes are made in the order the links first name them, as addLink makes them. What
  // differs is the cost: the index is built once (no Map of pairs is kept, so no per-link Map
  // entry) and the version is bumped once. Distances may be any numeric typed array: the sparse
  // links keep the workers' doubles, as addLink always stored them. Returns how many links are new.
  /**
   * @param {string[]} ids
   * @param {ArrayLike<number>} source
   * @param {ArrayLike<number>} target
   * @param {string} field
   * @param {ArrayLike<number>} distance
   * @param {string | string[]} origin
   * @returns {number}
   */
  addLinkBatch(ids, source, target, field, distance, origin) {
    const count = source.length;
    if (target.length !== count || distance.length !== count) throw new Error('Batch arrays differ in length');
    if (count === 0) return 0;
    this.version++;
    // Nodes, in the order the links first name them
    const row = new Int32Array(ids.length).fill(-1);
    for (let l = 0; l < count; l++) {
      const a = source[l], b = target[l];
      if (!(a < ids.length && b < ids.length)) throw new Error('Batch link names a node that is not in ids');
      if (row[a] < 0) row[a] = this.node(ids[a]);
      if (row[b] < 0) row[b] = this.node(ids[b]);
    }
    // Links over pairs with an explicit edge take that edge; the others are new pairs. The lookup
    // is the compact index, built here if the graph has links (#618).
    if (this.m > 0) this.freeze();
    const edge = new Uint32Array(count).fill(NONE);
    const fresh = new Uint32Array(count), freshKey = new Float64Array(count);
    let nFresh = 0;
    for (let l = 0; l < count; l++) {
      const s = row[source[l]], t = row[target[l]];
      if (s === t) continue;
      const e = this.m > 0 ? this.explicitEdge(s, t) : -1;
      if (e >= 0) {
        edge[l] = e;
      } else {
        fresh[nFresh] = l;
        freshKey[nFresh++] = MTGraph.pairKey(s, t);
      }
    }
    // The distinct new pairs, sorted, so that a pair given twice in the batch is one edge
    const sorted = Float64Array.from(freshKey.subarray(0, nFresh)).sort();
    const unique = sorted.filter((v, x) => x === 0 || v !== sorted[x - 1]);
    // Edges are made in link order, as addLink makes them. A pair with computed distances is
    // shadowed, as addLink does it.
    const assigned = new Int32Array(unique.length).fill(-1);
    let pushed = 0, promoted = 0;
    for (let x = 0; x < nFresh; x++) {
      const l = fresh[x];
      const r = indexOfSorted(unique, freshKey[x]);
      if (assigned[r] < 0) {
        const s = row[source[l]], t = row[target[l]];
        const k = this.densePair(s, t);
        const e = this.pushEdge(s, t);
        assigned[r] = e;
        pushed++;
        if (k >= 0) {
          this.shadowDense(e, k);
          promoted++;
        }
      }
      edge[l] = assigned[r];
    }
    // The field: each linked edge takes its link's value (the last one, for a repeated pair)
    const col = this.column(field);
    if (col.numeric) {
      if (col.data.length < this.src.length) {
        const data = new Float64Array(this.src.length).fill(NaN);
        data.set(col.data);
        col.data = data;
      }
      for (let l = 0; l < count; l++) if (edge[l] !== NONE) col.data[edge[l]] = distance[l];
    } else {
      for (let l = 0; l < count; l++) if (edge[l] !== NONE) this.setValue(edge[l], field, distance[l]);
    }
    // Origins are combined as mergeOrigins does, and the endpoints are set as addLink sets them
    // (the last link over a pair gives the edge its direction); each distinct origin list is merged once
    const originList = typeof origin === 'string' ? [origin] : (origin || []);
    const merged = new Map();
    for (let l = 0; l < count; l++) {
      const e = edge[l];
      if (e === NONE) continue;
      this.src[e] = row[source[l]];
      this.tgt[e] = row[target[l]];
      const before = this.combo[e];
      let after = merged.get(before);
      if (after === undefined) {
        after = this.mergeOrigins(before, originList);
        merged.set(before, after);
      }
      this.combo[e] = after;
    }
    // The index covers the new edges too: built once, at the end
    if (pushed > 0) {
      this.csr = null;
      this.freeze();
    }
    return pushed - promoted;
  }

  pushEdge(s, t) {
    const e = this.m++;
    if (e >= IMPLICIT) throw new Error('Too many links');
    this.src = grow(this.src, this.m);
    this.tgt = grow(this.tgt, this.m);
    this.flags = grow(this.flags, this.m);
    this.combo = grow(this.combo, this.m);
    this.src[e] = s;
    this.tgt[e] = t;
    return e;
  }

  // Builds the CSR adjacency index for explicit edges and drops the pair Map.
  freeze() {
    if (this.csr) return;
    const n = this.nodeCount, m = this.m;
    const offsets = new Uint32Array(n + 1);
    for (let e = 0; e < m; e++) {
      offsets[this.src[e] + 1]++;
      offsets[this.tgt[e] + 1]++;
    }
    for (let i = 0; i < n; i++) offsets[i + 1] += offsets[i];
    // Two counting-sort passes, O(links) rather than a sort of each row (#618): the half-edges
    // are first grouped by neighbor (bucket x holds the half-edges that reach x, in link order);
    // then, reading the buckets in neighbor order, each row is filled with its neighbors in
    // ascending order, for binary search. Bucket x has the same span as row x (both are its degree).
    const fromRow = new Uint32Array(2 * m), fromEdge = new Uint32Array(2 * m);
    const place = offsets.slice(0, n);
    for (let e = 0; e < m; e++) {
      const s = this.src[e], t = this.tgt[e];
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
    this.csr = { offsets, nbr, eid };
    this.pairs = null;
  }

  explicitEdge(a, b) {
    if (!this.csr) {
      const e = /** @type {Map<any, any>} */ (this.pairs).get(MTGraph.pairKey(a, b)); // the map exists whenever the CSR doesn't
      return e === undefined ? -1 : e;
    }
    const { offsets, nbr, eid } = this.csr;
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

  // Implicit edges ---------------------------------------------------------

  // Stores computed distances for every pair of ids (a condensed upper
  // triangle in that row order) as field `field`. Pairs that already have an
  // explicit edge get the distance and origin on that edge. Distances over
  // the same ids, in the same order, are kept beside those already stored
  // (another metric for the same sequences); over others, they replace them.
  setDistances(ids, tri, field, origin) {
    const n = ids.length;
    if (tri.length !== n * (n - 1) / 2) throw new Error('Distance triangle does not match the number of sequences');
    this.version++;
    const old = this.dense;
    if (old && old.n === n && ids.every((id, r) => this.index.get('' + id) === old.rows[r])) {
      old.tris.set(field, tri);
      this.column(field);
      // The explicit edges over these pairs carry this field too
      for (let e = 0; e < this.m; e++) {
        const k = this.densePair(this.src[e], this.tgt[e]);
        if (k >= 0) this.setValue(e, field, tri[k]);
      }
      return;
    }
    const rows = Uint32Array.from(ids, id => this.node(id));
    const pos = new Int32Array(this.nodeCount).fill(-1);
    rows.forEach((g, r) => { pos[g] = r; });
    const combo = this.internOrigins([origin]);
    const d = this.dense = {
      rows, pos, n, combo,
      tris: new Map([[field, tri]]),
      shadow: new Uint8Array(Math.ceil(tri.length / 8)),
      shadowCount: 0
    };
    this.implicitFlags = new Map();
    this.column(field);
    for (let e = 0; e < this.m; e++) {
      const k = this.densePair(this.src[e], this.tgt[e]);
      if (k < 0) continue;
      const i = Math.min(pos[this.src[e]], pos[this.tgt[e]]), j = Math.max(pos[this.src[e]], pos[this.tgt[e]]);
      d.shadow[k >> 3] |= 1 << (k & 7);
      d.shadowCount++;
      this.src[e] = rows[j];
      this.tgt[e] = rows[i];
      this.setValue(e, field, tri[k]);
      this.combo[e] = this.mergeOrigins(this.combo[e], [origin]);
    }
  }

  // The computed distances as a saved session keeps them (#414): the IDs in
  // row order, the origins, each metric's triangle as base64 Float32 values,
  // and the flags of computed pairs ([k, flags, k, flags, ...]); or null, with
  // none. A session saved a link object per pair before, about 160 bytes each,
  // which for a few thousand sequences was longer than a browser's longest
  // string. The links over computed pairs that are explicit (from files, or
  // flipped) are saved with the links, and get their values from those.
  saveDistances() {
    const d = this.dense;
    if (!d) return null;
    // (No prototype: a metric could be called __proto__)
    /** @type {Record<string, string>} */
    const fields = Object.create(null);
    d.tris.forEach((tri, field) => { fields[field] = MTGraph.encodeFloat32(tri); });
    /** @type {number[]} */
    const flags = [];
    this.implicitFlags.forEach((f, k) => { if (!this.isShadowed(k)) flags.push(k, f); });
    return { ids: Array.from(d.rows, r => this.ids[r]), origin: this.combos[d.combo].slice(), fields, flags };
  }

  // Puts back what saveDistances saved (checked first by MTSessionFormat.validate).
  // Restore them before the saved links, so that a link from a file over a
  // computed pair keeps its own values (adding it copies the computed ones, then
  // its own replace them), and the links get the edge IDs they had.
  restoreDistances(saved) {
    const fields = Object.keys(saved.fields);
    fields.forEach(field => this.setDistances(saved.ids, MTGraph.decodeFloat32(saved.fields[field]), field, saved.origin[0]));
    const d = /** @type {any} */ (this.dense);
    d.combo = this.internOrigins(saved.origin);
    const flags = saved.flags || [];
    for (let x = 0; x + 1 < flags.length; x += 2) {
      if (flags[x + 1]) this.implicitFlags.set(flags[x], flags[x + 1]);
    }
  }

  // The computed distances stored for field, a condensed triangle, or null
  denseValues(field) {
    return this.dense ? this.dense.tris.get(field) || null : null;
  }

  // The number of pairs the triangles cover
  get densePairs() {
    return this.dense ? this.dense.n * (this.dense.n - 1) / 2 : 0;
  }

  // Position k of pair (a, b) in the triangle, or -1. Shadowed pairs count.
  densePair(a, b) {
    const d = this.dense;
    if (!d || a >= d.pos.length || b >= d.pos.length) return -1;
    let i = d.pos[a], j = d.pos[b];
    if (i < 0 || j < 0 || i === j) return -1;
    if (i > j) [i, j] = [j, i];
    return pairIndex(i, j, d.n);
  }

  isShadowed(k) {
    return (/** @type {Dense} */ (this.dense).shadow[k >> 3] >> (k & 7)) & 1;
  }

  // Any edges --------------------------------------------------------------

  // How many distinct origins (files) the edges come from, read from the interned origin
  // lists, so no link object is made: with 10,000 sequences the computed pairs number 50
  // million, and making a link for each crashed the tab (#642).
  originCount() {
    const used = new Set();
    for (let e = 0; e < this.m; e++) used.add(this.combo[e]);
    const d = this.dense;
    if (d && this.densePairs > d.shadowCount) used.add(d.combo);
    const origins = new Set();
    used.forEach(id => this.combos[id].forEach(o => { if (o != null) origins.add(o); }));
    return origins.size;
  }

  get edgeCount() {
    return this.m + (this.dense ? this.densePairs - this.dense.shadowCount : 0);
  }

  // How many links come from a file with no distance column (#426): the
  // threshold cannot judge them, so they show at any threshold.
  get unmeasuredCount() {
    let n = 0;
    for (let e = 0; e < this.m; e++) if (this.flags[e] & UNMEASURED) n++;
    return n;
  }

  // The edge between node indices a and b, or -1.
  edgeBetween(a, b) {
    const e = this.explicitEdge(a, b);
    if (e >= 0) return e;
    const k = this.densePair(a, b);
    return k >= 0 && !this.isShadowed(k) ? IMPLICIT + k : -1;
  }

  source(e) {
    if (e < IMPLICIT) return this.src[e];
    const d = /** @type {Dense} */ (this.dense);
    return d.rows[pairRows(e - IMPLICIT, d.n)[1]];
  }

  target(e) {
    if (e < IMPLICIT) return this.tgt[e];
    const d = /** @type {Dense} */ (this.dense);
    return d.rows[pairRows(e - IMPLICIT, d.n)[0]];
  }

  origins(e) {
    return this.combos[e < IMPLICIT ? this.combo[e] : /** @type {Dense} */ (this.dense).combo];
  }

  getFlags(e) {
    return e < IMPLICIT ? this.flags[e] : (this.implicitFlags.get(e - IMPLICIT) || 0);
  }

  setFlag(e, flag, on) {
    this.version++;
    const f = on ? this.getFlags(e) | flag : this.getFlags(e) & ~flag;
    if (e < IMPLICIT) {
      this.flags[e] = f;
    } else if (f) {
      this.implicitFlags.set(e - IMPLICIT, f);
    } else {
      this.implicitFlags.delete(e - IMPLICIT);
    }
  }

  clearFlag(flag) {
    this.version++;
    for (let e = 0; e < this.m; e++) this.flags[e] &= ~flag;
    if (this.implicitFlags) {
      this.implicitFlags.forEach((f, k) => {
        if (f & ~flag) this.implicitFlags.set(k, f & ~flag);
        else this.implicitFlags.delete(k);
      });
    }
  }

  // Reverses an edge's direction. Only explicit edges have a stored direction,
  // so an implicit edge becomes explicit first.
  flip(e) {
    if (e >= IMPLICIT) {
      const s = this.source(e), t = this.target(e);
      this.addLink({ source: this.ids[t], target: this.ids[s] });
      return this.explicitEdge(s, t);
    }
    this.version++;
    const s = this.src[e];
    this.src[e] = this.tgt[e];
    this.tgt[e] = s;
    return e;
  }

  // Calls fn(e, source, target) for every edge.
  forEachEdge(fn) {
    for (let e = 0; e < this.m; e++) fn(e, this.src[e], this.tgt[e]);
    const d = this.dense;
    if (!d) return;
    const { rows, n, shadow } = d;
    let k = 0;
    for (let i = 0; i < n; i++) {
      const t = rows[i];
      for (let j = i + 1; j < n; j++, k++) {
        if (!((shadow[k >> 3] >> (k & 7)) & 1)) fn(IMPLICIT + k, rows[j], t);
      }
    }
  }

  // Calls fn(value, e, source, target) for every edge with a value in field
  // (nulls skipped).
  forEachValue(field, fn) {
    const col = this.columns.get(field);
    if (col) {
      for (let e = 0; e < this.m && e < col.data.length; e++) {
        const v = col.data[e];
        if (v == null || (col.numeric && isNaN(v))) continue;
        fn(v, e, this.src[e], this.tgt[e]);
      }
    }
    const d = this.dense, tri = this.denseValues(field);
    if (!tri || !d) return;
    const { rows, n, shadow } = d;
    let k = 0;
    for (let i = 0; i < n; i++) {
      const t = rows[i];
      for (let j = i + 1; j < n; j++, k++) {
        const v = tri[k];
        if (v !== v || ((shadow[k >> 3] >> (k & 7)) & 1)) continue;
        fn(v, IMPLICIT + k, rows[j], t);
      }
    }
  }

  // Visibility -------------------------------------------------------------

  // Recomputes the visible edge list: a value in field within threshold (see
  // withinCut), the NN flag if nnOnly, and keep(source) for the cluster filter.
  // One rule for both storage modes, in Float32 (#227, #623): a distance is
  // within the threshold if it rounds to a Float32 at or under the threshold
  // rounded to Float32. Dense storage keeps Float32 values already; a sparse
  // value is rounded here, as the sparse worker's links are (compute-links.js).
  // visibleVersion changes only when the visible list does (the same
  // threshold, or a second pass over the same clusters, leaves it), so what
  // is built from it can be kept. (version is for the data of the links.)
  computeVisible(field, threshold, nnOnly, keep) {
    const cut = thresholdCut(threshold);
    let out = this.visible, c = 0;
    const before = this.visibleCount;
    let same = true;
    const push = e => {
      if (c >= out.length) out = grow(out, c + 1);
      // (out still holds the previous list from c on)
      if (same && !(c < before && out[c] === e)) same = false;
      out[c++] = e;
    };
    const col = this.columns.get(field);
    for (let e = 0; e < this.m; e++) {
      const v = col ? col.data[e] : null;
      // A link from a file with no distance column (flagged unmeasured) has
      // no value the threshold could judge, so it is shown; any other link
      // with no value for the field is not (#220)
      // (a numeric column holds NaN where a link has no value)
      if (v == null || v !== v ? !(this.flags[e] & UNMEASURED) : !withinCut(v, cut)) continue;
      if (nnOnly && !(this.flags[e] & NN)) continue;
      if (!keep(this.src[e])) continue;
      push(e);
    }
    const d = this.dense, tri = this.denseValues(field);
    if (tri && d) {
      if (nnOnly) {
        this.implicitFlags.forEach((f, k) => {
          if ((f & NN) && withinCut(tri[k], cut) && !this.isShadowed(k)) {
            const e = IMPLICIT + k;
            if (keep(this.source(e))) push(e);
          }
        });
      } else {
        const { rows, n, shadow } = d;
        let k = 0;
        for (let i = 0; i < n; i++) {
          for (let j = i + 1; j < n; j++, k++) {
            if (withinCut(tri[k], cut) && !((shadow[k >> 3] >> (k & 7)) & 1) && keep(rows[j])) push(IMPLICIT + k);
          }
        }
      }
    }
    this.visible = out;
    this.visibleCount = c;
    if (!same || c !== before) this.visibleVersion++;
    return out.subarray(0, c);
  }

  // Connected components over the visible edges, by union-find. Returns a
  // component number per node (numbered in node order, from 0).
  components() {
    const n = this.nodeCount;
    const parent = new Int32Array(n);
    for (let i = 0; i < n; i++) parent[i] = i;
    const find = i => {
      while (parent[i] !== i) {
        parent[i] = parent[parent[i]];
        i = parent[i];
      }
      return i;
    };
    for (let x = 0; x < this.visibleCount; x++) {
      const e = this.visible[x];
      const a = find(this.source(e)), b = find(this.target(e));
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

  // The components the links within threshold would make (computeVisible's
  // rule, then components()), without changing what is visible: the visible
  // list the network draws is put back. Comparing a session's clusters with
  // another's at a threshold of its own needs this (#454).
  componentsAt(field, threshold, nnOnly = false) {
    const visible = this.visible, count = this.visibleCount, version = this.visibleVersion;
    // (computeVisible writes into this.visible, which must not be the network's)
    this.visible = new Uint32Array(0);
    this.visibleCount = 0;
    try {
      this.computeVisible(field, threshold, nnOnly, () => true);
      return this.components();
    } finally {
      this.visible = visible;
      this.visibleCount = count;
      this.visibleVersion = version;
    }
  }

  // Link objects -----------------------------------------------------------

  // A plain link object for edge e, the shape MicrobeTrace has always used.
  // With shareOrigin, origin is the store's own list (for many links, read
  // only) rather than a copy.
  link(e, shareOrigin) {
    const out = {
      index: e,
      source: this.ids[this.source(e)],
      target: this.ids[this.target(e)]
    };
    this.columns.forEach((col, field) => {
      out[field] = this.getValue(e, field);
    });
    const f = this.getFlags(e);
    out.origin = shareOrigin ? this.origins(e) : this.origins(e).slice();
    out.nn = !!(f & NN);
    out.directed = !!(f & DIRECTED);
    if (f & UNMEASURED) out.unmeasured = true;
    return out;
  }

  // Approximate bytes held by the store, for diagnostics.
  get bytes() {
    let b = this.src.byteLength + this.tgt.byteLength + this.flags.byteLength + this.combo.byteLength;
    this.columns.forEach(col => { b += col.numeric ? col.data.byteLength : col.data.length * 8; });
    if (this.csr) b += this.csr.offsets.byteLength + this.csr.nbr.byteLength + this.csr.eid.byteLength;
    if (this.pairs) b += this.pairs.size * 40;
    if (this.dense) {
      this.dense.tris.forEach(tri => { b += tri.byteLength; });
      b += this.dense.shadow.byteLength + this.dense.pos.byteLength + this.dense.rows.byteLength;
    }
    return b;
  }
}

MTGraph.IMPLICIT = IMPLICIT;
MTGraph.NN = NN;
MTGraph.DIRECTED = DIRECTED;
MTGraph.UNMEASURED = UNMEASURED;
MTGraph.pairIndex = pairIndex;
MTGraph.pairRows = pairRows;

// Float32 values as base64 text and back, for saved sessions (#414). The bytes
// are little-endian whatever the machine. A triangle is encoded once: autostash
// saves the session every minute, and the triangles don't change in place (new
// distances are a new triangle).
const littleEndian = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
const encoded = new WeakMap();
const toLittleEndian = (/** @type {Float32Array} */ values) => {
  if (littleEndian) return new Uint8Array(values.buffer, values.byteOffset, values.byteLength);
  const out = new Uint8Array(values.length * 4), view = new DataView(out.buffer);
  values.forEach((v, i) => view.setFloat32(4 * i, v, true));
  return out;
};
MTGraph.encodeFloat32 = (/** @type {Float32Array} */ values) => {
  if (!(values instanceof Float32Array)) values = Float32Array.from(values);
  let text = encoded.get(values);
  if (text !== undefined) return text;
  const bytes = /** @type {any} */ (toLittleEndian(values));
  if (typeof bytes.toBase64 === 'function') {
    text = bytes.toBase64();
  } else {
    // (Older browsers: btoa over chunks a multiple of 3 bytes long, so no padding between them)
    const parts = [];
    for (let i = 0; i < bytes.length; i += 0xc000) parts.push(btoa(String.fromCharCode.apply(null, bytes.subarray(i, i + 0xc000))));
    text = parts.join('');
  }
  encoded.set(values, text);
  return text;
};
MTGraph.decodeFloat32 = (/** @type {string} */ text) => {
  const U8 = /** @type {any} */ (Uint8Array);
  let bytes;
  if (typeof U8.fromBase64 === 'function') {
    bytes = U8.fromBase64(text);
  } else {
    const binary = atob(text);
    bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  }
  if (bytes.length % 4) throw new Error('Saved distances are not whole 4-byte values');
  let out;
  if (littleEndian) {
    if (bytes.byteOffset % 4) bytes = bytes.slice();
    out = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
  } else {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    out = Float32Array.from({ length: bytes.length / 4 }, (_, i) => view.getFloat32(4 * i, true));
  }
  // The text it came from is what it encodes to
  encoded.set(out, text);
  return out;
};

// A distance as a number; null for an empty value (no distance); NaN for text
// that is not a distance. One reader for link lists and matrices (#422), in
// src/distance-value.js: it reads Inf and Infinity, and a decimal comma ("1,5") when
// options.decimalComma says the delimiter is not a comma.
MTGraph.parseDistance = parseDistance;

// A link read from a distance matrix or tree, with its distance kept under
// the field the network filters on (the distance metric's, as for sequences
// and link lists) rather than under "distance" (#213)
MTGraph.distanceLink = (link, field) => {
  const out = Object.assign({}, link);
  if ('distance' in out && field !== 'distance') {
    out[field] = out.distance;
    delete out.distance;
  }
  return out;
};
