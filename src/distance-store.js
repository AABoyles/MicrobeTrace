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
//   <name>.<metric>.json   { format, version, metric, n, splits }
// <name> is the SHA-256 of what decides the distances (cacheText: the sequences in order,
// the ambiguity mode and, for HIV-TRACE -g, its fraction); the metric is in the file name.
// One file per run, rather than one per metric written by every worker at its own offset:
// Chromium's createSyncAccessHandle takes an exclusive lock on its file, and the
// "readwrite-unsafe" mode that would let several workers share one is not everywhere, so
// each worker writes only files no other worker opens. Reading needs no lock (File.slice).
//
// The session refers to the files (session.distanceCache, written here and validated as
// loaded data in MTSessionFormat.validate):
//   { name: 'sha256-<64 hex>', ids: [the node IDs in row order], mode, fraction, metrics }
// A reference this page didn't write (a stash, a saved file) is used only once the nodes'
// sequences, in that order, hash to its name, so it can't attach another dataset's distances.
//
// The files are a cache, never the only copy: the browser may clear them (Safari after
// seven days without a visit), so every read handles a missing or short file by falling
// back to what happened before #468 (the stored-range warning). They are kept to MAX_BYTES
// in all, least recently used first, and only when the storage quota has room
// (opfs-store.js hasRoom). Delete everything removes them with the rest of OPFS.

import { isSupported, isContentName, contentName, openStore, hasRoom } from './opfs-store.js';
import { db } from './db.js';

export const SUBDIRECTORY = 'distances';
// The most the cache keeps on disk, in all. 20,000 sequences make 200 million pairs, 800 MB a
// metric. (A maintainer may want this to follow navigator.storage.estimate() instead.)
export const MAX_BYTES = 2 * 1024 ** 3;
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
 * @param {{ seqs: string[], mode: string, fraction: number }} what
 * @param {any} [env]
 */
export const cacheKey = (what, env = globalThis) => contentName(cacheText(what), env);

export const isMetricName = metric => typeof metric === 'string' && METRIC.test(metric);
export const sliceName = (name, metric, rowStart, rowEnd) => `${name}.${metric}.${rowStart}-${rowEnd}.f32`;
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

export const manifestText = ({ metric, n, splits }) => JSON.stringify({ format: FORMAT, version: VERSION, metric, n, splits });

