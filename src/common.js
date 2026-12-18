// @ts-check
// Session model, settings and events, and the work pipeline.
//
// The session's shape and how it is reset, the node and link model, the
// settings store and events, and the workers' progress and cancellation
// (MT.runWorker, MT.viewComputing).
//
// An ES module (#323). createMT(env) makes an MT, runs the other core modules'
// installers on it and returns it; importing a module does nothing (#341). src/mt.js
// calls it once for the page and sets self.MT, which the page's modules read; tests call it
// for each fake env. It uses these MT names from the other files at run time:
//   colors.js: COLOR_BLIND_SAFE
//   links-clusters.js: getVisibleLinks
//   ui.js: enableSearch
//   views.js: createLayout, launchView
// env supplies session and temp (self on the page, a plain object in tests); document, Worker
// and the libraries are read as globals. The body of createMT is not indented, so that the
// diff of the change that wrapped it stays small.
import { db } from './db.js';
import { encodeFiles } from './file-bytes.js';
import { withTexts } from './file-source.js';
import { MTDates } from './dates.js';
import { MTEvents } from './events.js';
import { MTGraph } from './graph.js';
import { MTHistory } from './history.js';
import { MTNodeSources } from './nodes.js';
import { MTSessionFormat } from './session-format.js';
import { MTSettings } from './settings.js';
import { cleanID } from './formats/shared.js';
import { makeSession } from './session.js';
import { html, scriptURL } from './trusted.js';

import { installLoading } from './loading.js';
import { installLinksClusters } from './links-clusters.js';
import { installColors } from './colors.js';
import { installExport } from './export.js';
import { installViews } from './views.js';
import { installUI } from './ui.js';
import { installAnalysisLog } from './analysis-log.js';

