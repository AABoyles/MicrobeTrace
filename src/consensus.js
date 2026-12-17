// @ts-check
// The consensus sequence and the references built from the sequences, and each sequence's
// difference from the consensus, moved out of links-clusters.js (#614).
// installConsensus(MT, env) is called by installLinksClusters; the body is not indented, so that
// the diff of the move stays small.
/** @template {string} S @typedef {import('../workers/messages.js').WorkerReply<S>} Reply */

export function installConsensus(MT, env) {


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
}
