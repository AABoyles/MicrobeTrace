// @ts-check
// Cluster tagging and what is visible, moved out of links-clusters.js (#614).
// installClusterVisibility(MT, env) is called by installLinksClusters; the body is not indented,
// so that the diff of the move stays small.
import { MTDates } from './dates.js';
import { evaluateFilters } from './node-filters.js';
import { networkFromGraph, networkOfNodes } from './network-algorithms.js';

export function installClusterVisibility(MT, env) {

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
// Table and the visible links, with the IDs of the nodes they hide (none when
// they select instead, #588). Rules on the structure read the visible links,
// built only when there is such a rule.
MT.applyNodeFilters = () => {
  const nodes = env.session.data.nodes;
  const g = env.session.data.graph;
  const network = () => g ? networkOfNodes(nodes, networkFromGraph(g), d => g.index.get('' + d._id)) : undefined;
  const result = evaluateFilters(nodes, MT.settings.get("node-filters"), { network });
  if (result) {
    result.hidden = new Set();
    nodes.forEach((d, i) => {
      if (result.pass[i] || result.action === "select") return;
      result.hidden.add('' + d._id);
      if (d.id != null) result.hidden.add('' + d.id);
    });
  }
  env.temp.nodeFilter = result;
  return result;
};

// With action "select" (#588), selects the nodes that pass the node filters
// (and only them), as of the last MT.applyNodeFilters. Nothing when they hide
// instead, or there are none.
MT.selectByNodeFilters = () => {
  const f = env.temp.nodeFilter;
  if (!f || f.action !== "select") return;
  const nodes = env.session.data.nodes;
  let changed = false;
  nodes.forEach((d, i) => {
    const on = !!f.pass[i];
    if (!!d.selected !== on) { d.selected = on; changed = true; }
  });
  if (changed) MT.events.emit("node-selection-change");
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
    if (filter && filter.action !== "select" && !filter.pass[i]) node.visible = false;
  }
  if (!silent) MT.events.emit("node-visibility-change");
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
  if (!silent) MT.events.emit("link-visibility-change");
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
  if (!silent) MT.events.emit("cluster-visibility-change");
  MT.time('Cluster Visibility Setting', start);
};
}
