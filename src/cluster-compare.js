// @ts-check
// Comparing this session's clusters with an earlier run's (#454). Surveillance
// teams run the same analysis every week or month, and the first question is
// what changed: which clusters are new, grew, shrank, merged, split or are gone.
//
// The earlier session is read into a graph of its own (an MTGraph, as the live
// session's is), never into the live session, and its clusters are found the
// way MT.tagClusters finds the live ones: the connected components of the links
// within the threshold (MTGraph.componentsAt). Clusters are matched by their
// members' IDs, so a node renamed between the runs counts as one removed and
// one added.
//
// A leaf module: it exports its API and sets no globals. The view
// (components/cluster_changes.js) and the WebMCP tool use it.
import { MTGraph } from './graph.js';
import { MTSessionFormat } from './session-format.js';
import { cleanID } from './formats/shared.js';

// The node field the comparison writes, so the network can be colored by it
export const CHANGE_FIELD = 'cluster_change';

// What happened to a cluster, in the order the table lists them
export const STATUSES = ['New', 'Merged', 'Split', 'Grown', 'Shrunk', 'Changed', 'Unchanged', 'Dissolved'];
// A node in no cluster now (alone, or linked to nothing within the threshold)
export const NOT_IN_A_CLUSTER = 'Not in a cluster';

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);

// The link settings a saved session was filtering with: its field, threshold
// and pruning, upgraded as MT.applySession and MT.applyStyle upgrade them.
// `defaults` are MT.defaultWidgets. A saved session is hostile input: only its
// own keys are read, and values of the wrong kind fall back to the defaults.
export function savedLinkSettings(saved, defaults = {}) {
  const widgets = isObject(saved.style) && isObject(saved.style.widgets) ? saved.style.widgets : {};
  const own = key => Object.hasOwn(widgets, key) ? widgets[key] : undefined;
  const linkFields = Array.isArray(saved.data.linkFields) ? saved.data.linkFields.map(String) : [];
  let field = own('link-sort-variable');
  field = typeof field === 'string' && field ? field : String(defaults['link-sort-variable'] || 'tn93');
  // Sessions from before distances were kept under their metric's name (#249)
  if (!linkFields.includes(field) && linkFields.includes('distance')) field = 'distance';
  let threshold = parseFloat(own('link-threshold'));
  if (!Number.isFinite(threshold)) threshold = parseFloat(defaults['link-threshold']);
  let prune = own('link-prune');
  // Sessions from before there were two ways to prune (#236)
  if (prune === undefined && own('link-show-nn') !== undefined) prune = (own('link-show-nn') === true || own('link-show-nn') === 'true') ? 'mst' : 'none';
  if (prune !== 'nn' && prune !== 'mst') prune = 'none';
  return { field, threshold, prune };
}

