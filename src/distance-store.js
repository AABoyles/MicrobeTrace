// @ts-check
// Every pairwise distance, kept on disk, so a higher link threshold shows more links
// without loading the data again (#468).
//
// With Keep Links: Within Link Threshold (or more pairs than MT.maxDenseLinks), only the
// links within the threshold at load are kept in memory (#228). Once they are shown, every
// pair's distance is computed again in the background (workers/compute-links.js, `store`)
// and written to the origin-private file system (src/opfs-store.js, subdirectory
// 'distances'). Raising the threshold past the one the links were kept at then reads the
// files back (workers/distance-cache.js) and adds the pairs between the two thresholds,
// rather than asking for a reload. Loading the same sequences again with the same settings
// finds the files and skips computing distances altogether.
//
// Files. Each run of rows a compute-links worker handles, [rowStart, rowEnd) of the upper
// triangle, is a file of its own per metric, Float32 and row-major:
//   <name>.<metric>.<rowStart>-<rowEnd>.f32
// and, written once every run is complete, a manifest that says the entry is whole:
//   <name>.<metric>.json   { format, version, metric, n, splits, encodings? }
// A count metric (MT.distanceMetrics `count`: SNPs, allele differences) is kept as 16-bit
// integers instead, in <rowStart>-<rowEnd>.u16 files, when its largest possible value fits: half
// the bytes, exact, and still read by position. NaN and Infinity are the two highest codes.
// `encodings` names each run's ('f32' | 'u16', one per interval of `splits`); a manifest without
// it, as older ones are, has every run Float32 (#501).
// <name> is the SHA-256 of what decides the distances (cacheText: the sequences in order,
// the ambiguity mode and, for HIV-TRACE -g, its fraction); the metric is in the file name.
// One file per run, rather than one per metric written by every worker at its own offset:
// Chromium's createSyncAccessHandle takes an exclusive lock on its file, and the
// "readwrite-unsafe" mode that would let several workers share one is not everywhere, so
// each worker writes only files no other worker opens. Reading needs no lock (File.slice).
//
// Allele-profile distances (#305) are kept the same way, by workers/compute-allele-links.js.
// Their <name> is the SHA-256 of profileCacheBytes: the number of loci, every row's encoded
// calls in row order (src/alleles.js encodeProfiles), the missing-data policy and the fewest
// shared loci. Their manifests also name the IDs the rows were (idsDigest), as below.
//
// The session refers to the files (session.distanceCache, written here and validated as
// loaded data in MTSessionFormat.validate), for sequences:
//   { name: 'sha256-<64 hex>', ids: [the node IDs in row order], mode, fraction, metrics }
// and for allele profiles:
//   { name, kind: 'profiles', ids, missing: 'pairwise' | 'absolute', minShared, metrics }
// A reference this page didn't write (a stash, a saved file) is used only once the nodes'
// sequences, in that order, hash to its name, so it can't attach another dataset's distances.
// A session keeps no allele calls to hash, so a profile reference is used only when its
// entry's manifest was written for the same IDs in the same order.
//
// The files are a cache, never the only copy: the browser may clear them (Safari after
// seven days without a visit), so every read handles a missing or short file by falling
// back to what happened before #468 (the stored-range warning). They are kept to the store
// limit (storeLimit, #621) in all, least recently used first, and only when the storage quota
// has room (opfs-store.js hasRoom). Delete everything removes them with the rest of OPFS.

import { isSupported, isContentName, contentName, openStore, hasRoom } from './opfs-store.js';
import { db } from './db.js';
import { shareSequences, shareProfile } from './shared-sequences.js';
import { thresholdCut } from './threshold.js';

