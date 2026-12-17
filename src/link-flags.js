// @ts-check
// The flags on links: their directions, inferred from the tree, and the nearest-neighbour and
// minimum-spanning-tree pruning, moved out of links-clusters.js (#614).
// installLinkFlags(MT, env) is called by installLinksClusters; the body is not indented, so that
// the diff of the move stays small.
/** @template {string} S @typedef {import('../workers/messages.js').WorkerReply<S>} Reply */
import { MTGraph } from './graph.js';
import * as MTFlatTree from '../workers/flat-tree.js';

export function installLinkFlags(MT, env) {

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
}