// A manifest's runs of rows, or null when it isn't one for this metric and n rows
export function parseManifest(text, metric, n) {
  let m;
  try { m = JSON.parse(text); } catch { return null; }
  if (!m || m.format !== FORMAT || m.version !== VERSION || m.metric !== metric || m.n !== n) return null;
  const s = m.splits;
  if (!Array.isArray(s) || s.length < 2 || s[0] !== 0 || s[s.length - 1] !== n) return null;
  for (let x = 1; x < s.length; x++) if (!Number.isInteger(s[x]) || s[x] < s[x - 1]) return null;
  return { metric, n, splits: s };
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
  const lo = Math.fround(low);
  let { i, j } = cursor;
  for (let k = 0; k < values.length; k++) {
    const v = values[k];
    if (v >= lo && v <= high) {
      out.source.push(i);
      out.target.push(j);
      out.distance.push(v);
    }
    if (++j >= n) { i++; j = i + 1; }
  }
  cursor.i = i;
  cursor.j = j;
}

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);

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

  const key = what => MT.runWorker('workers/distance-cache.js', Object.assign({ op: 'key' }, what), { name: 'Storing the distances' }).then(r => r.name);

  // The manifest of an entry whose every file is there, or null
  async function whole(files, name, metric, n) {
    const text = await files.read(manifestName(name, metric));
    const manifest = text === null ? null : parseManifest(text, metric, n);
    if (!manifest) return null;
    const listed = new Map((await files.list()).map(f => [f.name, f.size]));
    const s = manifest.splits;
    for (let x = 1; x < s.length; x++) {
      if (s[x] === s[x - 1]) continue;
      if (listed.get(sliceName(name, metric, s[x - 1], s[x])) !== 4 * pairsIn(n, s[x - 1], s[x])) return null;
    }
    return manifest;
  }

  // Reads the pairs of an entry with a distance in [fround(low), high], in workers, a run each
  async function scan(name, manifest, low, high) {
    const s = manifest.splits, runs = [];
    for (let x = 1; x < s.length; x++) {
      if (s[x] === s[x - 1]) continue;
      runs.push({ file: sliceName(name, manifest.metric, s[x - 1], s[x]), rowStart: s[x - 1], rowEnd: s[x] });
    }
    const parts = await Promise.all(runs.map(run => MT.runWorker('workers/distance-cache.js',
      Object.assign({ op: 'scan', n: manifest.n, low, high }, run), { name: 'Reading the stored distances' })));
    if (parts.some(p => p.missing)) throw new Error('The stored distances are no longer in this browser.');
    return parts;
  }

  // Marks an entry used, for trimEntries (its manifest is written again)
  const touch = (files, name, metric, manifest) => files.write(manifestName(name, metric), manifestText(manifest)).catch(() => {});

  const ds = {
    // The cache's name for these sequences and settings, and the links of each metric within
    // its threshold when every metric is stored: { name, parts } (parts[m] as computeLinks's
    // workers give them), { name, parts: null } when they aren't, or null when the cache
    // can't be used here.
    async lookup({ seqs, mode, fraction, metrics, thresholds }) {
      if (!isSupported(env)) return null;
      try {
        const name = await key({ seqs, mode, fraction });
        const files = await store();
        const n = seqs.length, manifests = [];
        for (const metric of metrics) {
          const manifest = await whole(files, name, metric, n);
          if (!manifest) return { name, parts: null };
          manifests.push(manifest);
        }
        const parts = [];
        for (let m = 0; m < metrics.length; m++) parts.push(await scan(name, manifests[m], -Infinity, thresholds[m]));
        for (let m = 0; m < metrics.length; m++) await touch(files, name, metrics[m], manifests[m]);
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

    // Writes every distance of `ids` (the node IDs in row order, with their sequences seqs)
    // for each metric, in the background, and refers the session to them when that is
    // done. Resolves to null once written, or to the message for the user when it couldn't be.
    async write({ name, ids, seqs, mode, fraction, metrics, splits }) {
      ds.stop();
      const target = env.session, data = target.data;
      const current = () => env.session === target && target.data === data;
      const scope = MT.workScope();
      const run = writing = { scope };
      const n = seqs.length, pairs = n * (n - 1) / 2;
      const entries = new Set(metrics.map(metric => name + '.' + metric));
      const runs = splits.slice(1).map((rowEnd, w) => ({ rowStart: splits[w], rowEnd })).filter(r => r.rowEnd > r.rowStart);
      const files = await store();
      const bytes = 4 * pairs * metrics.length;
      const done = message => {
        if (writing === run) writing = null;
        if (message && current()) problem = { session: target, message };
        MT.events.emit('stored-distances-change');
        return message;
      };
      const removeAll = async () => {
        for (const metric of metrics) {
          for (const r of runs) await files.remove(sliceName(name, metric, r.rowStart, r.rowEnd)).catch(() => {});
        }
      };
      try {
        if (bytes > MAX_BYTES) return done(db.describeError(Object.assign(new Error('too large'), { tooLarge: true }), 'distances'));
        await trimEntries(files, MAX_BYTES - bytes, entries);
        if (!(await hasRoom(bytes, env))) return done(db.describeError(Object.assign(new Error('no room'), { name: 'QuotaExceededError' }), 'distances'));
        MT.events.emit('stored-distances-change');
        const results = await Promise.all(runs.map(r => MT.runWorker('workers/compute-links.js', {
          store: true, seqs, metrics, mode, fraction, rowStart: r.rowStart, rowEnd: r.rowEnd,
          files: metrics.map(metric => sliceName(name, metric, r.rowStart, r.rowEnd))
        }, { name: 'Storing the distances', scope })));
        const failed = results.find(r => !r.stored);
        if (failed) {
          if (writing === run) await removeAll();
          // Without sync access handles (no OPFS writes in a worker) it is as before #468, silently
          return done(failed.reason === 'unsupported' ? null : db.describeError(failed.reason === 'quota' ? Object.assign(new Error(failed.message), { name: 'QuotaExceededError' }) : new Error(failed.message), 'distances'));
        }
        for (const metric of metrics) await files.write(manifestName(name, metric), manifestText({ metric, n, splits }));
        if (current() && writing === run) {
          const reference = { name, ids, mode, fraction, metrics: [...metrics] };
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

    // Refers the session to an entry found whole (lookup), with no writing
    use({ name, ids, mode, fraction, metrics }) {
      ds.stop();
      const reference = { name, ids, mode, fraction, metrics: [...metrics] };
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
    const n = reference.ids.length;
    if (!verified.has(reference)) {
      const byId = new Map(data.nodes.map(d => [d._id, d]));
      const seqs = reference.ids.map(id => byId.has(id) ? byId.get(id).seq : undefined);
      if (!seqs.every(s => typeof s === 'string') || await key({ seqs, mode: reference.mode, fraction: reference.fraction }) !== reference.name) {
        throw new Error('The stored distances are for other sequences.');
      }
      verified.add(reference);
    }
    const files = await store();
    const manifest = await whole(files, reference.name, field, n);
    if (!manifest) throw new Error('The stored distances are no longer in this browser.');
    const parts = await scan(reference.name, manifest, low, threshold);
    if (env.session !== target || target.data !== data) return false;
    const ids = reference.ids;
    MT.session.addLinks((function* () {
      for (const { source, target: to, distance } of parts) {
        for (let l = 0; l < distance.length; l++) {
          yield { source: ids[to[l]], target: ids[source[l]], [field]: distance[l], origin: ['Genetic Distance'] };
        }
      }
    })());
    MT.settings.set('link-stored-thresholds', Object.assign({}, MT.settings.get('link-stored-thresholds'), { [field]: threshold }));
    touch(files, reference.name, field, manifest);
    return true;
  }

  return ds;
}
