// @ts-check
// Links and clusters: distances, links, trees, clusters and statistics.
//
// Consensus and distances, the links within a threshold, the distance matrix,
// trees and nearest-neighbour and spanning-tree pruning, clusters, what is
// visible, and the statistics.
//
// An ES module (#323) that adds to MT: installX(MT, env), which createMT in common.js calls
// (#341). It uses these MT names from the other files at run time, through MT:
//   common.js: debug, events, linkObject, nodeConflicts,
//     parseDate, progress, progressDone, runWorker, settings, time
//   colors.js: countLinkOrigins
//   loading.js: align, reportDateColumns
//   ui.js: enableSearch, fillSelect, hideModal
//   views.js: launchView, loadLayout, updateAllViewNeeds
// It reads the session and temp (and the layout) from env, which is self on the page and a
// fake in tests; the browser and library globals (document, Worker, d3, ...) it reads bare.
// The body of the installer is not indented, so that the diff of the change that wrapped it
// stays small.
/** @template {string} S @typedef {import('../workers/messages.js').WorkerReply<S>} Reply */
import { db } from './db.js';
import * as intl from './format.js';
import { isSupported as isOpfsSupported } from './opfs-support.js';
import { MTDates } from './dates.js';
import { evaluateFilters } from './node-filters.js';
import { MTGraph } from './graph.js';
import { shareSequences, shareProfile } from './shared-sequences.js';
import { releaseTexts } from './file-source.js';
// The tree workers' flat arrays, shared with them (#369, #334)
import * as MTFlatTree from '../workers/flat-tree.js';