export const SUBDIRECTORY = 'distances';
// The least the cache may keep on disk, in all, whatever the storage quota (#621). 20,000
// sequences make 200 million pairs, 800 MB a metric; this floor is what a small, unknown or
// unreadable quota gets, as it always has.
export const FLOOR_BYTES = 2 * 1024 ** 3;
// The share of the origin's storage quota the cache may take (#621). Half: 50,000 sequences
// make 1.25 billion pairs, about 5 GB a metric, which fits a quota of 10 GB or more.
export const QUOTA_SHARE = 0.5;
// The most the cache may keep, whatever the quota (#621). Chrome's quota can be 60% of the disk,
// so half of it could take hundreds of GB on a large drive; 16 GB holds two metrics for 65,000
// sequences or one for 92,000.
export const CEILING_BYTES = 16 * 1024 ** 3;
// The most the cache may keep, given the origin's storage quota (#621): QUOTA_SHARE of it, never
// less than FLOOR_BYTES and never more than CEILING_BYTES. A quota that is missing, not a finite number, or below the
// floor's share gets the floor, so the cache behaves as it did before the quota was read.
/** @param {number | null | undefined} quota */
export const storeLimit = quota => (typeof quota === 'number' && Number.isFinite(quota))
  ? Math.min(CEILING_BYTES, Math.max(FLOOR_BYTES, Math.floor(quota * QUOTA_SHARE)))
  : FLOOR_BYTES;

// The origin's storage quota from navigator.storage.estimate(), or null where the browser has no
// estimate (Firefox and WebKit in some versions), it throws (private browsing), or it is not a
// number. The caller then uses the floor.
/** @param {any} [env] */
export async function storageQuota(env = globalThis) {
  const storage = env.navigator && env.navigator.storage;
  if (!storage || typeof storage.estimate !== 'function') return null;
  try {
    const { quota } = await storage.estimate();
    return typeof quota === 'number' && Number.isFinite(quota) ? quota : null;
  } catch {
    return null;
  }
}

const FORMAT = 'microbetrace-distances';
// Raise when the distances computed for the same sequences change (a new bx-distance-models
// whose values differ), so files written before are no longer found
const VERSION = 1;
const METRIC = /^[a-z0-9_]{1,24}$/;

// What decides the distances, as the text whose hash names the files
/** @param {{ seqs: string[], mode: string, fraction: number }} what */
export const cacheText = ({ seqs, mode, fraction }) =>
  JSON.stringify({ format: FORMAT, version: VERSION, mode, fraction: mode === 'hivtrace-g' ? fraction : null, seqs });

/**
 * @param {any} what { seqs, mode, fraction } (sequences) or { kind: 'profiles', profile, missing, minShared }
 * @param {any} [env]
 */
export const cacheKey = (what, env = globalThis) =>
  contentName(what && what.kind === 'profiles' ? profileCacheBytes(what) : cacheText(what), env);

const bytesOf = a => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);