export function createMT(env = self) {
const MT = {};

MT.dataSkeleton = () => MT.attachGraph({
  nodes: [],
  clusters: [],
  nodeFields: [
    "index",
    "_id",
    "selected",
    "cluster",
    "visible",
    "degree",
    "origin"
  ],
  nodeExclusions: [],
  linkFields: [
    "index",
    "source",
    "target",
    "visible",
    "cluster",
    "origin",
    "nn",
    "directed"
  ],
  clusterFields: [
    "id",
    "nodes",
    "links",
    "sum_distances",
    "links_per_node",
    "mean_genetic_distance",
    "visible"
  ],
  reference: '',
});

MT.defaultWidgets = {
  // Which floating tables and panels are shown
  "link-color-table-show": true,
  "link-dash-table-show": true,
  "network-statistics-show": true,
  // The figures the network summary shows, of those its menu lists (#529)
  "network-statistics-items": ["total-nodes", "visible-nodes", "singletons", "selected", "total-links", "visible-links", "clusters"],
  "node-color-table-show": true,
  "node-symbol-table-show": true,
  "polygon-color-table-show": true,
  "network-gridlines-show": false,
  "node-label-orientation": "Right",
  "align-sw": false,
  "align-none": true,
  "ambiguity-resolution-strategy": "AVERAGE",
  "ambiguity-threshold": 0.015,
  "background-color": "auto", // the theme's page color (#427); a hex color is the user's own
  "background-color-contrast": "#000000",
  // The cluster growth view (#455). The field "None" means the timeline's, else the first date column.
  "cluster-growth-field": "None",
  "cluster-growth-reference": "latest",
  "cluster-growth-reference-date": "",
  "cluster-growth-short": 12,
  "cluster-growth-long": 36,
  "cluster-growth-flag-window": "short",
  "cluster-growth-min-recent": 3,
  "cluster-growth-min-growth": 0,
  "bubble-x": "None",
  "bubble-y": "None",
  "bubble-charge": 1.5,
  "bubble-size": null, // fits the view
  "cluster-minimum-size": 1,
  // The Cluster Changes view finds the earlier run's clusters at its own saved threshold, or the current one (#454)
  "cluster-changes-threshold": "saved",
  // The Network Statistics view's measures written to the nodes as fields (#572)
  "network-statistics-fields": [],
  "default-distance-metric": "tn93",
  "distance-metrics-also": [],
  // Allele profiles (#305): a call missing from either profile is not compared ("pairwise"), or
  // a locus called in one and missing from the other is a difference ("absolute"); pairs that
  // compare fewer loci than the minimum have no distance
  "allele-missing": "pairwise",
  "allele-min-shared": 1,
  "default-view": "network",
  "filtering-epsilon": -8,
  // The Aggregation view's (each copy has its own): what it counts, by which variables (null: to
  // be chosen from the data; "None": not by one), how the cells read, its totals, and each column
  // variable's values in the order their columns were dragged to
  "aggregation-data": "nodes", // or "links" or "clusters"
  "aggregation-column-variable": null,
  "aggregation-row-variable": null,
  "aggregation-show": "count", // or "percent", "both" or "percent-count"
  "aggregation-total-column": false,
  "aggregation-total-row": false,
  "aggregation-order": {},
  // The Table view's (each copy has its own): its dataset, and for each dataset the columns
  // checked (none listed: its first five) and the order of its columns once one is moved
  "table-dataset": "nodes", // or "links" or "clusters"
  "table-columns": {},
  "table-order": {},
  // The Gantt view's key of its dates' colors (#555), and whether it counts the nodes of each
  "gantt-key-show": true,
  "gantt-key-counts": true,
  "graph-type": "histogram", // or "bar", "line", "scatter" or "rose"
  "graph-data": "links", // or "nodes" or "clusters"
  "graph-x": null, // chosen from the data
  "graph-y": null,
  "graph-horizontal": false,
  "graph-log": false,
  "graph-bin": "auto", // or the period of dates to count: "day", "week", "month" or "year"
  "graph-cumulative": false,
  "graph-stratify": "None",
  "heatmap-invertX": false,
  "heatmap-invertY": false,
  "heatmap-color-high": "#a50026",
  "heatmap-color-medium": "#ffffbf",
  "heatmap-color-low": "#313695",
  "heatmap-axislabels-show": false,
  "heatmap-order": "loaded", // or "cluster", "tree" or "similarity" (#375)
  "heatmap-variable": "", // a numeric link field; empty is the network's distance metric (#376)
  "infer-directionality-false": true,
  // What Generate makes up to go with its sequences (#513)
  "generate-demographics": false,
  "generate-places": false,
  "generate-dates": false,
  // A neutral gray, so links stand apart from the default blue nodes (#541): it is 3:1 or more
  // against white (the bar for graphics) and about 6:1 against black (#543), where the old light
  // blue was almost the node color's own lightness and hard to see on white
  "link-color": "#8c8c8c",
  "link-color-table-name-sort": "ASC",
  "link-color-table-counts-sort": "DESC",
  "link-color-table-counts": true,
  "link-color-table-frequencies": false,
  "link-color-variable": "None",
  // Links told apart by a dash pattern, as well as their color (#294)
  "link-dash-variable": "None",
  "link-directed": false,
  "link-label-variable": "None",
  "link-length": 0,
  // Above this many links within the threshold, a load asks before drawing them (#423)
  "link-draw-limit": 200000,
  "link-opacity": 0,
  "link-prune": "none",
  "link-sort-variable": "tn93",
  "link-storage": "auto",
  // The threshold each field's links were kept within, where only those were
  // kept (sparse storage); raising the threshold past it reveals no new links
  "link-stored-thresholds": {},
  "unmeasured-note-dismissed": false,
  "link-threshold": 0.015,
  "link-thresholds": {},
  "link-tooltip-variable": "None",
  "link-width": 3,
  "link-width-variable": "None",
  "link-width-max": 27,
  "link-width-min": 3,
  // The threshold sweep's range in Settings > Link Filtering (#452): null for the default,
  // 0 to twice the metric's default threshold (see src/threshold-sweep.js)
  "threshold-sweep-from": null,
  "threshold-sweep-to": null,
  "threshold-sweep-step": null,
  // Communities inside clusters (#586), in Settings > Link Filtering: the resolution (higher
  // finds more, smaller communities) and how links are weighted ("closeness" or "none")
  "community-resolution": 1,
  "community-weights": "closeness",
  // The detailed layers, drawn where geodata/ is installed (#504)
  "map-cities-show": true,
  "map-urban-show": true, // built-up areas (#526)
  "map-airports-show": false, // (#524)
  "map-ports-show": false,
  // The names of the countries, states and provinces, and seas (#523)
  "map-labels-countries-show": true,
  "map-labels-states-show": true,
  "map-labels-seas-show": true,
  "map-countries-show": true,
  "map-field-lat": "None",
  "map-field-lon": "None",
  "map-field-zipcode": "None",
  "map-field-county": "None",
  "map-field-city": "None", // places nodes by city name, worldwide (#520)
  "map-field-postcode": "None", // places nodes by postcode, in their country (#521)
  "map-field-district": "None", // places nodes by district, in their country (#522)
  "map-field-state": "None",
  "map-field-country": "None",
  "map-graticule-show": false,
  "map-link-show": true,
  "map-link-tooltip-variable": "None",
  "map-link-transparency": 0,
  "map-node-jitter-km": -2, // the farthest a node moves, in km, as a power of ten: -2 is off, 3 is 1,000 km (#530)
  "map-node-show": true,
  "map-node-tooltip-variable": "_id",
  "map-node-transparency": 0,
  "map-railways-show": false,
  "map-rivers-show": true,
  "map-roads-show": true,
  "map-projection": "mercator", // or "globe"
  "map-shade": "none", // or the regions to shade by their counts: "countries" or "states"
  "map-shade-measure": "count", // or "per100k": nodes per 100,000 people, for countries and states (#525)
  "map-shade-color-high": "#800026",
  "map-shade-color-low": "#ffffcc",
  "map-shade-color-medium": "#fd8d3c",
  "map-shade-transparency": 0.3,
  "map-states-show": true, // the US states, and zoomed in where geodata/ is installed, every country's provinces
  "network-friction": 0.4,
  "network-gravity": 0.05,
  "network-layout": "force", // or "components": the clusters arranged by size, singletons at the bottom (#574)
  "network-link-strength": 0.125,
  "node-charge": 200,
  "node-color": "#1f77b4",
  "node-color-table-name-sort": "ASC",
  "node-color-table-counts-sort": "DESC",
  "node-color-table-counts": true,
  "node-color-table-frequencies": false,
  "node-color-variable": "None",
  // A numeric node field is colored with a ramp (#571), unless its numbers are codes
  // ("categories"); the ramp's scheme ("viridis", "cividis", "plasma", "inferno", or "stops":
  // the low, medium and high colors below), its scale ("linear", "quantile" or "log"), and the
  // color of nodes with no value
  "node-color-numeric": "ramp",
  "node-color-scheme": "viridis",
  "node-color-ramp-scale": "linear",
  "node-color-low": "#313695",
  "node-color-medium": "#ffffbf",
  "node-color-high": "#a50026",
  "node-color-missing": "#bdbdbd",
  // Rules on node values and the network's structure that hide the nodes failing them, or select
  // those passing (#456, #588; see src/node-filters.js)
  "node-filters": { match: "all", rules: [], action: "filter" },
  // Node filters saved under a name, with the session: [{ name, filters }] (#588)
  "node-filter-presets": [],
  "node-highlight": false,
  "node-label-size": 16,
  "node-label-variable": "None",
  "node-radius": 250,
  "node-radius-variable": "None",
  "node-radius-min": 250,
  "node-radius-max": 4500,
  "node-symbol": "symbolCircle",
  "node-symbol-table-counts": true,
  "node-symbol-table-frequencies": false,
  "node-symbol-variable": "None",
  "node-timeline-variable": "None",
  "node-tooltip-variable": "_id",
  "polygon-color": "#bbccee",
  "polygon-color-table-name-sort": "ASC",
  "polygon-color-table-counts-sort": "DESC",
  "polygon-color-table-counts": true,
  "polygon-color-table-frequencies": false,
  "polygons-color-show": false,
  "polygons-foci": "cluster",
  "polygons-gather-force": 0,
  "polygons-show" : false,
  "reference-source-file": false,
  "reference-source-first": false,
  "reference-source-consensus": true,
  "sankey-showNodes": true,
  "search-field": "_id",
  "sequences-cell-height": 12,
  "sequences-cell-width": 2,
  "sequences-show-chars": true,
  //#298
  "search-case-sensitive": false,
  "search-whole-word" : false,
  "search-regex": false,
  "selected-color": "#ff8300",
  "selected-color-contrast": "#000000",
  "timeline-date-field": "None", // the global timeline's, while it's on
  "tree-animation-on": true,
  "tree-branch-distances-hide": true,
  "tree-branch-distance-size": 12,
  "tree-branch-nodes-show": false,
  "tree-horizontal-stretch": 1,
  "tree-layout": null, // horizontal in a view at least as wide as it is tall, vertical in a taller one; or "circular"
  "tree-leaf-label-show": false,
  "tree-leaf-label-size": 12,
  "tree-leaf-label-variable": "None",
  "tree-leaf-node-radius-variable": "None",
  "tree-leaf-node-show": true,
  "tree-leaf-node-size": null, // fits the leaf spacing
  "tree-leaf-tooltip-variable": "_id",
  "tree-mode": "square", // or "smooth" or "straight"
  "tree-round-true": false,
  "tree-ruler-show": true,
  "tree-tooltip-show": true,
  "tree-type": "weighted",
  "tree-vertical-stretch": 1
};

MT.sessionSkeleton = () => ({
  formatVersion: MTSessionFormat.CURRENT_VERSION,
  data: MT.dataSkeleton(),
  files: [],
  // How the network was produced (#453): see src/analysis-log.js
  analysisLog: [],
  layout: {
    content: [
      {
        type: "files"
      }
    ],
    type: "stack"
  },
  messages: [],
  meta: {
    loadTime: 0,
    readyTime: Date.now(),
    startTime: 0,
    anySequences: false
  },
  network: {
    allPinned: false,
    timelinePinned: false,
    nodes: [],
    timelineNodes: []
  },
  state: {
    timeStart: 0,
    timeEnd: Date.now(),
    timeTarget: null
  },
  style: {
    linkAlphas: [1],
    linkColors: MT.COLOR_BLIND_SAFE.slice(),
    linkValueNames: {},
    nodeAlphas: [1],
    nodeColors: MT.COLOR_BLIND_SAFE.slice(),
    nodeColorsTable: {},
    nodeColorsTableKeys: {},
    linkColorsTable: {},
    linkColorsTableKeys: {},
    nodeSymbols: [
      "symbolCircle",
      "symbolCross",
      "symbolDiamond",
      "symbolSquare",
      "symbolStar",
      "symbolTriangle",
      "symbolWye",
      "symbolTriangleDown",
      "symbolTriangleLeft",
      "symbolTriangleRight",
      "symbolDiamondAlt",
      "symbolDiamondSquare",
      "symbolPentagon",
      "symbolHexagon",
      "symbolHexagonAlt",
      "symbolOctagon",
      "symbolOctagonAlt",
      "symbolX"
    ],
    nodeSymbolsTable: {},
    nodeSymbolsTableKeys: {},
    nodeValueNames: {},
    polygonAlphas: [0.5],
    polygonColors: ['#bbccee','#cceeff','#ccddaa','#eeeebb','#ffcccc','#dddddd'],
    polygonValueNames: {},
    overwrite: {},
    // A copy: each session changes its own
    widgets: Object.assign({}, MT.defaultWidgets)
  },
  timeline: 0,
  warnings: []
});

// session.data.graph (an MTGraph, see src/graph.js) holds every link.
// session.data.links is a view of it: reading it builds a link object per link
// (as saved in session files), and assigning an array of links replaces the
// graph. It's expensive for big networks, so MicrobeTrace itself reads links
// through MT.getVisibleLinks, MT.getLink and the graph.
MT.attachGraph = data => {
  Object.defineProperty(data, 'graph', {
    value: new MTGraph(),
    writable: true,
    configurable: true
  });
  // The nodes by ID, and the values each file gave them (see src/nodes.js),
  // which sessions save as nodeSources
  Object.defineProperty(data, 'nodeIndex', { value: new Map(), writable: true, configurable: true });
  Object.defineProperty(data, 'sources', { value: new MTNodeSources(), writable: true, configurable: true });
  Object.defineProperty(data, 'nodeSources', {
    enumerable: true,
    configurable: true,
    get() { return this.sources.save(key => this.nodeIndex.get(key)); },
    set(saved) { this.sources = MTNodeSources.restore(saved, key => this.nodeIndex.get(key)); }
  });
  Object.defineProperty(data, 'links', {
    enumerable: true,
    configurable: true,
    get() { return MT.getAllLinks(this); },
    set(links) {
      this.graph = new MTGraph();
      links.forEach(l => this.graph.addLink(l));
    }
  });
  // What a saved session keeps of the data (#414): the links that are not
  // computed distances as link objects, and the computed distances as
  // data.distances (see MTGraph.saveDistances), not a link object per pair.
  // session.data.links itself is still every link.
  Object.defineProperty(data, 'toJSON', {
    configurable: true,
    writable: true,
    value() {
      const out = {};
      Object.keys(this).forEach(key => { out[key] = key === 'links' ? MT.getSavedLinks(this) : this[key]; });
      const distances = this.graph.saveDistances();
      if (distances) out.distances = distances;
      return out;
    }
  });
  return data;
};

// The session as the text a saved file or a stash holds. A session too big for
// one string (the longest a browser makes is about 500 million characters)
// fails with an Error that says so, marked tooLarge, rather than the browser's
// "Invalid string length" (#414). A stash passes the session without its sequences
// (src/stashes.js, #469); a saved file is always the whole session.
// It resolves, rather than returns, the text: a large added file's text is not kept on
// the page once launched, and is read back from its File here (src/file-source.js, #502).
MT.sessionJSON = async (target = env.session) => {
  const texts = await withTexts(target.files);
  try {
    // (A spreadsheet's bytes are saved as base64, since JSON has none)
    const files = encodeFiles(texts);
    return JSON.stringify(files === target.files ? target : Object.assign({}, target, { files }));
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    const n = env.session.data && env.session.data.nodes ? env.session.data.nodes.length : 0;
    throw Object.assign(new Error("This session is too large to save: with " + n.toLocaleString() +
      " nodes, its text is longer than this browser can make. Export what you need from the views instead, or load fewer sequences."), { tooLarge: true, cause: error });
  }
};

MT.tempSkeleton = () => ({
  componentCache: new Map(),
  mapData: {},
  messageTimeout: null,
  style: {
    linkAlphaMap: () => 1 - MT.settings.get("link-opacity"),
    linkColorMap: () => MT.settings.get("link-color"),
    nodeAlphaMap: () => 1,
    nodeColorMap: () => MT.settings.get("node-color"),
    nodeSymbolMap: () => MT.settings.get("node-symbol"),
    polygonAlphaMap: () => 0.5,
    polygonColorMap: () => MT.settings.get("polygon-color")
  },
  trees: {}
});

MT.defaultNode = () => ({
  index: env.session.data.nodes.length,
  _id: "",
  selected: false,
  cluster: 1,
  visible: true,
  degree: 0,
  origin: []
});

// Items count as equal when they print the same (1 and "1" are one), as they
// always have. A Set keeps "__proto__" or "constructor" from being special (#403).
let uniq = a => {
  const seen = new Set();
  const out = [];
  const len = a.length;
  for (let i = 0; i < len; i++) {
    const item = a[i], key = String(item);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(item);
    }
  }
  return out;
};
// Used by loading.js too (session upgrades)
MT.uniq = uniq;