export function installLinksClusters(MT, env) {

MT.computeConsensus = nodes => {
  if (!nodes) nodes = env.session.data.nodes.filter(d => d.seq);
  return MT.runWorker("workers/compute-consensus.js", nodes, { name: "The consensus computation" }).then(/** @param {Reply<'workers/compute-consensus.js'>} response */ response => {
    MT.time('Consensus Transit', response.start);
    return response.consensus;
  });
};

// The index of a provisional reference among seqs (strings): their medoid by
// k-mer distance, which needs no alignment (#317). -1 if none is usable.
MT.pickReference = (seqs, options = {}) => {
  return MT.runWorker("workers/pick-reference.js", { seqs, ...options }, { name: "Choosing a reference" }).then(/** @param {Reply<'workers/pick-reference.js'>} response */ response => response.index);
};

// Fewer sequences than this make too noisy a vote; their medoid is used instead
MT.minConsensusSequences = 12;

// A reference built from the sequences themselves (#317). A column-wise vote
// over raw sequences means nothing (offsets and indels shift the columns),
// so they are first aligned to a provisional reference, their k-mer medoid,
// and the vote is taken in its coordinates. Sites where most sequences have
// a gap are dropped. nodes are {seq}; scoring is the aligner's scores.
MT.consensusReference = async (nodes, scoring) => {
  const seqs = nodes.map(d => d.seq || "");
  const index = await MT.pickReference(seqs);
  if (index < 0) return "";
  const medoid = seqs[index].toUpperCase().replace(/[-\s]/g, "");
  const usable = seqs.filter(s => /[^-\s]/.test(s));
  if (usable.length < MT.minConsensusSequences) return medoid;
  // Copies, so the caller's nodes keep no trace of this alignment
  const aligned = await MT.align({ nodes: usable.map(seq => ({ seq })), reference: medoid, ...scoring });
  // A sequence the aligner could place nowhere would vote gap at every site
  const placed = aligned.filter(d => /[^-]/.test(d.seq)).map(d => ({ seq: d.seq }));
  if (!placed.length) return medoid;
  const consensus = await MT.computeConsensus(placed);
  return consensus.replace(/-/g, "");
};

// A sequence with fewer than this share of unambiguous sites (A, C, G, T) says almost
// nothing about its relatives (#422).
MT.minUnambiguousFraction = 0.1;

// The IDs of the nodes whose sequences have too few unambiguous sites for a distance to
// mean anything, when the strategy resolves ambiguity (RESOLVE or HIVTRACE-G). Resolution
// reads each ambiguous site as whatever matches, so a sequence that is all N is at distance
// 0 from every sequence and joins every cluster (as in tn93) (#422). Other strategies
// skip or average ambiguous sites, which does not make a distance 0, so they give [].
MT.uninformativeSequences = (nodes, strategy) => {
  const mode = String(strategy || '').toUpperCase();
  if (mode !== 'RESOLVE' && mode !== 'HIVTRACE-G') return [];
  const out = [];
  for (const node of nodes) {
    const seq = node.seq;
    if (!seq) continue;
    let bases = 0;
    for (let i = 0; i < seq.length; i++) {
      const c = seq.charCodeAt(i) | 32; // lower case
      if (c === 97 || c === 99 || c === 103 || c === 116) bases++;
    }
    if (bases < MT.minUnambiguousFraction * seq.length) out.push(node._id);
  }
  return out;
};

MT.computeAmbiguityCounts = () => {
  return new Promise((/** @type {(value?: any) => void} */ resolve, reject) => {
    let nodes = env.session.data.nodes;
    let subset = nodes.filter(d => d.seq);
    const subsetLength = subset.length;
    MT.runWorker("workers/compute-ambiguity-counts.js", subset.map(d => d.seq), { name: "The ambiguity count" }).then(/** @param {Reply<'workers/compute-ambiguity-counts.js'>} response */ response => {
      MT.time('Ambiguity Count Transit', response.start);
      let start = Date.now();
      const dists = new Float32Array(response.counts);
      for (let j = 0; j < subsetLength; j++) {
        nodes[subset[j].index]._ambiguity = dists[j];
      }
      MT.session.addNodeField('_ambiguity');
      MT.time('Ambiguity Count Merge', start);
      resolve();
    }).catch(reject);
  });
};

MT.computeConsensusDistances = () => {
  return new Promise((/** @type {(value?: any) => void} */ resolve, reject) => {
    let start = Date.now();
    let nodes = env.session.data.nodes;
    let nodesLength = nodes.length;
    let subset = [];
    for (let i = 0; i < nodesLength; i++) {
      let node = nodes[i];
      if (node.seq) {
        subset.push({
          index: i,
          seq: node.seq
        });
      } else {
        subset.push({
          index: i,
          seq: ""
        });
      }
    }
    let subsetLength = subset.length;
    MT.runWorker("workers/compute-consensus-distances.js", {
      consensus: env.session.data.consensus,
      subset: subset,
      start: start
    }, { name: "The consensus distance computation" }).then(/** @param {Reply<'workers/compute-consensus-distances.js'>} response */ response => {
      let dists = new Uint32Array(response.dists);
      MT.time('Consensus Difference Transit', response.start);
      start = Date.now();
      for (let j = 0; j < subsetLength; j++) {
        nodes[subset[j].index]._diff = dists[j];
      }
      MT.session.addNodeField('_diff');
      MT.time('Consensus Difference Merge', start);
      resolve();
    }).catch(reject);
  });
};

// Distance metrics computed by bx-distance-models (workers/compute-links.js).
// count: the metric counts sites rather than measuring a proportion, which sets
// the default link threshold.
MT.distanceMetrics = {
  tn93: { label: 'TN93', threshold: 0.015 },
  snps: { label: 'SNPs', threshold: 16, count: true },
  hamming: { label: 'Hamming', threshold: 0.015 },
  p_distance: { label: 'P-Distance', threshold: 0.015 },
  jc69: { label: 'JC69', threshold: 0.015 },
  k2p: { label: 'K2P', threshold: 0.015 },
  tn92: { label: 'TN92', threshold: 0.015 },
  transitions: { label: 'Transitions', threshold: 16, count: true },
  transversions: { label: 'Transversions', threshold: 16, count: true },
  ts_tv_ratio: { label: 'Ts/Tv Ratio', threshold: 2 },
  // Computed from allele profiles, not sequences (`from`; src/alleles.js, #305). A metric
  // computed from other per-node data names what it is computed from here too.
  alleles: { label: 'Allele Differences', threshold: 7, count: true, from: 'profiles' },
  allele_fraction: { label: 'Allele Fraction', threshold: 0.005, from: 'profiles' }
};

// What a distance metric measures, in plain words, and the unit its link
// threshold is in (shown under the metric and threshold controls, #272)
MT.metricHelp = {
  tn93: ['Substitutions per site, correcting for multiple hits and unequal base frequencies. The usual choice for HIV.', 'substitutions per site (0.015 = 1.5%)'],
  tn92: ['Like TN93 but assuming equal base frequencies.', 'substitutions per site (0.015 = 1.5%)'],
  k2p: ['Substitutions per site, with transitions and transversions counted separately.', 'substitutions per site (0.015 = 1.5%)'],
  jc69: ['Substitutions per site, assuming every change is equally likely.', 'substitutions per site (0.015 = 1.5%)'],
  snps: ['The number of sites that differ.', 'differing sites (a count)'],
  hamming: ['The fraction of sites that differ.', 'fraction of sites that differ (0.015 = 1.5%)'],
  p_distance: ['The fraction of compared sites that differ.', 'fraction of sites that differ (0.015 = 1.5%)'],
  transitions: ['The number of purine-purine or pyrimidine-pyrimidine changes (A/G, C/T).', 'transition sites (a count)'],
  transversions: ['The number of purine-pyrimidine changes.', 'transversion sites (a count)'],
  ts_tv_ratio: ['Transitions divided by transversions. A diagnostic, not a distance.', 'a ratio'],
  alleles: ['The number of loci at which two allele profiles (cgMLST or wgMLST) differ, over the loci compared.', 'differing loci (a count)'],
  allele_fraction: ['The fraction of the loci compared at which two allele profiles differ.', 'fraction of loci that differ (0.005 = 0.5%)']
};

// What a metric is computed from: 'sequences', or what its `from` names ('profiles')
MT.metricSource = metric => Object.hasOwn(MT.distanceMetrics, metric) && MT.distanceMetrics[metric].from || 'sequences';

// The step of a threshold for a metric's values
MT.thresholdStep = metric => metric.count ? 1 : metric.threshold < 1 ? 0.001 : 0.1;

// Above this many pairs, 'auto' link storage keeps only the links within the
// link threshold. Below it, every pair's distance is kept in the graph's
// distance triangle (4 bytes per pair: 200 MB for 10,000 sequences).
MT.maxDenseLinks = 5e7;

// parts + 1 row boundaries splitting the upper triangle of an n x n matrix into
// runs of rows with nearly equal numbers of pairs.
MT.rowSplits = (n, parts) => {
  const total = n * (n - 1) / 2;
  let splits = [0], pairs = 0, row = 0;
  for (let p = 1; p < parts; p++) {
    while (row < n && pairs < total * p / parts) pairs += n - 1 - row++;
    splits.push(row);
  }
  splits.push(n);
  return splits;
};

// The metrics computed from the sequences: the distance metric first, then
// any others chosen to compute too
MT.computedMetrics = (widgets = env.session.style.widgets) => {
  // The distance metric comes from the session too, so a name that isn't one of ours (such as
  // "constructor") falls back to the default rather than being computed (#386)
  const named = widgets['default-distance-metric'];
  // Only those computed from sequences: an allele metric is computed from profiles (#305)
  const metric = Object.hasOwn(MT.distanceMetrics, named) && MT.metricSource(named) === 'sequences' ? named : MT.defaultWidgets['default-distance-metric'];
  // Own properties only: a name like "constructor" is inherited from Object.prototype, not a metric (#386)
  const also = (widgets['distance-metrics-also'] || []).filter(m => m !== metric && Object.hasOwn(MT.distanceMetrics, m) && MT.metricSource(m) === 'sequences');
  return [metric, ...new Set(also)];
};

// The metrics computed from another kind of data than sequences (`from`, such as 'profiles'):
// the distance metric when it is one of them, or else the first of them, then any others of
// them chosen to compute too (#305)
MT.metricsFrom = (from, widgets = env.session.style.widgets) => {
  const own = Object.keys(MT.distanceMetrics).filter(m => MT.metricSource(m) === from);
  const named = widgets['default-distance-metric'];
  const metric = own.includes(named) ? named : own[0];
  const also = (widgets['distance-metrics-also'] || []).filter(m => m !== metric && own.includes(m));
  return metric ? [metric, ...new Set(also)] : [];
};

// The metric a link field holds, if it holds a computed one. Each is kept
// under its own name (tn93, snps…); sessions from before this kept the
// distance metric's as distance, which they filter on.
// Own properties only: a field named "constructor" or "__proto__" is not a metric,
// though Object.prototype has properties with those names (#386)
MT.fieldMetric = field => Object.hasOwn(MT.distanceMetrics, field) ? field : null;

// Why the network shows no link, when the data has links and every one is farther apart than the
// link threshold: '' otherwise (#424). Without it a launch looks like a broken network.
MT.noLinkNote = () => {
  const g = env.session.data.graph;
  if (!g || !g.edgeCount || g.visibleCount > 0) return '';
  const field = MT.settings.get('link-sort-variable'), threshold = Number(MT.settings.get('link-threshold'));
  if (!field || !Number.isFinite(threshold)) return '';
  let smallest = Infinity, measured = 0;
  g.forEachValue(field, v => { if (typeof v === 'number') { measured++; if (v < smallest) smallest = v; } });
  if (!measured || !Number.isFinite(smallest) || smallest <= threshold) return '';
  return `No link is within ${threshold}; the smallest distance is ${Number(smallest.toPrecision(4))}. Raise the link threshold.`;
};

// The threshold the stored links of a field were limited to, if a threshold
// above it would show fewer links than the data has (sparse storage), else null.
MT.storedThresholdBelow = (field, threshold) => {
  // Own properties only, so a field named like an object property has no stored threshold (#386)
  const storedAll = MT.settings.get('link-stored-thresholds') || {};
  const stored = Object.hasOwn(storedAll, field) ? storedAll[field] : undefined;
  return stored != null && parseFloat(threshold) > stored ? stored : null;
};

// Every pairwise distance kept on disk (src/distance-store.js, #468), so a higher threshold
// shows more links without a reload. The module loads on first use, as it isn't needed at startup.
let distanceStore = null;
MT.distanceStore = () => distanceStore || (distanceStore = import('./distance-store.js')
  .then(module => (loadedStore = module.createDistanceStore({ MT, env })))
  .catch(error => { distanceStore = null; throw error; }));
// The store once loaded, for the questions the page asks synchronously
let loadedStore = null;
// Whether every distance is being written now, and why it couldn't be, for the user (null
// when it could, or wasn't tried)
MT.storingDistances = () => !!(loadedStore && loadedStore.writing);
MT.storedDistancesProblem = () => loadedStore ? loadedStore.problem : null;
// A new session (File > New, or another opened) stops the writing, whose files would be the old one's
MT.events.on('session-data-change', what => { if (what.includes('reset') && loadedStore) loadedStore.stop(); });
// References whose files turned out to be gone (or another dataset's): they aren't tried again
const unusable = new WeakSet();

// Whether the links of `field` past its stored threshold can be read from disk
MT.storedLinksAvailable = field => {
  const reference = env.session.distanceCache;
  return !!reference && typeof reference === 'object' && Array.isArray(reference.metrics) &&
    reference.metrics.includes(field) && !unusable.has(reference);
};

// Adds the links of `field` up to `threshold` from disk, and raises its stored threshold.
// Resolves to true when they were added (or needn't be), false when they can't be.
MT.loadStoredLinks = async (field, threshold) => {
  const reference = env.session.distanceCache;
  if (!MT.storedLinksAvailable(field)) return false;
  try {
    const ds = await MT.distanceStore();
    MT.debug(`Loading the ${field} links up to ${threshold} from the stored distances`);
    return await ds.loadMore(field, threshold);
  } catch (error) {
    console.warn('Couldn\'t read the stored distances:', error);
    unusable.add(reference);
    return false;
  }
};

let computeGeneration = 0;
// Before distances are computed: the session's distances on disk are its no longer, until new
// ones are found or written (#468). Keeping only the links within the threshold (sparse), every
// distance may be on disk already, from loading the same data before: lookup says (null when it
// can't). `what` is the distance store's (src/distance-store.js), with metrics and thresholds.
const findStored = async (what, n, sparse) => {
  computeGeneration++;
  delete env.session.distanceCache;
  if (loadedStore) loadedStore.stop();
  return sparse && n > 1 && isOpfsSupported(env) ? MT.distanceStore().then(ds => ds.lookup(what)).catch(() => null) : null;
};
// The links findStored read, as the computing workers give them: parts[w].results[m]
const storedParts = (found, metrics) => {
  const parts = [];
  found.parts.forEach((metricParts, m) => metricParts.forEach((part, w) => {
    if (!parts[w]) parts[w] = { results: [], start: Date.now() };
    parts[w].results[m] = part;
  }));
  // (A metric's runs may be fewer than another's; those it lacks are empty)
  const none = { source: new Uint32Array(0), target: new Uint32Array(0), distance: new Float32Array(0) };
  parts.forEach(p => metrics.forEach((m, i) => { if (!p.results[i]) p.results[i] = none; }));
  return parts;
};
// Once the links are added: refers the session to the distances found, or writes them all.
// `what` is the store's, with name, ids, metrics and splits.
const keepStored = async (found, what) => {
  const ds = await MT.distanceStore();
  if (found.parts) return ds.use(what);
  // In the background, once the network is shown: it computes every pair in full, which
  // takes longer than finding those within the threshold, and would slow the loading
  const generation = computeGeneration, session = env.session, data = session.data;
  const off = MT.events.on('session-loaded', () => {
    off();
    if (generation === computeGeneration && env.session === session && session.data === data) ds.write(what);
  });
};

// The sparse links of metric i from every worker's part, joined into one set of arrays, so the
// graph takes them in one batch and builds its index once (#618). The parts are in row order, and
// each array keeps its type (Uint32Array rows, Float64Array distances from compute-links.js).
const joinSparse = (parts, i) => {
  const join = key => {
    const arrays = parts.map(({ results }) => results[i][key]);
    const out = new arrays[0].constructor(arrays.reduce((n, a) => n + a.length, 0));
    let at = 0;
    arrays.forEach(a => { out.set(a, at); at += a.length; });
    return out;
  };
  return { source: join('source'), target: join('target'), distance: join('distance') };
};

MT.computeLinks = async subset => {
  const widgets = env.session.style.widgets;
  const metrics = MT.computedMetrics(widgets), metric = metrics[0];
  const strategy = (widgets['ambiguity-resolution-strategy'] || 'SKIP').toUpperCase();
  // HIV-TRACE -g (tn93 -a resolve -g F) decides pair by pair, in the worker:
  // a pair is averaged when the sites resolution touched are at least F of its
  // compared sites, and resolved otherwise.
  const order = subset;

  const n = order.length;
  const pairs = n * (n - 1) / 2;
  const storage = widgets['link-storage'];
  // Each metric kept takes its own 4 bytes a pair
  const sparse = storage === 'threshold' || (storage !== 'all' && pairs * metrics.length > MT.maxDenseLinks);
  // Kept within the link threshold for the distance metric, and within their
  // own default thresholds for the others
  const thresholds = sparse ? metrics.map((m, i) => i === 0 ? parseFloat(widgets['link-threshold']) : MT.distanceMetrics[m].threshold) : null;
  if (sparse) MT.debug(`Keeping only links with ${metrics.map((m, i) => `${m} <= ${thresholds[i]}`).join(', ')} (${pairs.toLocaleString()} pairs)`);

  const seqs = order.map(d => d.seq);
  const cores = Math.min(navigator.hardwareConcurrency || 4, 8);
  const workers = Math.max(1, Math.min(cores, Math.ceil(pairs / 1e5)));
  const splits = MT.rowSplits(n, workers);
  const message = {
    seqs,
    metric,
    metrics,
    mode: strategy === 'HIVTRACE-G' ? 'hivtrace-g' : strategy.toLowerCase(),
    fraction: parseFloat(widgets['ambiguity-threshold']),
    threshold: thresholds && thresholds[0],
    thresholds
  };

  // Keeping only the links within the threshold, the links may be read from disk, and none computed
  const found = await findStored(message, n, sparse);

  // Each worker's results, a part per metric
  // Progress is the share of the distance workers done: a worker counts as
  // done when it replies
  let parts;
  if (found && found.parts) {
    MT.debug('Read every link within the threshold from the stored distances');
    parts = storedParts(found, metrics);
  } else {
    // Each worker's share is a fraction of its pairs, reported as the worker goes (#621); the
    // splits are balanced by pairs, so the bar is the mean of the shares
    const done = splits.slice(1).map(() => 0);
    const report = () => MT.progress('Computing distances', done.reduce((a, b) => a + b, 0), done.length);
    report();
    // Several workers, cross-origin isolated: the sequences are packed once into shared memory
    // that every worker reads, rather than copied to each (#481). One worker gets the strings.
    const shared = workers > 1 ? Object.assign({}, message, { seqs: shareSequences(seqs, env) }) : message;
    parts = await Promise.all(splits.slice(1).map((rowEnd, w) =>
      MT.runWorker('workers/compute-links.js',
        Object.assign({ rowStart: splits[w], rowEnd }, shared), {
          name: "The distance computation",
          onProgress: fraction => { done[w] = fraction; report(); }
        })
        .then(data => { done[w] = 1; report(); return data; })));
  }
  // Cancel (MT.cancelWork) rejects the workers above, so nothing below runs for a cancelled run.
  // The stored thresholds are remembered only once the links are going in, so a cancelled run
  // leaves the settings as they were (#621)
  if (MT.workCancelled()) throw Object.assign(new Error("it was cancelled"), { cancelled: true });
  // Where only links within a threshold are kept, remember it (#228)
  const stored = Object.assign({}, widgets['link-stored-thresholds']);
  metrics.forEach((m, i) => { if (sparse) stored[m] = thresholds[i]; else delete stored[m]; });
  MT.settings.set('link-stored-thresholds', stored);

  MT.time('Links Transit', Math.min(...parts.map(p => p.start)));
  let start = Date.now();
  const g = env.session.data.graph;
  const before = g.edgeCount;
  const ids = order.map(d => d._id);
  metrics.forEach((m, i) => {
    const field = m;
    MT.session.addLinkField(field);
    if (sparse) {
      // One batch per metric (#618). The workers' rows are swapped here, as they always were:
      // the source of a link is the row the worker calls its target.
      const { source, target, distance } = joinSparse(parts, i);
      g.addLinkBatch(ids, target, source, field, distance, 'Genetic Distance');
    } else {
      // The parts are consecutive runs of the upper triangle, in order.
      const tri = new Float32Array(pairs);
      let offset = 0;
      parts.forEach(({ results }) => {
        tri.set(results[i].distances, offset);
        offset += results[i].distances.length;
      });
      g.setDistances(order.map(d => d._id), tri, field, 'Genetic Distance');
    }
  });
  MT.time('Links Merge', start);
  if (found) await keepStored(found, { name: found.name, ids: order.map(d => d._id), seqs, mode: message.mode, fraction: message.fraction, metrics, splits });
  return g.edgeCount - before;
};

// The distances between every pair of `ids` for `metrics`, computed in workers from some data
// other than sequences (#305): what the allele profiles use, and any other per-node data can.
// `worker` is the worker's script, given `message` and { metrics, thresholds, rowStart, rowEnd }
// and replying { results } as workers/compute-links.js does (a result a metric: { distances },
// every pair's in the rows, or with thresholds { source, target, distance }, the pairs within
// them, source and target the rows' indexes). The distances are kept as the sequences' are:
// every pair's in the graph's distance triangle (dense), or, past MT.maxDenseLinks pairs (or as
// the link storage setting says), only the links within the thresholds, whose stored thresholds
// are remembered (sparse). The distance metric's threshold is the link threshold, and another's
// its default. `origin` is the links' origin. Resolves to the number of links added.
// With `stored` (the distance store's `what` for this data, src/distance-store.js), kept sparse,
// every distance is kept on disk as the sequences' are (#468): read from there when this data
// was loaded before, and otherwise written in the background once the network is shown.
MT.computePairwise = async ({ ids, metrics, worker, message = /** @type {any} */ ({}), origin, name = 'The distance computation', progress = 'Computing distances', stored: storedWhat = null }) => {
  const widgets = env.session.style.widgets;
  const n = ids.length, pairs = n * (n - 1) / 2;
  const g = env.session.data.graph;
  const storage = widgets['link-storage'];
  // The graph keeps one dense triangle, of one set of rows: another set's distances (sequences
  // loaded beside the profiles, of other nodes) are kept as links
  const clash = !!g.dense && (g.dense.n !== n || ids.some((id, r) => g.index.get('' + id) !== g.dense.rows[r]));
  const sparse = storage === 'threshold' || clash || (storage !== 'all' && pairs * metrics.length > MT.maxDenseLinks);
  const thresholds = sparse ? metrics.map(m => m === widgets['default-distance-metric'] ? parseFloat(widgets['link-threshold']) : MT.distanceMetrics[m].threshold) : null;
  const stored = Object.assign({}, widgets['link-stored-thresholds']);
  metrics.forEach((m, i) => { if (sparse) stored[m] = thresholds[i]; else delete stored[m]; });
  MT.settings.set('link-stored-thresholds', stored);
  if (n < 2) return 0;

  const cores = Math.min(navigator.hardwareConcurrency || 4, 8);
  const workers = Math.max(1, Math.min(cores, Math.ceil(pairs / 1e5)));
  const splits = MT.rowSplits(n, workers);
  const found = storedWhat ? await findStored(Object.assign({}, storedWhat, { ids, metrics, thresholds }), n, sparse) : null;
  let parts;
  if (found && found.parts) {
    MT.debug('Read every link within the threshold from the stored distances');
    parts = storedParts(found, metrics);
  } else {
    const done = splits.slice(1).map(() => 0);
    const report = () => MT.progress(progress, done.reduce((a, b) => a + b, 0), done.length);
    report();
    // Allele profiles, cross-origin isolated: shared with every worker rather than copied (#500)
    const shared = workers > 1 && message.profile ? Object.assign({}, message, { profile: shareProfile(message.profile, env) }) : message;
    parts = await Promise.all(splits.slice(1).map((rowEnd, w) =>
      MT.runWorker(worker, Object.assign({}, shared, { metrics, thresholds, rowStart: splits[w], rowEnd }), { name })
        .then(data => { done[w] = 1; report(); return data; })));
  }

  const start = Date.now(), before = g.edgeCount;
  metrics.forEach((field, i) => {
    MT.session.addLinkField(field);
    if (sparse) {
      // One batch per metric (#618)
      const joined = joinSparse(parts, i);
      g.addLinkBatch(ids, joined.source, joined.target, field, joined.distance, origin);
    } else {
      const tri = new Float32Array(pairs);
      let offset = 0;
      parts.forEach(({ results }) => {
        tri.set(results[i].distances, offset);
        offset += results[i].distances.length;
      });
      g.setDistances(ids, tri, field, origin);
    }
  });
  MT.time('Pairwise Merge', start);
  if (found) await keepStored(found, Object.assign({}, storedWhat, { name: found.name, ids, metrics, splits }));
  return g.edgeCount - before;
};

// The links between allele profiles (#305): `profile` is what encodeProfiles (src/alleles.js)
// gives for the nodes `ids`, in its rows' order. The missing calls are treated as the
// allele-missing setting says, and pairs comparing fewer loci than allele-min-shared have none.
MT.computeProfileLinks = (ids, profile) => {
  const widgets = env.session.style.widgets;
  const missing = widgets['allele-missing'] === 'absolute' ? 'absolute' : 'pairwise';
  const minShared = Math.max(1, parseInt(widgets['allele-min-shared'], 10) || 1);
  return MT.computePairwise({
    ids,
    metrics: MT.metricsFrom('profiles', widgets),
    worker: 'workers/compute-allele-links.js',
    message: { profile, missing, minShared },
    // Every distance kept on disk (#468), unless sequences were loaded too: the session refers
    // to one set of stored distances, and the sequences' keep theirs
    stored: env.session.meta && env.session.meta.anySequences ? null : { kind: 'profiles', profile, missing, minShared },
    origin: 'Allele Distance',
    name: 'The allele distance computation',
    progress: 'Comparing allele profiles'
  });
};

// Distances between every pair of nodes, for the given link field, as a
// condensed upper triangle (NaN where there's no link) over labels.
MT.getCondensedDM = (metric, labels) => {
  const g = env.session.data.graph;
  metric = metric || MT.settings.get('link-sort-variable');
  labels = labels || MT.getDMLabels();
  const n = labels.length;
  const pos = new Int32Array(g.nodeCount).fill(-1);
  labels.forEach((id, i) => {
    const x = g.index.get(id);
    if (x !== undefined) pos[x] = i;
  });
  const tri = new Float64Array(n * (n - 1) / 2).fill(NaN);
  g.forEachValue(metric, (v, e, s, t) => {
    let i = pos[s], j = pos[t];
    if (typeof v !== 'number') v = parseFloat(v); // XLSX link files give strings
    if (i < 0 || j < 0 || isNaN(v)) return;
    if (i > j) [i, j] = [j, i];
    tri[MTGraph.pairIndex(i, j, n)] = v;
  });
  return { labels, tri };
};

// The link fields that hold numbers, for views that draw one as a variable (#376): the distance
// metrics computed, and number columns of link files. Fields MicrobeTrace keeps for itself are left out.
const LINK_OWN = ['index', '_id', 'id', 'selected', 'visible', 'origin', 'seq', 'source', 'target', 'nn', 'directed', 'cluster'];
MT.numericLinkFields = () => {
  const g = env.session.data.graph;
  return env.session.data.linkFields.filter(field => {
    if (LINK_OWN.includes(field) || field[0] === '_') return false;
    if (g.denseValues(field)) return true;
    const col = g.columns.get(field);
    if (!col) return false;
    // (XLSX link files give numbers as text, which MT.getCondensedDM reads)
    for (let e = 0; e < g.m && e < col.data.length; e++) {
      const v = col.data[e];
      if (v == null || v === '') continue;
      if (col.numeric ? v === v : typeof v === 'number' ? v === v : /^\s*[-+]?(\d|\.\d)/.test(v) && !isNaN(parseFloat(v))) return true;
    }
    return false;
  });
};

// The row order of MT.getDM (every node, in session order).
MT.getDMLabels = () => env.session.data.nodes.map(d => d._id);

// The most nodes MT.getDM builds a matrix for by default: a Float64Array of
// n * n is 200 MB at 5,000 nodes, and 800 MB at 10,000 (#248).
MT.DM_MAX_NODES = 5000;

// Why the distance matrix of the current nodes can't be built, or null if it can
MT.dmTooLargeMessage = (maxNodes = MT.DM_MAX_NODES) => {
  const n = env.session.data.nodes.length;
  if (n <= maxNodes) return null;
  return 'The distance matrix of ' + intl.count(n) + ' nodes (' + intl.number(n * n / 1e6, { maximumFractionDigits: 0 }) +
    ' million cells) is too large to build; the limit is ' + intl.count(maxNodes) + ' nodes. Filter the data to fewer nodes to use it.';
};

// The distance matrix computed last, kept while the graph, the metric and the
// nodes are as they were, so restyling a view doesn't compute it again. It is
// kept only while a view holds it (see MT.getDM's holder), and let go when the
// last holder closes or the data is replaced (#619): at 5,000 nodes it is 200 MB.
let dmCache = null;
// The views (each one's root element) that hold dmCache, and the generation of
// dmCache, which changes when it is let go, so a computation in flight that
// finishes after that doesn't keep its matrix.
const dmHolders = new Set();
let dmGeneration = 0;
const dropDM = () => { dmCache = null; dmGeneration++; };
// Lets go of the matrix a holder (a view's root) was keeping, and drops it when that
// was the last holder (#619). A holder that holds nothing does nothing.
MT.releaseDM = holder => {
  if (dmHolders.delete(holder) && dmHolders.size === 0) dropDM();
};
// The data being replaced, or changed, makes the matrix stale; let it go now (#619)
MT.events.on('session-data-change', what => {
  if (what.includes('reset') || what.includes('nodes') || what.includes('links')) dropDM();
});

// The full distance matrix for the link sort variable, in the order of
// MT.getDMLabels(): a Float64Array of n * n, row by row, NaN where there's no
// link or no distance, Infinity where it's saturated, 0 on the diagonal. It is shared (don't change it; copy it to hand it to
// a worker). Rejects, saying why, when there are more than maxNodes nodes.
// The matrix is filled in a worker (workers/expand-dm.js), so it can be
// cancelled and reports its progress; options are as MT.runWorker's scope and
// onProgress, and holder, the root of the view that uses the matrix: it is kept
// for as long as a holder is open, and MT.releaseDM(holder) lets it go when the view
// closes (#619). A call with no holder keeps it until a holder releases it, or the
// data changes.
/** @param {number} [maxNodes] @param {{ scope?: any, onProgress?: any, metric?: any, holder?: any }} [options] */
MT.getDM = (maxNodes = MT.DM_MAX_NODES, { scope, onProgress, metric: asked, holder } = {}) => {
  // The holder is recorded now, not when the work starts, so that a view which closes
  // straight after asking releases the computation as well (#619)
  if (holder !== undefined) dmHolders.add(holder);
  return Promise.resolve().then(() => {
    const tooLarge = MT.dmTooLargeMessage(maxNodes);
    if (tooLarge) throw new Error(tooLarge);
    const g = env.session.data.graph, nodes = env.session.data.nodes;
    // (A view can ask for another link field than the network's, #376)
    const n = nodes.length, metric = asked || MT.settings.get('link-sort-variable');
    const c = dmCache;
    if (c && c.graph === g && c.version === g.version && c.metric === metric && c.nodes === nodes && c.n === n) return c.dm;
    const start = Date.now(), version = g.version, generation = dmGeneration;
    const { tri } = MT.getCondensedDM(metric, MT.getDMLabels());
    return MT.runWorker("workers/expand-dm.js", { n, tri }, { transfer: [tri.buffer], name: "The distance matrix", scope, onProgress }).then(/** @param {Reply<'workers/expand-dm.js'>} response */ response => {
      const dm = response.dm;
      // Kept only if it is still wanted: the holder didn't close meanwhile (#619)
      if (generation === dmGeneration && (holder === undefined || dmHolders.has(holder))) {
        dmCache = { graph: g, version, metric, nodes, n, dm };
      }
      MT.time('DM Compute', start);
      return dm;
    });
  });
};

// The tree from the distance matrix, in a worker (its options are as MT.getDM's).
// The worker stands in a distance for pairs with an infinite or missing one, and
// says how many; MT.treeWarning says so in words (#368). It is shown here, as each
// caller (the tree view, directions, WebMCP) would otherwise use the tree without
// saying, and kept with the tree for get_tree (MT.treeWarningFor). It's kept by the
// tree, not on temp, so a tree loaded later (files.js sets temp.tree) has none.
/** @param {{ scope?: any, onProgress?: any, holder?: any }} [options] */
MT.computeTree = ({ scope, onProgress, holder } = {}) => {
  // Without a view to hold the matrix (the load builds the tree, #250), it is let go once
  // the tree is built, rather than kept for the whole session (#619)
  const user = holder === undefined ? {} : holder;
  // Every way out settles the promise, as MT.runHamsters waits on it
  return MT.getDM(undefined, { scope, onProgress, holder: user }).then(dm => {
    // The worker only reads the matrix, so the slice that made a copy to transfer is
    // gone (#619). Posting it without a transfer list leaves the cache usable, at the
    // cost of the browser's own copy for the worker.
    return MT.runWorker("workers/compute-tree.js", {
      labels: MT.getDMLabels(),
      matrix: dm,
      round: MT.settings.get("tree-round")
    }, { name: "The tree computation", scope });
  }).then(async response => {
    // patristic comes with the tree bundle, which the tree view loads too (#324)
    await MT.loadLibrary("tree");
    // The tree comes flat, so no depth of tree overflows the stack on the way (#369)
    env.temp.tree = patristic.parseJSON(MTFlatTree.toObject(response.tree));
    const warning = MT.treeWarning(response.replaced);
    if (warning) {
      treeWarnings.set(env.temp.tree, warning);
      MT.toast.warning(warning, 15);
    }
    MT.time('Tree Transit', response.start);
  }).finally(() => {
    if (holder === undefined) MT.releaseDM(user);
  });
};

// What the tree worker's report of stood-in distances means, as a sentence, or null
// when there were none (#368). Labels are as loaded: escape them to show as markup.
MT.treeWarning = replaced => {
  if (!replaced) return null;
  const { infinite, missing, example, standIn } = replaced;
  const one = infinite + missing === 1;
  const pairs = k => (k === 1 ? "1 pair" : intl.count(k) + " pairs") + (parts.length ? "" : " of sequences");
  const parts = [];
  if (infinite) parts.push(pairs(infinite) + (infinite === 1 ? " has" : " have") + " an infinite distance");
  if (missing) parts.push(pairs(missing) + (missing === 1 ? " has" : " have") + " no distance");
  return parts.join(" and ") + " (for example, " + example[0] + " and " + example[1] + "). " +
    "The tree puts " + (one ? "that pair " : "those pairs ") + (+standIn.toPrecision(3)) +
    " apart, further than any measured pair, so read the branches near them with care.";
};

// The warning MT.computeTree gave with this tree, or null
const treeWarnings = new WeakMap();
MT.treeWarningFor = tree => (tree && treeWarnings.get(tree)) || null;


MT.computeDirectionality = () => {
  return new Promise((/** @type {(value?: any) => void} */ resolve, reject) => {
    // Directions are inferred from the tree (see MT.runHamsters).
    if (!env.temp.tree) return resolve();
    const g = env.session.data.graph;
    const ids = new Uint32Array(g.edgeCount), sources = [], targets = [];
    let x = 0;
    g.forEachEdge((e, s, t) => {
      ids[x++] = e;
      sources.push(g.ids[s]);
      targets.push(g.ids[t]);
    });
    const tree = MTFlatTree.fromBranch(env.temp.tree);
    MT.runWorker("workers/compute-directionality.js", {
      sources: sources,
      targets: targets,
      // Flat arrays: patristic's Branches keep nothing a structured clone copies (#360),
      // and a clone of nested objects recurses, which a deep tree overflowed (#369)
      tree
    }, { name: "The directionality computation", transfer: MTFlatTree.transfer(tree) }).then(/** @param {Reply<'workers/compute-directionality.js'>} response */ response => {
      let flips = new Uint8Array(response.output);
      MT.time('Directionality Transit', response.start);
      let start = Date.now();
      let n = flips.length;
      try {
        for (let i = 0; i < n; i++) {
          if (flips[i]) {
            const e = g.flip(ids[i]);
            if (e >= 0) g.setFlag(e, MTGraph.DIRECTED, true);
          }
        }
      } finally {
        g.version++;
      }
      MT.time('Directionality Integration', start);
      resolve();
    }).catch(reject); // (a worker that throws rejects)
  });
};

// Runs a worker that takes the condensed distance matrix for the link sort
// variable and returns pairs of node positions, and flags those links as
// nearest neighbors.
// The metric is the link sort variable (the field the threshold filters on)
// unless one is given.
MT.computeNNFlags = (script, name, metric) => {
  return new Promise((/** @type {(value?: any) => void} */ resolve, reject) => {
    const g = env.session.data.graph;
    metric = metric || MT.settings.get('link-sort-variable');
    const labels = g.ids.slice();
    const { tri } = MT.getCondensedDM(metric, labels);
    MT.runWorker(script, {
      n: labels.length,
      matrix: tri,
      epsilon: MT.settings.get("filtering-epsilon")
    }, { transfer: [tri.buffer], name }).then(/** @param {Reply<'workers/compute-nn.js'>} response */ response => {
      let pairs = new Uint32Array(response.pairs);
      MT.time(name + ' Transit', response.start);
      const start = Date.now();
      g.clearFlag(MTGraph.NN);
      for (let i = 0; i < pairs.length; i += 2) {
        const e = g.edgeBetween(pairs[i], pairs[i + 1]);
        if (e >= 0) g.setFlag(e, MTGraph.NN, true);
      }
      g.version++;
      MT.time(name + ' Merge', start);
      resolve();
    }).catch(reject);
  });
};

// The two ways of pruning links (the link-prune setting, #236):
// "mst" keeps the minimum spanning tree plus near-ties (workers/compute-mst.js),
// which keeps every cluster connected; "nn" keeps each node's links to its own
// nearest neighbours plus near-ties (workers/compute-nn.js), which can split a
// cluster. Both flag the links they keep with MTGraph.NN.
MT.computeMST = metric => MT.computeNNFlags("workers/compute-mst.js", "MST", metric);

MT.computeNN = metric => MT.computeNNFlags("workers/compute-nn.js", "NN", metric);

// Flags the links the link-prune setting keeps (nothing to do for "none")
MT.computePruning = () => {
  const prune = MT.settings.get("link-prune");
  if (prune === "nn") return MT.computeNN();
  if (prune === "mst") return MT.computeMST();
  return Promise.resolve();
};

// Directions are inferred from the tree, so with that on, the tree is built
// first (unless there is one already, from a Newick file) and the links are
// flipped before finishUp freezes the graph and the views draw it. The tree
// isn't built otherwise: building it on every load overflowed the stack on
// large datasets (#250), and only the tree view needs it then, which
// builds it when opened (and reuses the one built here).
MT.runHamsters = async () => {
  // MT.computeMST();
  if (!MT.settings.get('infer-directionality-false')) {
    try {
      if (!env.temp.tree) await MT.computeTree();
      await MT.computeDirectionality();
    } catch (error) {
      console.error(error);
      MT.toast.warning("Couldn't infer the links' directions; they are shown as loaded.", 10);
    }
  }
  return MT.finishUp();
};

MT.finishUp = async (oldSession) => { 
  clearTimeout(env.temp.messageTimeout);
  // Where the files just read disagree, say so, and offer to show where
  if (!oldSession) {
    const differ = Array.from(MT.nodeConflicts().values()).reduce((n, ids) => n + ids.length, 0);
    if (differ) MT.toast.warning(`${intl.count(differ)} node value${differ === 1 ? '' : 's'} differ between files. Click to review them.`, 15,
      clicked => { if (clicked) MT.launchView("conflicts"); }, { action: "Review" });
    MT.reportDateColumns(env.session.data.nodes, env.session.data.nodeFields);
  }
  // Links are done loading: swap the graph's pair lookup for its compact index.
  // (Link objects get null for missing link fields as they're built.)
  env.session.data.graph.freeze();
  let nodeFields = env.session.data.nodeFields;
  env.session.data.nodes.forEach(d => {
    nodeFields.forEach(field => {
      if (!(field in d)) d[field] = null;
    });
  });
  
  MT.fillFieldMenus();
  MT.enableSearch(true);
  try {
    MT.updateThresholdHistogram();
  } catch (error) {
    console.error(error);
    MT.hideModal("loading-information-modal");
    MT.toast.error("Something went wrong! A new session will start in 5 seconds.");
    setTimeout(() => MT.reload(), 5000); // the 5 seconds the message above names
  }
  MT.setLinkVisibility(true);
  // A fresh load colors links by their file when they come from more than one (#545). It is
  // decided here, once per load, so that reopening the network keeps the setting the user chose.
  // A saved session keeps its own setting as saved, so this is not done for it.
  if (!oldSession && MT.settings.get('link-color-variable') === 'None' && MT.countLinkOrigins(env.session.data.links) > 1) {
    MT.settings.set('link-color-variable', 'origin');
  }
  env.session.meta.loadTime = Date.now() - env.session.meta.startTime;
  MT.debug("Total load time:", env.session.meta.loadTime.toLocaleString(), "ms");
  if (oldSession) {
    MT.loadLayout(env.session.layout);
  } else {
    MT.launchView(MT.settings.get('default-view'));
  }
  MT.tagClusters().then(() => {
    MT.setClusterVisibility(true);
    MT.setLinkVisibility(true);
    MT.setNodeVisibility(true);
    ["cluster", "link", "node"].forEach(thing => MT.events.emit(thing + "-visibility"));
    MT.showStatistics();
    // A launch is logged once its network is built (an opened session logged itself, #453)
    if (!oldSession) MT.logLaunch();
    // A large added file's text has been read, and is let go: a save or a stash reads it
    // again from its File, so the page doesn't keep a copy of it while the session is open (#502)
    releaseTexts(env.session.files);
    MT.events.emit("session-loaded");
    MT.updateAllViewNeeds();
  });
  db.getItem("stash-auto").then(autostash => {
    if (autostash !== "true") return;
    if (env.temp.autostash) clearInterval(env.temp.autostash.interval);
    // The new copy is written first, and the previous one removed only once
    // it has committed, so a failed write (the quota, say) keeps the old copy.
    // The user is told the first time it fails, not every minute.
    /** @type {any} */
    const state = env.temp.autostash = { time: Date.now(), key: null, warned: false, busy: false };
    // (Each minute's copy; tests call it directly)
    state.tick = async () => {
      if (state.busy) return;
      state.busy = true;
      try {
        const newKey = "stash-" + Date.now() + "-autostash";
        // No MT.syncLayout here: reading the layout back from the GPU each
        // minute stalled the page (#414). The network copies it into the
        // session itself when its layout settles and after a drag, so the copy
        // has the layout as it last stood still. (Saving and stashing by hand
        // still read it back.)
        // The sequences are kept apart and written once (#469), so the text built and
        // compared each minute is the rest of the session. The lock keeps a cleanup from
        // removing new sequences before the copy that refers to them is written.
        let wrote = false, stored = null;
        // (The stash store loads on the first copy, not with the page, Refs #421)
        const { stashes } = await import('./stashes.js');
        await stashes.withLock(async () => {
          const result = await stashes.stashText(env.session, MT.sessionJSON);
          stored = result.stored;
          // Nothing has changed since the last copy: it stays, and isn't written again
          if (state.key && result.text === state.text) return;
          await db.setItem(newKey, await stashes.pack(result.text));
          state.text = result.text;
          const oldKey = state.key;
          state.key = newKey;
          state.warned = false;
          wrote = true;
          if (oldKey) await db.removeItem(oldKey).catch(error => console.warn("Couldn't remove the previous autostash:", error));
        });
        state.time = Date.now();
        // The previous copy's sequences, when they were others, may no longer be needed
        if (wrote && stored !== state.stored) {
          state.stored = stored;
          stashes.cleanup().catch(error => console.warn("Couldn't remove sequences no stash uses:", error));
        }
      } catch (error) {
        console.error("Autostash failed:", error);
        if (!state.warned) {
          state.warned = true;
          MT.toast.error("Autostash couldn't save your session, so the last copy was kept. " + db.describeError(error), 15);
        }
      } finally {
        state.busy = false;
      }
    };
    state.interval = setInterval(state.tick, 60000);
  });
  document.querySelectorAll(".hideForHIVTrace").forEach(el => /** @type {HTMLElement} */ (el).style.display = "flex");
  setTimeout(() => {
    let files = env.layout.contentItems.find(item => item.componentType === "files");
    if (files) files.remove();
    MT.progressDone();
    MT.hideModal("loading-information-modal");
  }, 1200);
};

// The global menus of node and link variables, filled from the session's fields.
// A field computed after loading (the Cluster Changes view's, #454) fills them again.
MT.fillFieldMenus = () => {
  const fill = (id, fields, none = false) => {
    const select = document.getElementById(id);
    if (!select) return;
    MT.fillSelect(select, fields, { none });
    /** @type {HTMLSelectElement} */ (select).value = MT.settings.get(id);
  };
  fill("search-field", env.session.data.nodeFields);
  fill("link-sort-variable", env.session.data.linkFields);
  fill("node-color-variable", env.session.data.nodeFields, true);
  fill("node-timeline-variable", env.session.data.nodeFields, true);
  fill("link-color-variable", env.session.data.linkFields, true);
};

// A component of one node is a singleton, not a cluster: the statistics count
// a cluster as having more than one node (visible ones, when filtered by date).
MT.isCluster = nodeCount => nodeCount > 1;

// Clusters are the connected components of the visible links.
MT.tagClusters = () => {
  return new Promise((/** @type {(value?: any) => void} */ resolve) => {
    let start = Date.now();
    const clusters = [];
    const nodes = env.session.data.nodes;
    const g = env.session.data.graph;
    const lsv = MT.settings.get("link-sort-variable");
    const nodeIndex = nodes.map(d => g.node(d._id));
    const component = g.components();

    // Number clusters in node order, as MicrobeTrace always has
    const clusterOf = new Int32Array(component.length).fill(-1);
    const nodeCluster = new Int32Array(g.nodeCount).fill(-1);
    nodeIndex.forEach(x => {
      const c = component[x];
      if (clusterOf[c] < 0) {
        clusterOf[c] = clusters.length;
        clusters.push({
          id: clusters.length,
          nodes: 0,
          links: 0,
          sum_distances: 0,
          links_per_node: 0,
          mean_genetic_distance: undefined,
          visible: true
        });
      }
    });
    for (let x = 0; x < g.nodeCount; x++) {
      nodeCluster[x] = clusterOf[component[x]];
      if (nodeCluster[x] >= 0) clusters[nodeCluster[x]].nodes++;
    }
    MT.session.setClusters(clusters);
    // (The same clusters as before keep the same array, and what was built
    // from it stays good)
    const before = g.nodeCluster;
    if (!before || before.length !== nodeCluster.length || nodeCluster.some((c, x) => c !== before[x])) g.nodeCluster = nodeCluster;

    const degree = new Uint32Array(g.nodeCount);
    for (let x = 0; x < g.visibleCount; x++) {
      const e = g.visible[x], s = g.source(e), t = g.target(e);
      degree[s]++;
      degree[t]++;
      const cluster = clusters[nodeCluster[s]];
      if (!cluster) continue;
      cluster.links++;
      const v = parseFloat(g.getValue(e, lsv));
      if (!isNaN(v)) cluster.sum_distances += v;
    }
    nodes.forEach((d, i) => {
      d.cluster = nodeCluster[nodeIndex[i]];
      d.degree = degree[nodeIndex[i]];
    });
    clusters.forEach(c => {
      c.links_per_node = c.links / c.nodes;
      c.mean_genetic_distance = c.sum_distances / c.links;
    });
    MT.time('Cluster Tagging', start);
    resolve();
  });
};

// The dates of the nodes' field as times (NaN for the undated), read once
// and again only when a value, the nodes or the field change (stepping the
// timeline asks for them at each step). The order of a date like 3/4/2020
// is that of all the field's values (see MTDates.dateOrderOf).
MT.nodeTimes = field => {
  const nodes = env.session.data.nodes, n = nodes.length;
  const cache = env.temp.nodeTimes;
  if (cache && cache.field === field && cache.raw.length === n) {
    let i = 0;
    while (i < n && nodes[i][field] === cache.raw[i]) i++;
    if (i === n) return cache.times;
  }
  const raw = nodes.map(d => d[field]);
  const order = MTDates.dateOrderOf(raw).order;
  const times = new Float64Array(n);
  raw.forEach((value, i) => {
    const date = MTDates.parseDate(value, order);
    times[i] = date ? +date : NaN;
  });
  env.temp.nodeTimes = { field, raw, times };
  return times;
};

// The node filters (Settings > Node Filtering > Filter Nodes, #456) over the
// nodes: null when there are none. Kept in temp for the chips' counts, the
// Table and the visible links, with the IDs of the nodes they hide.
MT.applyNodeFilters = () => {
  const nodes = env.session.data.nodes;
  const result = evaluateFilters(nodes, MT.settings.get("node-filters"));
  if (result) {
    result.hidden = new Set();
    nodes.forEach((d, i) => {
      if (result.pass[i]) return;
      result.hidden.add('' + d._id);
      if (d.id != null) result.hidden.add('' + d.id);
    });
  }
  env.temp.nodeFilter = result;
  return result;
};

// Whether the node filters keep a node (by its ID, which outlasts its place in the list)
MT.keptByNodeFilters = node => {
  const f = env.temp.nodeFilter;
  return !f || !f.hidden.has('' + node._id);
};

// Clusters are worked out before the node filters, as before the timeline: a
// filter hides nodes, it doesn't split clusters, and the minimum cluster size
// counts every node of a cluster (#456)
MT.setNodeVisibility = silent => { 
  let start = Date.now();
  let dateField = MT.settings.get("timeline-date-field");
  let nodes = env.session.data.nodes,
    clusters = env.session.data.clusters;
  let n = nodes.length;
  let timeEnd = dateField !== "None" && MT.parseDate(env.session.state.timeEnd);
  const times = timeEnd ? MT.nodeTimes(dateField) : null;
  const until = timeEnd ? +timeEnd : 0;
  const filter = MT.applyNodeFilters();
  for (let i = 0; i < n; i++) {
    let node = nodes[i];
    node.visible = true;
    let cluster = clusters[node.cluster];
    if (cluster) {
      node.visible = node.visible && cluster.visible; 
    }
    // Nodes after the timeline's date are hidden; undated ones stay
    if (timeEnd) node.visible = node.visible && !(times[i] > until);
    if (filter && !filter.pass[i]) node.visible = false;
  }
  if (!silent) MT.events.emit("node-visibility");
  MT.time('Node Visibility Setting', start);
};

MT.setLinkVisibility = silent => { 
  let start = Date.now();
  let metric = MT.settings.get("link-sort-variable"),
    threshold = parseFloat(MT.settings.get("link-threshold")),
    showNN = MT.settings.get("link-prune") !== "none";
  const g = env.session.data.graph;
  const clusters = env.session.data.clusters;
  const nodeCluster = g.nodeCluster;
  const keep = nodeCluster && clusters.length ? s => {
    const cluster = clusters[nodeCluster[s]];
    return !cluster || cluster.visible;
  } : () => true;
  g.computeVisible(metric, threshold, showNN, keep);
  if (!silent) MT.events.emit("link-visibility");
  MT.time('Link Visibility Setting', start);
};

MT.setClusterVisibility = silent => { 
  let start = Date.now();
  let min = MT.settings.get("cluster-minimum-size");
  let clusters = env.session.data.clusters;
  let n = clusters.length;
  for (let i = 0; i < n; i++) {
    let cluster = clusters[i];
    cluster.visible = cluster.nodes >= min;
  }
  if (!silent) MT.events.emit("cluster-visibility");
  MT.time('Cluster Visibility Setting', start);
};

// Copies the network's layout from the GPU into session.network.nodes, for
// what reads it there (saving, the timeline). The network does this itself
// only when its layout settles: reading it back waits for the GPU.
MT.syncLayout = () => {
  if (env.temp.network && env.temp.network.syncPositions) env.temp.network.syncPositions();
};

MT.getNetworkNodes = () => {
  MT.syncLayout();
  // Their own fields, not the values those hold: the places and pins are
  // kept in the copies, and nothing changes what's inside a node
  return env.session.network.nodes.map(node => Object.assign({}, node));
};

MT.updatePinNodes = copy => {
  MT.syncLayout();
  let nodes = env.session.network.nodes;
  let n = nodes.length;
  for (let i = 0; i < n; i++) {
    let node = nodes[i]; 
    if (copy && node.fixed) node.preFixed = true;
    if (!copy && env.session.network.timelineNodes[i].preFixed) {
      node.fixed = true;
      node.fx = node.x;
      node.fy = node.y;
    }
  }
};

// The visible nodes, or copies of them to place (their own fields, not the
// values those hold: a copy through JSON took a second for a few thousand
// nodes, most of it their sequences)
MT.getVisibleNodes = copy => {
  let nodes = env.session.data.nodes;
  let n = nodes.length;
  let out = [];
  if (copy) {
    for (let i = 0; i < n; i++) {
      let node = nodes[i];
      if (node.visible) {
        out.push(Object.assign({}, node));
      }
    }
  } else {
    for (let i = 0; i < n; i++) {
      let node = nodes[i];
      if (node.visible) {
        out.push(node);
      }
    }
  }
  return out;
};

// Link objects for the visible links, built again only when what they hold
// changes: the visible links (a link in both lists keeps its object), their
// data or their clusters. They're shared by every caller, which must not
// change them (nor their origin lists); with copy they're copies of their
// own fields, to place or to change.
MT.getVisibleLinks = copy => {
  const g = env.session.data.graph;
  const fields = env.session.data.linkFields.length;
  let cache = env.temp.visibleLinks;
  // (The data of the links is the same: what's changed is which are visible, or their clusters)
  const kept = cache && cache.graph === g && cache.version === g.version && cache.fields === fields;
  if (!kept || cache.visibleVersion !== g.visibleVersion || cache.nodeCluster !== g.nodeCluster) {
    const old = kept ? new Map(Array.from(cache.edges, (e, x) => [e, cache.links[x]])) : null;
    const links = new Array(g.visibleCount);
    for (let x = 0; x < g.visibleCount; x++) {
      const e = g.visible[x];
      const link = old && old.get(e);
      links[x] = link && link.cluster === (g.nodeCluster ? g.nodeCluster[g.source(e)] : 1) ? link : MT.linkObject(e, true, undefined, true);
    }
    cache = env.temp.visibleLinks = { graph: g, version: g.version, nodeCluster: g.nodeCluster, fields, visibleVersion: g.visibleVersion, edges: g.visible.slice(0, g.visibleCount), links };
  }
  // A link to a node the filters hide is hidden with it (#456)
  const hidden = env.temp.nodeFilter ? env.temp.nodeFilter.hidden : null;
  const links = hidden && hidden.size ? cache.links.filter(link => !hidden.has('' + link.source) && !hidden.has('' + link.target)) : cache.links.slice();
  if (copy) return links.map(link => Object.assign({}, link, { origin: link.origin.slice() }));
  return links;
};

// The visible clusters, lone nodes among them. (The Aggregation and Graph
// views name this by their dataset, so a search for its name may not find it.)
MT.getVisibleClusters = () => env.session.data.clusters.filter(cluster => cluster.visible);

// What the statistics panel counts, of what is visible: nodes, the selected ones, links,
// singletons and clusters. The analysis report counts the same way (#453).
MT.networkCounts = () => {
  let vnodes = MT.getVisibleNodes();
  const g = env.session.data.graph;
  // A node is a singleton when it has no link to another visible node. d.degree counts
  // every visible link, including one to a node the timeline or a filter hides, so it is
  // not used here (#422). (Looked up by ID, as the links name nodes by their ID.)
  const visibleIds = new Set();
  vnodes.forEach(d => { visibleIds.add('' + d._id); if (d.id != null) visibleIds.add('' + d.id); });
  const linked = new Set();
  let linkCount = 0;
  // (From the graph, with no link object made for each)
  for (let x = 0; x < g.visibleCount; x++) {
    const e = g.visible[x];
    const s = '' + g.ids[g.source(e)], t = '' + g.ids[g.target(e)];
    if (visibleIds.has(s) && visibleIds.has(t)) { linkCount++; linked.add(s); linked.add(t); }
  }
  let clusterCount = 0;
  if (MT.settings.get("timeline-date-field") === 'None') {
    linkCount = g.visibleCount;
    clusterCount = env.session.data.clusters.filter(cluster => cluster.visible && MT.isCluster(cluster.nodes)).length;
  } else {
    const sizes = new Map();
    vnodes.forEach(d => sizes.set(d.cluster, (sizes.get(d.cluster) || 0) + 1));
    clusterCount = env.session.data.clusters.filter(cluster => cluster.visible && MT.isCluster(sizes.get(cluster.id))).length;
  }
  let singletons = vnodes.filter(d => !linked.has('' + d._id) && !(d.id != null && linked.has('' + d.id))).length;
  return {
    nodes: vnodes.length, selected: vnodes.filter(d => d.selected).length, links: linkCount, singletons, clusters: clusterCount,
    totalNodes: env.session.data.nodes.length, totalLinks: g.edgeCount
  };
};

MT.updateStatistics = () => {
  if (!MT.settings.get("network-statistics-show")) return;
  const counts = MT.networkCounts();
  const show = (id, n) => { document.getElementById(id).textContent = intl.count(n); };
  show("numberOfSelectedNodes", counts.selected);
  show("numberOfTotalNodes", counts.totalNodes);
  show("numberOfNodes", counts.nodes);
  show("numberOfTotalLinks", counts.totalLinks);
  show("numberOfVisibleLinks", counts.links);
  show("numberOfSingletonNodes", counts.singletons);
  show("numberOfDisjointComponents", counts.clusters); // #187
};
}