// A saved session (parsed JSON) as a graph of its own, with its node IDs in
// its order and its link settings. Throws an Error with a message for the user
// when it is not a session that can be compared. The live session is not touched.
export function readEarlierSession(saved, defaults = {}) {
  const check = MTSessionFormat.validate(saved);
  if (!check.ok) throw new Error(check.error);
  const graph = new MTGraph();
  const ids = [], seen = new Set();
  for (const node of saved.data.nodes) {
    if (!isObject(node)) continue;
    const id = cleanID('_id' in node ? node._id : node.id);
    if (id === '' || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
    graph.node(id);
  }
  if (!ids.length) throw new Error('That session has no nodes to compare with.');
  // The computed distances (#414) before the links, as MT.session.restoreData does
  if (saved.data.distances) graph.restoreDistances(saved.data.distances);
  for (const link of saved.data.links) {
    if (!isObject(link)) continue;
    const source = cleanID(link.source), target = cleanID(link.target);
    if (source === '' || target === '') continue;
    graph.addLink(Object.assign({}, link, { source, target }));
  }
  return { graph, ids, settings: savedLinkSettings(saved, defaults) };
}

// Whether a graph has values in a link field at all
export const hasField = (graph, field) => graph.columns.has(field) || !!graph.denseValues(field);

// The clusters of the nodes ids (in that order) in graph, at the threshold on
// field: [{ id, members }], numbered in node order counting lone nodes, as
// MT.tagClusters numbers them, and kept only when they have two members or more
// (MT.isCluster). "nn" pruning can split a cluster, so it counts; the minimum
// spanning tree keeps every cluster whole, so it needn't.
export function clustersOf(graph, ids, field, threshold, prune = 'none') {
  const component = graph.componentsAt(field, threshold, prune === 'nn');
  const number = new Map(), members = [];
  ids.forEach(id => {
    const x = graph.index.get(id);
    // (A node the graph doesn't know has no links: it is alone)
    const key = x === undefined ? 'alone:' + id : component[x];
    if (!number.has(key)) {
      number.set(key, members.length);
      members.push([]);
    }
    members[number.get(key)].push(id);
  });
  return members.map((list, id) => ({ id, members: list })).filter(c => c.members.length > 1);
}

// What changed between the clusters before and after, each
// { ids: every node ID, clusters: [{ id, members }] }. Returns
//   rows: one per cluster now, and one per earlier cluster that is gone:
//     { status, cluster (now's id, or null), earlier (earlier ids), size, earlierSize,
//       joined (members not in its earlier clusters), left (its earlier clusters'
//       members now in no cluster, or gone from the data) }
//   counts: rows by status; nodeStatus: Map of node ID -> its cluster's status
//   (NOT_IN_A_CLUSTER for the others); added and removed: node IDs only now, or only before.
export function compareClusters(before, after) {
  const clusterOf = list => {
    const of = new Map();
    list.forEach((c, i) => c.members.forEach(m => of.set(m, i)));
    return of;
  };
  const beforeOf = clusterOf(before.clusters), afterOf = clusterOf(after.clusters);
  // The clusters now that each earlier cluster's members are in
  const targets = before.clusters.map(() => new Set());
  before.clusters.forEach((c, i) => c.members.forEach(m => {
    const j = afterOf.get(m);
    if (j !== undefined) targets[i].add(j);
  }));
  const rows = [];
  after.clusters.forEach(c => {
    const sources = new Set(), joined = [];
    c.members.forEach(m => {
      const i = beforeOf.get(m);
      if (i === undefined) joined.push(m);
      else sources.add(i);
    });
    const earlier = Array.from(sources).sort((a, b) => a - b);
    const sourceMembers = earlier.flatMap(i => before.clusters[i].members);
    const inThis = new Set(c.members);
    const left = sourceMembers.filter(m => !afterOf.has(m));
    let status;
    if (!earlier.length) status = 'New';
    else if (earlier.length > 1) status = 'Merged';
    else if (targets[earlier[0]].size > 1) status = 'Split';
    else {
      const lost = sourceMembers.some(m => !inThis.has(m));
      status = joined.length ? (lost ? 'Changed' : 'Grown') : (lost ? 'Shrunk' : 'Unchanged');
    }
    rows.push({
      status, cluster: c.id, earlier: earlier.map(i => before.clusters[i].id),
      size: c.members.length, earlierSize: sourceMembers.length, joined, left
    });
  });
  before.clusters.forEach((c, i) => {
    if (targets[i].size) return;
    rows.push({ status: 'Dissolved', cluster: null, earlier: [c.id], size: 0, earlierSize: c.members.length, joined: [], left: c.members.slice() });
  });
  const order = s => STATUSES.indexOf(s);
  rows.sort((a, b) => order(a.status) - order(b.status) || (a.cluster ?? Infinity) - (b.cluster ?? Infinity) || a.earlier[0] - b.earlier[0]);
  const counts = Object.fromEntries(STATUSES.map(s => [s, 0]));
  rows.forEach(row => { counts[row.status]++; });
  const statusOf = new Map(rows.filter(r => r.cluster !== null).map(r => [r.cluster, r.status]));
  const nodeStatus = new Map();
  after.ids.forEach(id => {
    const j = afterOf.get(id);
    nodeStatus.set(id, j === undefined ? NOT_IN_A_CLUSTER : statusOf.get(after.clusters[j].id));
  });
  const beforeIds = new Set(before.ids), afterIds = new Set(after.ids);
  return {
    rows, counts, nodeStatus,
    added: after.ids.filter(id => !beforeIds.has(id)),
    removed: before.ids.filter(id => !afterIds.has(id))
  };
}

// Compares an earlier session (from readEarlierSession) with the current one,
// { graph, ids, settings }, at the earlier session's own saved threshold
// (use: 'saved', the default) or at the current one (use: 'current'). Returns
// the comparison and the settings each side was clustered at. Throws an Error
// for the user when the earlier session has no values in the field to use.
export function compareRuns(earlier, current, use = 'saved') {
  const mine = current.settings;
  const theirs = use === 'current' ?
    // The current threshold on the current field. Pruning by nearest neighbours
    // needs the earlier run's own flags, which were for its own field.
    { field: mine.field, threshold: mine.threshold, prune: earlier.settings.field === mine.field ? earlier.settings.prune : 'none' } :
    earlier.settings;
  if (!hasField(earlier.graph, theirs.field)) {
    throw new Error('The earlier session has no "' + theirs.field + '" values for its links, so its clusters can\'t be found at that threshold.' +
      (use === 'current' ? ' Compare at its own saved threshold instead.' : ''));
  }
  const before = { ids: earlier.ids, clusters: clustersOf(earlier.graph, earlier.ids, theirs.field, theirs.threshold, theirs.prune) };
  const after = { ids: current.ids, clusters: clustersOf(current.graph, current.ids, mine.field, mine.threshold, mine.prune) };
  return { ...compareClusters(before, after), before: theirs, after: mine, use };
}

// The comparison's rows as a table for export: a header row, then a row each
export function exportRows(result) {
  const list = ids => ids.join('; ');
  return [['Change', 'Cluster', 'Earlier clusters', 'Members', 'Members before', 'Joined', 'Left']]
    .concat(result.rows.map(r => [r.status, r.cluster === null ? '' : r.cluster, r.earlier.join('; '), r.size, r.earlierSize, list(r.joined), list(r.left)]));
}

// The earlier session being compared with, kept for this page while it lasts:
// { earlier (from readEarlierSession), name, savedAt (a time, or null) }, or
// null. The view shows it, and the WebMCP tool sets it, so the two agree.
let chosen = null;
const listeners = new Set();
export const getEarlier = () => chosen;
export function setEarlier(value) {
  chosen = value;
  listeners.forEach(fn => fn(value));
}
// Calls fn(value) whenever another earlier session is chosen; returns a function that stops
export function onEarlier(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// The current session's side of a comparison, as compareRuns takes it
export const currentRun = (session, settings) => ({
  graph: session.data.graph,
  ids: session.data.nodes.map(d => String(d._id)),
  settings: {
    field: settings.get('link-sort-variable'),
    threshold: parseFloat(settings.get('link-threshold')),
    prune: settings.get('link-prune')
  }
});

// Runs the comparison with the earlier session chosen, and writes each node's
// change to the CHANGE_FIELD node field through MT.session (so the network can
// be colored by it). Returns the result, or null with none chosen.
export function compareWithEarlier(MT, session, use) {
  if (!chosen) return null;
  const result = compareRuns(chosen.earlier, currentRun(session, MT.settings), use);
  MT.session.setNodeValues(CHANGE_FIELD, node => result.nodeStatus.get(String(node._id)) || NOT_IN_A_CLUSTER);
  if (MT.fillFieldMenus) MT.fillFieldMenus();
  return result;
}