// An ID as the app keeps it: text, without the spaces around it. Every
// path that loads data goes through this, so one ID from two sources is one
// node. (Matching stays case-sensitive: "a" and "A" are different IDs.)
// One rule for IDs, shared with the format parsers so one ID from two files is one node (#337)
MT.cleanID = cleanID;

// The session's owner (src/session.js): every write to session.data goes through it (#338).
// The old MT.addNode, addLink, addNodeField, preferSource, pickSource and resetSession aliases
// are gone: callers use MT.session.* directly (#615).
MT.session = makeSession(MT, env);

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

// Runs a worker on one message and resolves with its reply (the message's
// data). It rejects, with an Error, when the worker throws (onerror), when
// its reply cannot be read (onmessageerror), or when it replies with an
// error ({error: "..."} or the string "Error"); it settles once, and the
// worker is terminated either way, so a failing worker can't leave the
// caller waiting (#222). name says what the worker was doing, for the message.
//
// Running workers can be stopped: MT.cancelWork() terminates them all and
// rejects their promises with an Error whose .cancelled is true, and until
// MT.startWork() runs again, no new worker starts (so the step that was
// waiting on one doesn't go on to start the next). A worker may report its
// progress by posting {progress: fraction} (0 to 1); onProgress gets it.
//
// A view's computations run in a scope of their own (MT.workScope), so that
// view's Cancel stops only its workers, and MT.cancelWork (Launch's Cancel)
// doesn't stop them: a scope's workers are in the scope, not in running.
const running = new Set();
let cancelled = false;
const cancelError = () => Object.assign(new Error("it was cancelled"), { cancelled: true });
MT.startWork = () => { cancelled = false; };
MT.cancelWork = () => {
  cancelled = true;
  Array.from(running).forEach(cancel => cancel());
};
MT.workCancelled = () => cancelled;
MT.workScope = () => {
  const stops = new Set();
  const scope = {
    cancelled: false,
    stops,
    cancel() {
      scope.cancelled = true;
      Array.from(stops).forEach(stop => stop());
    }
  };
  return scope;
};