// What decides allele-profile distances (#305), as the bytes whose hash names the files: a line
// of JSON with the settings and the shape of the encoding, then its packed calls and missing
// loci, in row order. Locus names don't change a distance, so they aren't in it. The metric
// is in the file name, as for sequences.
/** @param {{ profile: any, missing: string, minShared: number }} what */
export function profileCacheBytes({ profile, missing, minShared }) {
  const head = new TextEncoder().encode(JSON.stringify({
    format: FORMAT, version: VERSION, kind: 'profiles', missing, minShared,
    n: profile.n, loci: profile.loci, lane: profile.lane, stride: profile.stride, missingCount: profile.missing.length
  }) + '\n');
  const parts = [head, bytesOf(profile.words), bytesOf(profile.missing), bytesOf(profile.missingStart)];
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

// The name of a list of IDs in row order, which an allele-profile manifest records
/** @param {string[]} ids @param {any} [env] */
export const idsDigest = (ids, env = globalThis) => contentName(JSON.stringify(ids), env);

export const isMetricName = metric => typeof metric === 'string' && METRIC.test(metric);
export const sliceName = (name, metric, rowStart, rowEnd, encoding = 'f32') => `${name}.${metric}.${rowStart}-${rowEnd}.${encoding}`;
export const manifestName = (name, metric) => `${name}.${metric}.json`;
// The entry a file belongs to (<name>.<metric>), or null for a file that isn't ours
export const entryOf = file => {
  const parts = typeof file === 'string' ? file.split('.') : [];
  return parts.length >= 3 && isContentName(parts[0]) && isMetricName(parts[1]) ? parts[0] + '.' + parts[1] : null;
};

// The pairs (i, j), i < j, in rows [rowStart, rowEnd) of an n-row upper triangle
export const pairsIn = (n, rowStart, rowEnd) => {
  let pairs = 0;
  for (let i = rowStart; i < rowEnd; i++) pairs += n - 1 - i;
  return pairs;
};

// How a file's values are stored (#501). A 16-bit code holds a count, with the top two codes
// for NaN (no comparable sites) and Infinity (saturated), so the Float32 scan's results are kept.
export const ENCODINGS = {
  f32: { bytes: 4 },
  u16: { bytes: 2, nan: 0xFFFF, infinity: 0xFFFE }
};
export const isEncoding = e => typeof e === 'string' && Object.hasOwn(ENCODINGS, e);
// Ambiguity modes whose counts can be fractional: an ambiguous base counts as part of a difference
const fractionalCounts = mode => mode === 'average' || mode === 'hivtrace-g';

// The most a 16-bit count can be
export const U16_MAX_COUNT = ENCODINGS.u16.infinity - 1;
// A manifest's encoding of the run of its `x`th interval of splits
export const encodingOf = (manifest, x) => (manifest.encodings && manifest.encodings[x]) || 'f32';
// The bytes a run of rows takes in that encoding
export const runBytes = (n, rowStart, rowEnd, encoding) => ENCODINGS[encoding].bytes * pairsIn(n, rowStart, rowEnd);

// The 16-bit codes of Float32 `values`, or null when one is not a count (negative, fractional or
// too big), which the caller then keeps as Float32 instead.
/** @param {Float32Array} values */
export function encodeCounts(values) {
  const { nan, infinity } = ENCODINGS.u16;
  const out = new Uint16Array(values.length);
  for (let k = 0; k < values.length; k++) {
    const v = values[k];
    if (v >= 0 && v < infinity && v === Math.floor(v)) out[k] = v;
    else if (v !== v) out[k] = nan;
    else if (v === Infinity) out[k] = infinity;
    else return null;
  }
  return out;
}

// (ids, the idsDigest of the rows, only for allele profiles; encodings, one per interval of
// splits, left out when all are Float32)
export const manifestText = ({ metric, n, splits, ids, encodings }) =>
  JSON.stringify(Object.assign({ format: FORMAT, version: VERSION, metric, n, splits },
    ids ? { ids } : {}, encodings && encodings.some(e => e !== 'f32') ? { encodings } : {}));

// A manifest's runs of rows, or null when it isn't one for this metric and n rows
export function parseManifest(text, metric, n) {
  let m;
  try { m = JSON.parse(text); } catch { return null; }
  if (!m || m.format !== FORMAT || m.version !== VERSION || m.metric !== metric || m.n !== n) return null;
  const s = m.splits;
  if (!Array.isArray(s) || s.length < 2 || s[0] !== 0 || s[s.length - 1] !== n) return null;
  for (let x = 1; x < s.length; x++) if (!Number.isInteger(s[x]) || s[x] < s[x - 1]) return null;
  let encodings = null;
  if (m.encodings !== undefined) {
    if (!Array.isArray(m.encodings) || m.encodings.length !== s.length - 1 || !m.encodings.every(isEncoding)) return null;
    encodings = m.encodings;
  }
  return Object.assign({ metric, n, splits: s }, isContentName(m.ids) ? { ids: m.ids } : {}, encodings ? { encodings } : {});
}

// Adds to `out` the pairs of `values` (consecutive distances of the triangle, starting at the
// pair `cursor` holds, which moves on past them) whose distance is in [fround(low), high]. Pairs
// with no distance (NaN) never are; saturated ones (Infinity) only below an infinite high, as
// computeLinks's `distance <= threshold` does. The low end is inclusive at its Float32 value: a
// pair the links were kept for has a 64-bit distance at or below `low`, and its Float32 copy may
// round up to fround(low), so a pair just above `low` is never missed (one found twice merges).
/**
 * @param {Float32Array} values
 * @param {{ i: number, j: number }} cursor
 * @param {number} n
 * @param {number} low
 * @param {number} high
 * @param {{ source: number[], target: number[], distance: number[] }} out
 */
export function scanChunk(values, cursor, n, low, high, out) {
  const lo = Math.fround(low), hi = thresholdCut(high); // the stored values are Float32, as withinCut judges them (#623)
  let { i, j } = cursor;
  for (let k = 0; k < values.length; k++) {
    const v = values[k];
    if (v >= lo && v <= hi) {
      out.source.push(i);
      out.target.push(j);
      out.distance.push(v);
    }
    if (++j >= n) { i++; j = i + 1; }
  }
  cursor.i = i;
  cursor.j = j;
}

// scanChunk for a file of 16-bit codes (#501): the same pairs, found without turning each code
// back into a float. A count v is in [fround(low), high] when ceil(fround(low)) <= v <= floor(high);
// the code of Infinity is above every count, so it is in only below an infinite high, or when the
// low end is above every count (as an Infinity distance is >= any finite low).
/**
 * @param {Uint16Array} values
 * @param {{ i: number, j: number }} cursor
 * @param {number} n
 * @param {number} low
 * @param {number} high
 * @param {{ source: number[], target: number[], distance: number[] }} out
 */
export function scanCounts(values, cursor, n, low, high, out) {
  const { infinity } = ENCODINGS.u16;
  const lo = Math.min(Math.max(Math.ceil(Math.fround(low)), 0), infinity);
  const cut = thresholdCut(high); // as withinCut judges the threshold (#623)
  const hi = cut === Infinity ? infinity : Math.min(Math.floor(cut), infinity - 1);
  let { i, j } = cursor;
  for (let k = 0; k < values.length; k++) {
    const v = values[k];
    if (v >= lo && v <= hi) {
      out.source.push(i);
      out.target.push(j);
      out.distance.push(v === infinity ? Infinity : v);
    }
    if (++j >= n) { i++; j = i + 1; }
  }
  cursor.i = i;
  cursor.j = j;
}

// Pairs computed and written at a time while storing (4 million: 32 MB as Float64, 16 MB
// as Float32), so a worker's run of rows is never in memory whole
const STORE_CHUNK = 1 << 22;

// A file's name in another encoding (names end in the encoding)
const withEncoding = (file, encoding) => file.replace(/\.f32$/, '.' + encoding);

// A worker's side of writing (compute-links.js for sequences, compute-allele-links.js for
// allele profiles): every distance of rows [rowStart, rowEnd) of an n-row triangle, each
// metric to its own file of `files` in `directory`, row-major. compute(a, b) gives the
// distances of rows [a, b), a Float32Array a file, and is called a chunk of rows at a time.
// Each file is this worker's alone, so its sync access handle (exclusive in Chromium) is never
// wanted by another. `counts` (one per file) says which files hold counts, and `limit` the most
// a count can be: such a file is written as 16-bit integers, unless the limit is above
// U16_MAX_COUNT or a value turns out not to be a count, when it is written again as Float32 (the
// distances are computed again). `files` are the Float32 names (ending .f32); a file written as
// integers has the same name ending .u16 instead, and `encodings` says which each is (#501). Resolves to { stored: true, encodings } (each file's, 'f32' | 'u16'), or { stored: false, reason:
// 'unsupported' | 'quota' | 'error', message }.
/**
 * @param {any} directory
 * @param {string[]} files
 * @param {{ n: number, rowStart: number, rowEnd: number, counts?: boolean[], limit?: number }} rows
 * @param {(a: number, b: number) => Float32Array[]} compute
 */
export async function writeRows(directory, files, { n, rowStart, rowEnd, counts = [], limit = Infinity }, compute) {
  // Which files are written as integers; a file that turns out to hold something else goes back to Float32
  const encodings = files.map((_, f) => counts[f] && limit <= U16_MAX_COUNT ? 'u16' : 'f32');
  for (;;) {
    const result = await writeOnce(directory, files, { n, rowStart, rowEnd }, compute, encodings);
    if (result.notCounts === undefined) return result;
    // (Not left behind: the entry's size and the cache's trimming would count it)
    await directory.removeEntry(withEncoding(files[result.notCounts], 'u16')).catch(() => {});
    encodings[result.notCounts] = 'f32';
  }
}

async function writeOnce(directory, files, { n, rowStart, rowEnd }, compute, encodings) {
  const handles = [];
  try {
    for (let f = 0; f < files.length; f++) {
      const handle = await directory.getFileHandle(withEncoding(files[f], encodings[f]), { create: true });
      if (typeof handle.createSyncAccessHandle !== 'function') return { stored: false, reason: 'unsupported', message: 'This browser cannot write files from a worker.' };
      const access = await handle.createSyncAccessHandle();
      handles.push(access);
      access.truncate(0);
    }
    const at = files.map(() => 0);
    for (let a = rowStart, b; a < rowEnd; a = b) {
      // At least one row, then as many as fit in a chunk
      b = a + 1;
      let pairs = n - 1 - a;
      while (b < rowEnd && pairs + (n - 1 - b) <= STORE_CHUNK) pairs += n - 1 - b++;
      const values = compute(a, b);
      for (let f = 0; f < handles.length; f++) {
        let data = values[f];
        if (encodings[f] === 'u16') {
          data = encodeCounts(values[f]);
          if (!data) return { notCounts: f };
        }
        const written = handles[f].write(data, { at: at[f] });
        if (written !== data.byteLength) throw Object.assign(new Error('The disk is full.'), { name: 'QuotaExceededError' });
        at[f] += written;
      }
    }
    if (at.some((x, f) => x !== runBytes(n, rowStart, rowEnd, encodings[f]))) throw new Error('Not every distance was written.');
    handles.forEach(access => access.flush());
    return { stored: true, encodings: [...encodings] };
  } catch (error) {
    const quota = error && (error.name === 'QuotaExceededError' || error.name === 'QuotaExceeded');
    return { stored: false, reason: quota ? 'quota' : 'error', message: (error && error.message) || String(error) };
  } finally {
    handles.forEach(access => access.close());
  }
}

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);

