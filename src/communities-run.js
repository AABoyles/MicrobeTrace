// @ts-check
// Finding communities inside clusters (#586), for the panel in Settings > Link Filtering and the
// find_communities WebMCP tool: gathers the visible network, runs the Leiden method in a worker
// (workers/communities.js), names the communities within their clusters (3a, 3b, ...) and writes
// them to the node field `community` through MT.session, so they can color nodes, draw polygons,
// filter and fill the Table like any other field. Loaded the first time it is used, so it isn't in
// the app shell (#356).
import { networkFromGraph, networkOfNodes } from './network-algorithms.js';
import { closenessWeight, weightScale, communityLabels } from './communities.js';

export const COMMUNITY_FIELD = 'community';

// The same seed every run, so the same network gives the same communities
const SEED = 1;

/**
 * What the worker is sent: the links of the visible network between visible nodes, over the
 * nodes' positions in session.data.nodes, with their weights. weights is "closeness" (by the
 * distance the links are filtered on, see closenessWeight) or "none" (each link 1).
 * @param {any} MT
 * @param {any} session
 * @param {{ resolution: number, weights: string }} options
 */
export function communityInput(MT, session, options) {
  const nodes = session.data.nodes, g = session.data.graph;
  const net = networkOfNodes(nodes, networkFromGraph(g, 'visible'), d => d.visible === false ? -1 : g.index.get(String(d._id)));
  /** @type {number[]} */ const src = [];
  /** @type {number[]} */ const tgt = [];
  /** @type {number[]} */ const edges = [];
  net.nbr.forEach((list, i) => list.forEach((j, k) => {
    // Each link once (from its lower end); a link of a node to itself is no tie to another
    if (j <= i) return;
    src.push(i); tgt.push(j); edges.push(net.eds[i][k]);
  }));
  const field = MT.settings.get('link-sort-variable');
  let weight = null, scale = null;
  if (options.weights !== 'none') {
    const distances = edges.map(e => {
      const v = g.getValue(e, field);
      return v == null || v === '' ? NaN : Number(v);
    });
    scale = weightScale(parseFloat(MT.settings.get('link-threshold')), distances);
    weight = Float64Array.from(distances, d => closenessWeight(d, /** @type {number} */ (scale)));
  }
  return {
    message: {
      n: nodes.length,
      src: Int32Array.from(src),
      tgt: Int32Array.from(tgt),
      weight,
      resolution: options.resolution,
      seed: SEED
    },
    field,
    scale
  };
}

/**
 * Finds the communities and writes them to the nodes. Resolves to what the panel and the tool
 * report.
 * @param {any} MT
 * @param {any} session
 * @param {{ resolution?: number, weights?: string }} [options] each defaults to its setting
 */
export async function findCommunities(MT, session, options = {}) {
  const resolution = Number(options.resolution != null ? options.resolution : MT.settings.get('community-resolution'));
  const weights = options.weights || MT.settings.get('community-weights') || 'closeness';
  if (!(resolution >= 0) || resolution === Infinity) throw new Error('The resolution must be a number, 0 or more.');
  const { message, field, scale } = communityInput(MT, session, { resolution, weights });
  const transfer = [message.src.buffer, message.tgt.buffer];
  if (message.weight) transfer.push(message.weight.buffer);
  const links = message.src.length;
  const reply = await MT.runWorker('workers/communities.js', message, { transfer, name: 'Finding communities' });
  const nodes = session.data.nodes;
  const community = new Int32Array(reply.community);
  // Hidden nodes take no part, and get no community
  nodes.forEach((d, i) => { if (d.visible === false) community[i] = -1; });
  const labels = communityLabels(community, nodes.map(d => d.cluster), nodes.map(d => d[COMMUNITY_FIELD]));
  const byNode = new Map(nodes.map((d, i) => [d, labels[i]]));
  MT.session.setNodeValues(COMMUNITY_FIELD, node => byNode.has(node) ? byNode.get(node) : null);
  if (MT.fillFieldMenus) MT.fillFieldMenus();
  const named = new Set(labels.filter(l => l != null));
  const clusters = new Set();
  nodes.forEach((d, i) => { if (labels[i] != null) clusters.add(d.cluster); });
  return {
    field: COMMUNITY_FIELD,
    communities: named.size,
    clusters: clusters.size,
    nodes: labels.filter(l => l != null).length,
    links,
    modularity: reply.modularity,
    quality: reply.quality,
    resolution,
    weights,
    distanceField: weights === 'none' ? null : field,
    scale
  };
}