// Timings and other developer messages, printed only when debugging is on:
// add ?debug to the address, or run localStorage.setItem('MT.debug', '1') in
// the console, then reload. (Workers switch on with it too: runWorker starts
// them with the name "debug", which each worker's debugTime reads.)
MT.debugging = (() => {
  try { return /[?&]debug\b/.test(location.search) || localStorage.getItem('MT.debug') === '1'; } catch { return false; }
})();
MT.debug = (...args) => { if (MT.debugging) console.log(...args); };
// start is the Date.now() value from when the work began
MT.time = (label, start) => { if (MT.debugging) console.log(label + ' time: ', (Date.now() - start).toLocaleString(), 'ms'); };

/**
 * Runs one job in a new worker. The message and the answer are typed by the script
 * (workers/messages.js, #612); a script it doesn't list takes and gives any.
 * @template {string} S
 * @param {S} script
 * @param {import('../workers/messages.js').WorkerRequest<S>} message
 * @param {{ transfer?: Transferable[], name?: string, worker?: Worker, onProgress?: (fraction: number) => void, scope?: any }} [options]
 * @returns {Promise<import('../workers/messages.js').WorkerReply<S>>}
 */
MT.runWorker = (script, message, { transfer, name, worker, onProgress, scope } = {}) => {
  return new Promise((resolve, reject) => {
    if (scope ? scope.cancelled : cancelled) return reject(cancelError());
    const computer = worker || new Worker(scriptURL(script), { type: "module", ...(MT.debugging ? { name: "debug" } : {}) });
    const owners = scope ? scope.stops : running;
    let settled = false;
    const settle = (fn, value) => {
      if (settled) return;
      settled = true;
      owners.delete(stop);
      try { computer.terminate(); } catch { /* already gone */ }
      fn(value);
    };
    const what = name || script;
    const fail = reason => settle(reject, reason instanceof Error ? reason : new Error(reason));
    const stop = () => fail(cancelError());
    owners.add(stop);
    computer.onmessage = response => {
      const data = response && response.data;
      if (data === "Error") return fail(what + " failed");
      if (data && typeof data === "object" && data.error) return fail(data.error);
      if (data && typeof data === "object" && Object.keys(data).length === 1 && typeof data.progress === "number") {
        if (onProgress) onProgress(data.progress);
        return;
      }
      settle(resolve, data);
    };
    computer.onerror = event => {
      if (event && event.preventDefault) event.preventDefault();
      fail((event && event.message) || what + " failed");
    };
    computer.onmessageerror = () => fail(what + " sent a reply that could not be read");
    try {
      computer.postMessage(message, transfer);
    } catch (error) {
      fail(error);
    }
  });
};