// What differs between the kinds of data whose distances are kept: the worker that writes
// them, what it and the key are given, the reference's own fields, and the links' origin and
// direction (each as the links computed at load have them)
const KINDS = {
  sequences: {
    worker: 'workers/compute-links.js',
    origin: 'Genetic Distance',
    rows: what => what.seqs.length,
    job: ({ seqs, mode, fraction }) => ({ seqs, mode, fraction }),
    reference: ({ mode, fraction }) => ({ mode, fraction }),
    // computeLinks's links run from the later row to the earlier
    link: (ids, i, j) => [ids[j], ids[i]]
  },
  profiles: {
    worker: 'workers/compute-allele-links.js',
    origin: 'Allele Distance',
    rows: what => what.profile.n,
    job: ({ profile, missing, minShared }) => ({ kind: 'profiles', profile, missing, minShared }),
    reference: ({ missing, minShared }) => ({ kind: 'profiles', missing, minShared }),
    link: (ids, i, j) => [ids[i], ids[j]]
  }
};
const kindOf = what => KINDS[what && what.kind === 'profiles' ? 'profiles' : 'sequences'];

// Removes the entries least recently used (by their newest file: a manifest is written again
// when it is used) until the rest total at most maxBytes, and any entry without a manifest
// (a run cut short) not in `keep`, a Set of entries (<name>.<metric>) left alone. Whole
// entries go, unlike opfs-store's trimTo, which goes file by file and would leave an entry
// with some of its runs.
export async function trimEntries(store, maxBytes, keep = new Set()) {
  const entries = new Map();
  for (const f of await store.list()) {
    const entry = entryOf(f.name);
    if (!entry) continue;
    const e = entries.get(entry) || { entry, files: [], size: 0, time: 0, whole: false };
    e.files.push(f.name);
    e.size += f.size;
    e.time = Math.max(e.time, f.lastModified);
    if (f.name.endsWith('.json')) e.whole = true;
    entries.set(entry, e);
  }
  const list = [...entries.values()].sort((a, b) => Number(a.whole) - Number(b.whole) || a.time - b.time);
  let total = list.reduce((sum, e) => sum + e.size, 0);
  const gone = [];
  for (const e of list) {
    if (keep.has(e.entry) || (e.whole && total <= maxBytes)) continue;
    for (const file of e.files) await store.remove(file);
    total -= e.size;
    gone.push(e.entry);
  }
  return gone;
}

