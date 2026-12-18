// @ts-check
// The node and link model, split from common.js (#667): finding a node by ID (nodeById), the
// click that selects nodes (clickSelect), where a node's values came from (provenance,
// nodeConflicts), and the links as objects read from the graph in session.data.graph (getLink,
// linkObject, isLinkVisible, getVisibleNeighbors, getSavedLinks, getAllLinks).
//
// An ES module (#323) that adds to MT: installLinkModel(MT, env), which createMT in common.js
// calls (#341). It uses no MT names from the other files but its own. It reads the session and
// temp from env, which is self on the page and a fake in tests. The body of the installer is not
// indented, as createMT's isn't.

export function installLinkModel(MT, env) {

// The node with an ID, or undefined. IDs from files, links, views and agents may be numbers or
// text, so they're matched as text (#437). MT.session keeps session.data.nodeIndex in step with
// the nodes it adds; code (mostly tests) that sets session.data.nodes itself leaves the index
// behind, and then the nodes are searched instead.
MT.nodeById = id => {
  if (id == null) return undefined;
  const d = env.session.data, key = String(id), index = d.nodeIndex;
  if (index && index.size === d.nodes.length) return index.get(key);
  return d.nodes.find(n => String(n._id) === key);
};

// What a click on a node does to the selection, in every view that has one: the node alone is
// selected, or with add (Ctrl or Cmd held) it is added or removed. A click on the one node already
// selected deselects it. The caller emits node-selection-change, naming itself (#437).
MT.clickSelect = (node, add) => {
  const was = node.selected;
  if (!add) env.session.data.nodes.forEach(d => { d.selected = false; });
  node.selected = !was;
};

// Each file's value for a node's field, top file first, marking the one used
MT.provenance = (id, field) => env.session.data.sources.provenance('' + id, field);

// Where files disagree: each field, with the IDs of the nodes they disagree on
MT.nodeConflicts = () => env.session.data.sources.conflicts();

// The link between two node IDs, or undefined.
MT.getLink = (source, target) => {
  const g = env.session.data.graph;
  const a = g.index.get('' + source), b = g.index.get('' + target);
  if (a === undefined || b === undefined) return;
  const e = g.edgeBetween(a, b);
  if (e >= 0) return MT.linkObject(e);
};

// A plain link object for edge e of the graph.
// (With shareOrigin, its origin list is the graph's own, which must be left alone.)
MT.linkObject = (e, visible, data, shareOrigin) => {
  data = data || env.session.data;
  const g = data.graph;
  const link = g.link(e, shareOrigin);
  data.linkFields.forEach(field => {
    if (!(field in link)) link[field] = null;
  });
  link.visible = visible === undefined ? MT.isLinkVisible(e) : visible;
  link.cluster = g.nodeCluster ? g.nodeCluster[g.source(e)] : 1;
  return link;
};

MT.isLinkVisible = e => {
  const g = env.session.data.graph;
  if (!env.temp.visibleSet || env.temp.visibleSet.graph !== g || env.temp.visibleSet.version !== g.visibleVersion) {
    env.temp.visibleSet = { graph: g, version: g.visibleVersion, set: new Set(g.visible.subarray(0, g.visibleCount)) };
  }
  return env.temp.visibleSet.set.has(e);
};

// The visible links of node id, as { neighbor: ID, link: link object }.
MT.getVisibleNeighbors = id => {
  const g = env.session.data.graph, x = g.index.get('' + id);
  if (x === undefined) return [];
  const out = [];
  for (let v = 0; v < g.visibleCount; v++) {
    const e = g.visible[v], s = g.source(e), t = g.target(e);
    if (s === x || t === x) out.push({ neighbor: g.ids[s === x ? t : s], link: MT.linkObject(e, true) });
  }
  return out;
};

// The links a saved session lists (#414): every link but the computed
// distances that no file gave, which it keeps as data.distances.
MT.getSavedLinks = data => {
  data = data || env.session.data;
  const g = data.graph;
  const visible = new Set(g.visible.subarray(0, g.visibleCount));
  const out = [];
  for (let e = 0; e < g.m; e++) out.push(MT.linkObject(e, visible.has(e), data));
  return out;
};

// Every link as an object (what session files stored before #414).
MT.getAllLinks = data => {
  data = data || env.session.data;
  const g = data.graph;
  const visible = new Set(g.visible.subarray(0, g.visibleCount));
  const out = [];
  g.forEachEdge(e => out.push(MT.linkObject(e, visible.has(e), data)));
  return out;
};
}