// The loading dialog's progress: the step being done and, where known, how
// far along it is (done of total). It is announced (the text is a live region).
MT.progress = (text, done, total) => {
  const label = document.getElementById("loading-progress-text");
  const bar = document.getElementById("loading-progress-bar");
  const wrap = document.getElementById("loading-progress");
  if (!label || !bar || !wrap) return;
  const known = typeof total === "number" && total > 0;
  const percent = known ? Math.max(0, Math.min(100, Math.round(100 * done / total))) : null;
  label.textContent = text + (known ? ` (${percent}%)` : "...");
  wrap.hidden = false;
  bar.classList.toggle("progress-bar-striped", !known);
  bar.classList.toggle("progress-bar-animated", !known);
  bar.style.width = known ? percent + "%" : "100%";
  bar.setAttribute("aria-valuenow", String(known ? percent : 0));
  const modal = document.getElementById("loading-information-modal");
  if (modal) modal.setAttribute("aria-busy", "true");
};
MT.progressDone = () => {
  const modal = document.getElementById("loading-information-modal");
  if (modal) modal.setAttribute("aria-busy", "false");
};

// A view's own computation (#293), shown in the view: "Computing the tree..."
// with its progress where the worker reports it, and a Cancel that stops the
// workers this computation started (its scope), not Launch's or another
// view's. Cancelled or failed, the view says so and offers Retry, which runs
// the same work again. The text is a live region, as the loading dialog's is.
// MT.viewComputing(root, what) returns { run, stop, destroy }: run(work, done)
// calls work(scope, onProgress), which returns the result or a promise of it,
// and then done(result), unless the run was cancelled, superseded (by a later
// run or stop) or the view closed. stop() ends the current run without a message.
MT.viewComputing = (root, what) => {
  const box = document.createElement("div");
  box.className = "view-computing";
  box.append(html`<p class="visually-hidden" role="status" aria-live="polite"></p>
    <div class="view-computing-card" hidden>
      <p class="view-computing-text" aria-hidden="true"></p>
      <div class="progress view-computing-progress">
        <div class="progress-bar progress-bar-striped progress-bar-animated" role="progressbar" aria-label="Progress" aria-valuemin="0" aria-valuemax="100"></div>
      </div>
      <div class="view-computing-actions">
        <button type="button" class="btn btn-secondary btn-sm view-computing-cancel">Cancel</button>
        <button type="button" class="btn btn-primary btn-sm view-computing-retry" hidden>Retry</button>
      </div>
    </div>`);
  root.append(box);
  const status = box.querySelector('[role="status"]');
  const card = /** @type {HTMLElement} */ (box.querySelector(".view-computing-card"));
  const text = box.querySelector(".view-computing-text");
  const bar = /** @type {HTMLElement} */ (box.querySelector(".progress-bar"));
  // (Set here, not in a style attribute, which the CSP's style-src refuses, #488)
  bar.style.width = "100%";
  const cancelButton = /** @type {HTMLElement} */ (box.querySelector(".view-computing-cancel"));
  const retryButton = /** @type {HTMLElement} */ (box.querySelector(".view-computing-retry"));
  let current = null, last = null, destroyed = false, announced = -1;

  // mode: "busy" (Cancel), "stopped" (Retry) or "idle" (nothing shown)
  const setState = (message, mode) => {
    const focused = /** @type {HTMLElement | null} */ (box.contains(document.activeElement) ? document.activeElement : null);
    card.hidden = mode === "idle";
    cancelButton.hidden = mode !== "busy";
    retryButton.hidden = mode !== "stopped";
    bar.parentElement.hidden = mode !== "busy";
    text.textContent = message;
    status.textContent = message;
    // Focus can't stay on a control that's gone: move it to the one that replaces it
    if (focused && (card.hidden || focused.hidden)) {
      const next = mode === "stopped" ? retryButton : mode === "busy" ? cancelButton : root.querySelector(".view-controls button");
      if (next) next.focus();
    }
  };
  // The live region is told each tenth of the way, not at every step
  const progressTo = fraction => {
    const percent = Math.max(0, Math.min(100, Math.round(100 * fraction)));
    bar.classList.remove("progress-bar-striped", "progress-bar-animated");
    bar.style.width = percent + "%";
    bar.setAttribute("aria-valuenow", String(percent));
    text.textContent = `Computing ${what} (${percent}%)...`;
    if (Math.floor(percent / 10) !== announced) {
      announced = Math.floor(percent / 10);
      status.textContent = `Computing ${what} (${percent}%)...`;
    }
  };

  const stop = () => {
    const was = current;
    current = null;
    if (was) was.cancel();
    setState("", "idle");
  };
  const run = (work, done = /** @type {(result?: any) => void} */ (() => {})) => {
    if (destroyed) return Promise.resolve();
    if (current) {
      const superseded = current;
      current = null;
      superseded.cancel();
    }
    const scope = current = MT.workScope();
    last = { work, done };
    const computing = `Computing ${what}`;
    announced = -1;
    setState(computing + "...", "busy");
    // Until the worker reports a fraction, the bar says only that work is going on
    bar.classList.add("progress-bar-striped", "progress-bar-animated");
    bar.style.width = "100%";
    bar.removeAttribute("aria-valuenow");
    return Promise.resolve()
      .then(() => work(scope, fraction => { if (scope === current) progressTo(fraction); }))
      .then(result => {
        if (scope !== current) return;
        done(result);
        current = null;
        setState("", "idle");
      })
      .catch(error => {
        if (scope !== current) return;
        current = null;
        if (scope.cancelled || (error && error.cancelled)) return setState(`${computing} was cancelled.`, "stopped");
        console.error(error);
        const reason = ((error && error.message) || "" + error).replace(/\.$/, "");
        setState(`Couldn't compute ${what}: ${reason}.`, "stopped");
      });
  };
  cancelButton.addEventListener("click", () => { if (current) current.cancel(); });
  retryButton.addEventListener("click", () => { if (last) run(last.work, last.done); });

  return {
    run,
    stop,
    destroy() {
      destroyed = true;
      stop();
      box.remove();
    }
  };
};