// The page's side: finding, writing and reading the files. `MT` is the page's (or a test's)
// and `env` its global scope. Made once, on first use (MT.distanceStore in links-clusters.js).
// `what` says whose distances: { seqs, mode, fraction } for sequences, or { kind: 'profiles',
// profile, missing, minShared } for allele profiles (#305).
/** @param {{ MT: any, env: any }} options */
export function createDistanceStore({ MT, env }) {
  let storePromise = null;
  const store = () => storePromise || (storePromise = openStore(SUBDIRECTORY, env).catch(error => { storePromise = null; throw error; }));
  // References this page wrote, or checked against the sequences, so they needn't be hashed again
  const verified = new WeakSet();
  let writing = null;
  // Why the last write for a session couldn't be done
  let problem = null;
  // Loads of more links, one at a time
  /** @type {Promise<any>} */
  let queue = Promise.resolve();

  const key = what => MT.runWorker('workers/distance-cache.js', Object.assign({ op: 'key' }, kindOf(what).job(what)), { name: 'Storing the distances' }).then(r => r.name);
  // The manifest's record of the rows' IDs, for allele profiles
  const idsOf = (what, ids) => what.kind === 'profiles' ? idsDigest(ids, env) : Promise.resolve(undefined);
  const referenceTo = (what, name, ids, metrics) => {
    const own = kindOf(what).reference(what);
    // (The sequences' reference keeps the fields, and their order, it had before #305 used it too)
    return own.kind ? Object.assign({ name, kind: own.kind, ids }, own, { metrics: [...metrics] }) : Object.assign({ name, ids }, own, { metrics: [...metrics] });
  };

  // The manifest of an entry whose every file is there, or null
  async function whole(files, name, metric, n) {
    const text = await files.read(manifestName(name, metric));
    const manifest = text === null ? null : parseManifest(text, metric, n);
    if (!manifest) return null;
    const listed = new Map((await files.list()).map(f => [f.name, f.size]));
    const s = manifest.splits;
    for (let x = 1; x < s.length; x++) {
      if (s[x] === s[x - 1]) continue;
      const encoding = encodingOf(manifest, x - 1);
      if (listed.get(sliceName(name, metric, s[x - 1], s[x], encoding)) !== runBytes(n, s[x - 1], s[x], encoding)) return null;
    }
    return manifest;
  }

  // Reads the pairs of an entry with a distance in [fround(low), high], in workers, a run each
  async function scan(name, manifest, low, high) {
    const s = manifest.splits, runs = [];
    for (let x = 1; x < s.length; x++) {
      if (s[x] === s[x - 1]) continue;
      const encoding = encodingOf(manifest, x - 1);
      runs.push({ file: sliceName(name, manifest.metric, s[x - 1], s[x], encoding), encoding, rowStart: s[x - 1], rowEnd: s[x] });
    }
    const parts = await Promise.all(runs.map(run => MT.runWorker('workers/distance-cache.js',
      Object.assign({ op: 'scan', n: manifest.n, low, high }, run), { name: 'Reading the stored distances' })));
    if (parts.some(p => p.missing)) throw new Error('The stored distances are no longer in this browser.');
    return parts;
  }

  // Marks an entry used, for trimEntries (its manifest is written again)
  const touch = (files, name, metric, manifest) => files.write(manifestName(name, metric), manifestText(manifest)).catch(() => {});

  const ds = {
    // The cache's name for this data and settings, and the links of each metric within its
    // threshold when every metric is stored: { name, parts } (parts[m] as the computing
    // workers give them), { name, parts: null } when they aren't, or null when the cache
    // can't be used here. Allele profiles' `what` has the rows' `ids` too: the manifests are
    // written again for them, as the same calls may come with other IDs.
    async lookup(what) {
      if (!isSupported(env)) return null;
      const { metrics, thresholds } = what;
      try {
        const name = await key(what);
        const files = await store();
        const n = kindOf(what).rows(what), manifests = [];
        for (const metric of metrics) {
          const manifest = await whole(files, name, metric, n);
          if (!manifest) return { name, parts: null };
          manifests.push(manifest);
        }
        const parts = [];
        for (let m = 0; m < metrics.length; m++) parts.push(await scan(name, manifests[m], -Infinity, thresholds[m]));
        const ids = await idsOf(what, what.ids);
        for (let m = 0; m < metrics.length; m++) await touch(files, name, metrics[m], ids ? Object.assign({}, manifests[m], { ids }) : manifests[m]);
        return { name, parts };
      } catch (error) {
        console.warn('Couldn\'t look for stored distances:', error);
        return null;
      }
    },

    // Whether every distance is being written now
    get writing() { return !!writing; },
    // Why every distance couldn't be kept for this session, for the user, or null
    get problem() { return problem && problem.session === env.session ? problem.message : null; },

    // Stops writing (another load, or Cancel)
    stop() {
      if (writing) writing.scope.cancel();
      writing = null;
      problem = null;
    },

    // Writes every distance of `ids` (the node IDs in row order, whose data `what` gives) for
    // each metric, in the background, and refers the session to them when that is
    // done. Resolves to null once written, or to the message for the user when it couldn't be.
    async write(what) {
      const { name, ids, metrics, splits } = what;
      const kind = kindOf(what);
      ds.stop();
      const target = env.session, data = target.data;
      const current = () => env.session === target && target.data === data;
      const scope = MT.workScope();
      const run = writing = { scope };
      const n = kind.rows(what), pairs = n * (n - 1) / 2;
      const entries = new Set(metrics.map(metric => name + '.' + metric));
      const runs = splits.slice(1).map((rowEnd, w) => ({ rowStart: splits[w], rowEnd })).filter(r => r.rowEnd > r.rowStart);
      const files = await store();
      const bytes = 4 * pairs * metrics.length;
      // Read once per write, as the quota can change (#621)
      const limit = storeLimit(await storageQuota(env));
      const done = message => {
        if (writing === run) writing = null;
        if (message && current()) problem = { session: target, message };
        MT.events.emit('stored-distances-change');
        return message;
      };
      const removeAll = async () => {
        for (const metric of metrics) {
          for (const r of runs) for (const e of Object.keys(ENCODINGS)) await files.remove(sliceName(name, metric, r.rowStart, r.rowEnd, e)).catch(() => {});
        }
      };
      try {
        if (bytes > limit) return done(db.describeError(Object.assign(new Error('too large'), { tooLarge: true }), 'distances'));
        await trimEntries(files, limit - bytes, entries);
        if (!(await hasRoom(bytes, env))) return done(db.describeError(Object.assign(new Error('no room'), { name: 'QuotaExceededError' }), 'distances'));
        MT.events.emit('stored-distances-change');
        const job = kind.job(what);
        // Each run's worker needs every sequence: packed once into shared memory where the page
        // is cross-origin isolated, rather than copied to each (#481). Packed here, not kept
        // from the links' computation, so the buffer isn't held while the network is drawn.
        if (job.seqs && runs.length > 1) job.seqs = shareSequences(job.seqs, env);
        // The allele profiles likewise (#500)
        if (job.profile && runs.length > 1) job.profile = shareProfile(job.profile, env);
        const results = await Promise.all(runs.map(r => MT.runWorker(kind.worker, Object.assign({}, job, {
          store: true, metrics, rowStart: r.rowStart, rowEnd: r.rowEnd,
          // Count metrics are kept as integers where they fit (#501). Averaging ambiguous bases
          // (average, and HIV-TRACE -g) makes fractional counts, so those go straight to Float32
          // rather than being written as integers, refused and written again.
          counts: metrics.map(metric => !!(MT.distanceMetrics[metric] && MT.distanceMetrics[metric].count) && !fractionalCounts(job.mode)),
          files: metrics.map(metric => sliceName(name, metric, r.rowStart, r.rowEnd))
        }), { name: 'Storing the distances', scope })));
        const failed = results.find(r => !r.stored);
        if (failed) {
          if (writing === run) await removeAll();
          // Without sync access handles (no OPFS writes in a worker) it is as before #468, silently
          return done(failed.reason === 'unsupported' ? null : db.describeError(failed.reason === 'quota' ? Object.assign(new Error(failed.message), { name: 'QuotaExceededError' }) : new Error(failed.message), 'distances'));
        }
        const idsName = await idsOf(what, ids);
        for (let m = 0; m < metrics.length; m++) {
          const metric = metrics[m];
          // Each interval of splits has its run's encoding ('f32' for an empty one)
          let w = 0;
          const encodings = splits.slice(1).map((rowEnd, x) => rowEnd > splits[x] ? results[w++].encodings[m] : 'f32');
          // (Without the encoding a file from an earlier write has, which this one replaced)
          for (let x = 0; x < encodings.length; x++) {
            if (splits[x + 1] > splits[x] && encodings[x] !== 'f32') await files.remove(sliceName(name, metric, splits[x], splits[x + 1], 'f32')).catch(() => {});
            if (splits[x + 1] > splits[x] && encodings[x] !== 'u16') await files.remove(sliceName(name, metric, splits[x], splits[x + 1], 'u16')).catch(() => {});
          }
          await files.write(manifestName(name, metric), manifestText({ metric, n, splits, ids: idsName, encodings }));
        }
        if (current() && writing === run) {
          const reference = referenceTo(what, name, ids, metrics);
          verified.add(reference);
          target.distanceCache = reference;
        }
        return done(null);
      } catch (error) {
        // (Cut short, its files are left to the next trim: another run may be writing them again)
        if (error && error.cancelled) return done(null);
        console.warn('Couldn\'t store every distance:', error);
        if (writing === run) await removeAll().catch(() => {});
        return done(db.describeError(error, 'distances'));
      }
    },

    // Refers the session to an entry found whole (lookup), with no writing. `what` is as
    // write's, without the splits.
    use(what) {
      ds.stop();
      const reference = referenceTo(what, what.name, what.ids, what.metrics);
      verified.add(reference);
      env.session.distanceCache = reference;
      MT.events.emit('stored-distances-change');
    },

    // Adds the links of `field` (a metric the session's files hold) between its stored
    // threshold and `threshold`, and raises the stored threshold. Resolves to true once
    // they are added, or rejects saying why they can't be.
    loadMore(field, threshold) {
      const next = queue.then(() => more(field, threshold));
      queue = next.catch(() => {});
      return next;
    }
  };

  async function more(field, threshold) {
    const target = env.session, data = target.data, reference = target.distanceCache;
    if (!isObject(reference) || !Array.isArray(reference.metrics) || !reference.metrics.includes(field)) throw new Error('No distances are stored for this session.');
    const storedAll = MT.settings.get('link-stored-thresholds') || {};
    const low = Object.hasOwn(storedAll, field) ? Number(storedAll[field]) : null;
    // (An earlier load in the queue has gone past it already)
    if (low === null || !(threshold > low)) return true;
    const kind = kindOf(reference);
    const n = reference.ids.length;
    const byId = new Map(data.nodes.map(d => [d._id, d]));
    if (!verified.has(reference) && reference.kind !== 'profiles') {
      const seqs = reference.ids.map(id => byId.has(id) ? byId.get(id).seq : undefined);
      if (!seqs.every(s => typeof s === 'string') || await key({ seqs, mode: reference.mode, fraction: reference.fraction }) !== reference.name) {
        throw new Error('The stored distances are for other sequences.');
      }
      verified.add(reference);
    }
    const files = await store();
    const manifest = await whole(files, reference.name, field, n);
    if (!manifest) throw new Error('The stored distances are no longer in this browser.');
    // Allele profiles: a session keeps no calls to hash, so the entry must have been written
    // (or found) for these very IDs, in this order
    if (!verified.has(reference)) {
      if (!reference.ids.every(id => byId.has(id)) || manifest.ids !== await idsDigest(reference.ids, env)) {
        throw new Error('The stored distances are for other allele profiles.');
      }
      verified.add(reference);
    }
    const parts = await scan(reference.name, manifest, low, threshold);
    if (env.session !== target || target.data !== data) return false;
    const ids = reference.ids, origin = kind.origin;
    MT.session.addLinks((function* () {
      for (const { source, target: to, distance } of parts) {
        for (let l = 0; l < distance.length; l++) {
          const [a, b] = kind.link(ids, source[l], to[l]);
          yield { source: a, target: b, [field]: distance[l], origin: [origin] };
        }
      }
    })());
    MT.settings.set('link-stored-thresholds', Object.assign({}, MT.settings.get('link-stored-thresholds'), { [field]: threshold }));
    touch(files, reference.name, field, manifest);
    return true;
  }

  return ds;
}
