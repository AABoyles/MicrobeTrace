// @ts-check
// The distance matrix and the tree built from it, moved out of links-clusters.js (#614): the
// condensed matrix, MT.getDM and its cache, MT.computeTree and its warning.
// installDistanceMatrix(MT, env) is called by installLinksClusters; the body is not indented, so
// that the diff of the move stays small.
/** @template {string} S @typedef {import('../workers/messages.js').WorkerReply<S>} Reply */
import * as intl from './format.js';
import { MTGraph } from './graph.js';
import * as MTFlatTree from '../workers/flat-tree.js';

export function installDistanceMatrix(MT, env) {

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

}