MT.reset = () => {

  // temp variables is affecting the recall file's link visibility when recalling the same file
  // reset temp causing register component error since file view has been registered and 2nd_network view via ansyc call also causing register error
  // reset temp but retain componentCache
  MT.session.reset({ keepComponents: true });
  
  // The controls show the new session's settings (and the statistics hide,
  // having no network)
  MT.settings.reload();
  knownSelection = [];
  MT.enableSearch(false);
  // A new layout also drops the stateChanged listeners the old views added
  MT.createLayout();
  MT.launchView("files");
};

// The settings store and event bus that views use (see src/settings.js and
// src/events.js)
// The drawing background is "auto" until the user picks a color: it follows the
// theme (light or dark), and its contrast color follows it (#427). A session saved
// before that stored "#ffffff" as the default, and loads as that explicit white.
MT.themeBackground = () => {
  try {
    // (Not --bs-body-bg: that is the dark gray of dialogs and menus in dark mode (#543))
    const value = getComputedStyle(document.documentElement).getPropertyValue('--mt-drawing').trim();
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillStyle = value; // stays white if the value isn't a color
    return /^#[0-9a-f]{6}$/i.test(ctx.fillStyle) ? ctx.fillStyle : '#ffffff';
  } catch { return '#ffffff'; }
};
MT.settings = new MTSettings(() => env.session.style.widgets, (key, value) => {
  if (key === 'background-color') return value === 'auto' ? MT.themeBackground() : value;
  if (key === 'background-color-contrast' && env.session.style.widgets['background-color'] === 'auto') {
    return MT.contrastColor(MT.themeBackground());
  }
  return value;
});
MT.events = new MTEvents();

