// @ts-check
// The session's shape, split from common.js (#667): the empty session, data and temp
// (sessionSkeleton, dataSkeleton, tempSkeleton), a new node's defaults (defaultNode), how
// session.data keeps its links in a graph (attachGraph), and the session as saved text
// (sessionJSON).
//
// An ES module (#323) that adds to MT: installSessionModel(MT, env), which createMT in common.js
// calls (#341). It uses these MT names from the other files at run time, through MT:
//   common.js: defaultWidgets, settings
//   colors.js: COLOR_BLIND_SAFE
//   link-model.js: getAllLinks, getSavedLinks
// It reads the session from env, which is self on the page and a fake in tests. The body of the
// installer is not indented, as createMT's isn't.
import { encodeFiles } from './file-bytes.js';
import { withTexts } from './file-source.js';
import { MTGraph } from './graph.js';
import { MTNodeSources } from './nodes.js';
import { MTSessionFormat } from './session-format.js';

// The fields every node, link and cluster has, which a new session lists (a session adds to its
// own copy as files bring more). Exported so the format parsers' tests can check against them
// (#581).
export const NODE_FIELDS = Object.freeze(["index", "_id", "selected", "cluster", "visible", "degree", "origin"]);
export const LINK_FIELDS = Object.freeze(["index", "source", "target", "visible", "cluster", "origin", "nn", "directed"]);
export const CLUSTER_FIELDS = Object.freeze(["id", "nodes", "links", "sum_distances", "links_per_node", "mean_genetic_distance", "visible"]);

export function installSessionModel(MT, env) {

MT.dataSkeleton = () => MT.attachGraph({
  nodes: [],
  clusters: [],
  nodeFields: NODE_FIELDS.slice(),
  nodeExclusions: [],
  linkFields: LINK_FIELDS.slice(),
  clusterFields: CLUSTER_FIELDS.slice(),
  reference: '',
});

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
}