// Undo and redo for settings and the selection (#457). Settings are recorded by
// MT.settings.set itself, so a setting any view adds is covered with no code of
// its own. Only changes made while a person's input event (a click, a key, a
// control's input or change) is being handled are steps: a load, a default or a timer
// isn't. The selection is noted when node-selection-change is emitted, as the IDs selected
// before and after.
const selectedIds = () => (env.session.data.nodes || []).filter(d => d.selected).map(d => String(d._id));
let knownSelection = [];
// The person's input event being handled, if any. window.event can't say: while a handler emits
// node-selection-change, that event is the current one. Set on the way down, cleared on the way back up.
let userEvent = null;
const USER_EVENTS = ['click', 'dblclick', 'input', 'change', 'keydown', 'keyup', 'pointerdown', 'pointerup',
  'pointermove', 'mousedown', 'mouseup', 'mousemove', 'contextmenu', 'drop'];
if (typeof addEventListener === 'function') {
  USER_EVENTS.forEach(type => {
    addEventListener(type, e => {
      userEvent = e;
      setTimeout(() => { if (userEvent === e) userEvent = null; }, 0);
    }, true);
    addEventListener(type, () => { userEvent = null; });
  });
}
MT.history = new MTHistory({
  apply: (entry, value) => {
    if (entry.kind === 'setting') {
      MT.settings.set(entry.key, value, { record: false });
    } else {
      const ids = new Set(value);
      env.session.data.nodes.forEach(d => { d.selected = ids.has(String(d._id)); });
      knownSelection = value;
      MT.events.emit('node-selection-change');
    }
  },
  gesture: () => userEvent !== null,
  source: () => userEvent
});
MT.settings.history = MT.history;
MT.events.on('node-selection-change', () => {
  const now = selectedIds();
  const before = knownSelection;
  knownSelection = now;
  MT.history.record('selection', 'selection', before, now);
});
// A new or loaded session starts with a clean history and its own selection
MT.events.on('session-loaded', () => { MT.history.clear(); knownSelection = selectedIds(); });

// Today, as YYYY-MM-DD in local time
MT.today = () => {
  const d = new Date(), pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

// Turns autostash on or off, as the Files view's Session Recovery buttons do
// (and WebMCP's set_autostash). Turning it off stops the copies made each minute.
MT.setAutostash = enabled => {
  enabled = !!enabled;
  db.setItem('stash-auto', enabled ? 'true' : 'false');
  if (!enabled && env.temp.autostash) clearInterval(env.temp.autostash.interval);
  const radio = document.querySelector('input[name="stash-auto"][value="' + (enabled ? 'true' : 'false') + '"]');
  if (radio) /** @type {HTMLInputElement} */ (radio).checked = true;
};

// Reads a date field (see src/dates.js): null if it is not a date.
MT.parseDate = MTDates.parseDate;

installLoading(MT, env);
installLinksClusters(MT, env);
installColors(MT, env);
installExport(MT, env);
installViews(MT, env);
installUI(MT, env);
installAnalysisLog(MT, env);

return MT;
}
