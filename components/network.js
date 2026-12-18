// @ts-check
// The network view, loaded as an ES module by src/views.js (#339). Library globals (d3, Cosmos)
// stay globals. MT, the session and temp come from the ctx that mount is given; the
// named pieces below are module-level functions, so mount keeps it in `app` for them.

import { createPositionCache, settled, whenGpuIdle } from '../src/positions.js';
import { scriptURL } from '../src/trusted.js';
import { paintBackground } from '../src/view-background.js';
import { dashStyles, linkColor, linkPattern, linkWidths, nodeAreas, nodeColor, nodeSymbol, redrawNodes, scaleLinkWidth, setLinkOpacity, updateArrows, updateLinkColor, updateNodeColors, updateSelection, useStyling } from './network/styling.js';
import { bindBrush, bindHover, hideTooltip, showLinkTooltip, tooltipVariables, useInteraction } from './network/interaction.js';
import { arrangeComponents, initialPositions, SPACE } from './network/positions.js';
import { bindControls as bindIn, showRows, subscribeSettings as subscribeIn } from './network/controls.js';
import { bindKeyboard as bindKeys, describeView, focusPoint, ringed } from './network/keyboard.js';
import { drawOverlays as drawIn, labelPositions as labelsIn } from './network/overlays.js';
import { showDashTable as buildDashTable, showPolygonTable as buildPolygonTable, showSymbolTable as buildSymbolTable } from './network/legends.js';
import { buildExportSVG as buildSVG, exportGraphML as buildGraphMLFile } from './network/export.js';
import { bindSearchHalo, halo, haloIndex, showPending } from './network/search-halo.js';
import { bindContextMenu as bindMenu, hideContextMenu, showContextMenu as openContextMenu } from './network/context-menu.js';
import { analysisPoints, analysisResult, bindAnalysis, clearAnalysis, pickClick } from './network/analysis.js';
let app;
// (Re-exported for its unit test, #434.)
export { initialPositions };

// The network view, in named pieces (#240). Everything a view instance owns lives on one
// object, `view`, that the functions below take as their first parameter: its elements,
// its settings and events, and the graph's state.

// The stroke patterns a link can take, in the order a dash variable's values
// get them. cosmos.gl draws each by its LinkStyle; the legend and the export
// draw the same patterns with these attributes.
const DASH_ATTRIBUTES = {
  Dashed: { 'stroke-dasharray': '15, 15' },
  Dotted: { 'stroke-dasharray': '0, 15', 'stroke-linecap': 'round' }
};

// The scripts that load cosmos.gl, once however many networks are opened
function loadCosmos() {
  const w = /** @type {any} */ (self);
  w.cosmosLoading = w.cosmosLoading || new Promise(/** @param {(value?: any) => void} resolve */ (resolve, reject) => {
    if (w.Cosmos) return resolve();
    const script = document.createElement('script');
    script.src = scriptURL('vendor/cosmos.min.js');
    script.onload = () => resolve();
    script.onerror = reject;
    document.head.appendChild(script);
  });
}

// The view's elements, its settings and events, and the state that its pieces share
function createViewState(root, settings, events) {
  const $ = selector => root.querySelector(selector);
  return {
    root, settings, events, $,
    get: key => settings.get(key),
    pane: $('.left-pane'),
    container: $('.network-view'),
    cosmosDiv: $('.network-cosmos'),
    underlay: $('.network-underlay'),
    overlay: $('.network-overlay'),
    brushLayer: $('.network-brush'),
    brushRect: $('.network-brush-rect'),
    menu: $('.network-context-menu'),
    symbolWrapper: $('.node-symbol-table-wrapper'), symbolTable: $('.node-symbol-table'),
    polygonWrapper: $('.polygon-color-table-wrapper'), polygonTable: $('.polygon-color-table'),
    dashWrapper: $('.link-dash-table-wrapper'), dashTable: $('.link-dash-table'),
    live: $('.network-live'),
    keysButton: $('.keys-button'), keysPanel: $('.network-keys'),

    graph: null,
    points: [],
    pointIndex: new Map(),
    links: [],
    mouse: { clientX: 0, clientY: 0 },
    diameters: new Float32Array(0), maxDiameter: 0,
    autoFit: true,
    destroyed: false,
    // What the last overlay frame drew (for tests)
    drawn: { labels: 0, polygons: 0, focus: 0, halo: 0 },
    shapeOf: () => 0,
    refreshQueued: null,
    calmTimer: null, fitTimer: null,
    renderQueued: false,
    // Behind another view the network stops laying out, and what changes
    // meanwhile is drawn when it's shown again
    hidden: false, wasRunning: false, stale: false,
    // The positions read back from the GPU, kept until they change (#415);
    // when the running layout started, how many steps it has taken in all,
    // and what it last saw of itself to keep itself in view
    positions: null,
    layoutStart: 0, steps: 0, lastFit: 0, watch: null, warming: false, lastSeen: null, seen: null,
    menuNode: null,
    dragging: false,  // a node is being dragged, with the layout kept warm (#556)
    // The clusters-by-size arrangement (#574), and whether the nodes are pulled to it on the GPU
    arrangement: null, attracting: false,
    // The search's node and its halo (#575): its ID, whether it pulses, since when, its frame,
    // and whether it waits for the view to be shown to be brought into view
    haloId: null, haloAnimating: false, haloStart: 0, haloFrame: 0, haloPending: false,
    groups: [],
    exportExtras: [],
    brushStart: null,
    overlayQueued: false,
    hovered: undefined, hoverQueued: false,
    resizeTimer: null,
    // Keyboard and screen readers: one node at a time has the keyboard focus
    focused: undefined, focusId: undefined,  // the focused point's index and node ID
    keyed: false,      // the focus came from the keyboard (so it's ringed)
    adjacency: null,   // each point's links, closest first (built when needed)
    walk: null,        // following links: the node it started from, which link, where it is
    ring: null,        // G: the node the group grew from, how many links out it reaches, and its size
    spoken: ''
  };
}

// Shapes and sizes -----------------------------------------------------------

// MicrobeTrace stores d3 symbol names. cosmos.gl has fewer shapes, so some
// share one; exports draw the real d3 symbol.
function initShapes(view) {
  const S = Cosmos.PointShape;
  const shapes = {
    symbolCircle: S.Circle, symbolSquare: S.Square, symbolDiamondSquare: S.Diamond,
    symbolDiamond: S.Diamond, symbolDiamondAlt: S.Diamond,
    symbolTriangle: S.Triangle, symbolTriangleDown: S.Triangle, symbolTriangleLeft: S.Triangle, symbolTriangleRight: S.Triangle,
    symbolPentagon: S.Pentagon, symbolHexagon: S.Hexagon, symbolHexagonAlt: S.Hexagon,
    symbolOctagon: S.Hexagon, symbolOctagonAlt: S.Hexagon,
    symbolStar: S.Star, symbolWye: S.Star, symbolCross: S.Cross, symbolX: S.Cross
  };
  view.shapeOf = symbol => symbol in shapes ? shapes[symbol] : S.Circle;
}

// d3 symbol sizes are areas in px²; cosmos.gl sizes are diameters
const diameter = area => 2 * Math.sqrt(Math.max(area, 0) / Math.PI);

function rgba(color, alpha) {
  const c = d3.rgb(color);
  return [c.r / 255, c.g / 255, c.b / 255, (alpha == null ? 1 : alpha) * c.opacity];
}

// Layout and simulation ---------------------------------------------------------

// Whether the clusters are arranged by size (#574), rather than left where the forces put them
const byComponents = view => view.get('network-layout') === 'components';

// How hard each node is pulled towards its component's place when the clusters are arranged by
// size (#574): enough to hold the packing against the repulsion between neighbouring components
const COMPONENT_PULL = 0.05;

// The distance between linked nodes, in simulation space
const linkDistance = view => 50 + 1.4 * parseFloat(view.get('link-length'));

// The settings were made for d3-force. These scales give about the same
// layout at their defaults (spread, link lengths) with cosmos.gl's forces.
// With the clusters arranged by size, each component's own pull takes the place of gravity,
// which would draw them all to the middle (#574).
function physics(view) {
  const components = byComponents(view);
  return {
    simulationRepulsion: view.get('node-charge') * 0.08,
    simulationGravity: components ? 0 : view.get('network-gravity'),
    simulationAttractor: components ? COMPONENT_PULL : 0,
    simulationFriction: 1 - view.get('network-friction') * 0.375,
    simulationLinkSpring: view.get('network-link-strength') * 2.4,
    simulationLinkDistance: linkDistance(view),
    simulationCluster: view.get('polygons-show') ? view.get('polygons-gather-force') * 50 : 0
  };
}

function createGraph(view) {
  initShapes(view);
  view.graph = new Cosmos.Graph(view.cosmosDiv, Object.assign({
    spaceSize: SPACE,
    backgroundColor: [0, 0, 0, 0],
    rescalePositions: false,
    fitViewOnInit: false,
    enableDrag: true,
    scalePointsOnZoom: true,
    scaleLinksOnZoom: true,
    linkVisibilityMinTransparency: 1,
    linkOpacity: 1 - view.get('link-opacity'),
    linkDefaultArrows: false,
    outlinedPointRingColor: '#ff8300',
    focusedPointRingColor: '#808080',
    pointGreyoutOpacity: 0.1,
    linkGreyoutOpacity: 0.1,
    onSimulationTick: alpha => {
      // (The layout is read back from the GPU when it settles, or when
      // something needs it: see MT.syncLayout)
      onStep(view, alpha);
      drawOverlays(view);
    },
    onSimulationEnd: () => settle(view),
    onZoomStart: (e, userDriven) => {
      if (userDriven) view.autoFit = false;
    },
    onZoom: () => drawOverlays(view),
    onLinkMouseOver: index => showLinkTooltip(view, index),
    onLinkMouseOut: () => hideTooltip(view),
    onPointClick: (index, position, event) => clickHandler(view, index, position, event),
    onBackgroundClick: () => { hideContextMenu(view); clearAnalysis(view); },
    onPointContextMenu: (index, position, event) => showContextMenu(view, index, position, event),
    // A drag warms the layout so the node's neighbours follow it (#556). (Its new places are
    // read back when something asks for them.)
    onDragStart: () => dragStart(view),
    onDragEnd: () => {
      dragEnd(view);
      drawOverlays(view);
    }
  }, physics(view)));
  // (The same WebGL2 context cosmos.gl draws with: asking again returns it.
  // cosmos.gl makes its canvas once its device has started, after this.)
  const gl = () => {
    const canvas = view.cosmosDiv.querySelector('canvas');
    return canvas ? canvas.getContext('webgl2') : null;
  };
  view.gpuIdle = () => whenGpuIdle(gl());
  view.positions = createPositionCache(() => view.graph, view.gpuIdle);
}

// Applies the pending data changes once, after the current batch of updates.
function refresh(view) {
  if (!view.refreshQueued) view.refreshQueued = Promise.resolve().then(() => {
    view.refreshQueued = null;
    // New points are put in place at once (#551). cosmos.gl 3.6 would otherwise animate them
    // from the old points' places, matched by index rather than by node, and pinned points
    // (all of them, while the timeline is on) then stay where that left them: nodes stacked
    // on each other, and their links drawn between the wrong places.
    const snap = view.snapPositions;
    view.snapPositions = false;
    if (view.graph) view.graph.render(undefined, snap ? 0 : undefined);
    drawOverlays(view);
  });
  return view.refreshQueued;
}

function reheat(view, alpha) {
  if (!view.graph) return;
  view.graph.setConfigPartial(physics(view));
  startLayout(view, alpha || 0.3);
}

// Runs the force layout. With reduced motion preferred, it is given a
// moment to spread out and then held still, rather than left drifting.
function startLayout(view, alpha) {
  view.graph.start(alpha);
  view.layoutStart = Date.now();
  clearTimeout(view.calmTimer);
  if (app.MT.reducedMotion()) view.calmTimer = setTimeout(() => {
    if (!view.graph) return;
    view.graph.pause();
    drawOverlays(view);
  }, 1500);
}

// Each step of the running layout. It's stopped once it has settled: its
// alpha (the strength of its forces) has decayed, or it has run for long
// enough. cosmos.gl's own end (alpha below 0.001) took minutes at a few
// thousand nodes, and the page was slow all that time (#415).
function onStep(view, alpha) {
  view.steps++;
  // While a node is dragged the layout is kept warm, as d3's alphaTarget does, rather than left to
  // settle under the user's hand (#556)
  if (view.dragging) {
    if (alpha < DRAG_ALPHA / 2) view.graph.start(DRAG_ALPHA);
    return;
  }
  if (settled(alpha, Date.now() - view.layoutStart)) {
    view.graph.pause();
    settle(view);
    return;
  }
  if (view.autoFit) keepInView(view);
}

// As the layout spreads it's kept in view, until the user zooms or pans. A
// read that waits for the GPU (getPointPositions) took 260 ms at 2,000 nodes
// and 790 ms at 5,000 with software WebGL, and was made every 0.7 s for this
// (#415). So the places come from a tracker of every point, asked without
// waiting: it hands back the copy it asked for a few frames before. A tracker
// asked less often than every eight steps reads synchronously, so it's asked
// on every eighth step exactly. Its first read (it has nothing to hand back
// yet) waits for the GPU, so it's made once the GPU says it has caught up.
function keepInView(view) {
  const n = view.points.length;
  if (!n || view.steps % 8 || view.warming) return;
  if (!view.watch) view.watch = view.graph.simulation.trackPoints([]);
  if (view.watch.indices.length !== n) {
    view.watch.setIndices(Array.from({ length: n }, (d, i) => i));
    view.warming = true;
    const graph = view.graph, watch = view.watch;
    view.gpuIdle().then(() => {
      view.warming = false;
      if (view.graph === graph && watch.indices.length === n) watch.positions();
    });
    return;
  }
  const seen = view.watch.positions({ nonBlocking: true });
  if (seen === view.lastSeen || Date.now() - view.lastFit < 700) return;
  view.lastSeen = seen;
  const p = new Float32Array(2 * n).fill(NaN);
  seen.forEach(([x, y], i) => {
    if (i >= n) return;
    p[2 * i] = x;
    p[2 * i + 1] = y;
  });
  view.seen = p;
  // With more room round it than the final fit leaves: the layout keeps spreading until the next
  // fit, and with the margin a final fit leaves, its edges ran out of a short view in between
  // (#443, #529)
  fit(view, app.MT.reducedMotion() ? 0 : 300, p, 0.12);
}

// How warm a drag keeps the layout: d3's usual drag sets alphaTarget to 0.3 (#556)
const DRAG_ALPHA = 0.3;

// Whether a drag may move the other nodes: not when every node is pinned (Pin All, or the
// timeline, which pins them all), nor with reduced motion preferred, where the layout is held
// still and only the dragged node moves, as before (#556)
const layoutHeld = view => !!app.session.network.allPinned || view.points.every(d => d.fixed) || app.MT.reducedMotion();

// A drag starts: the layout runs (again, if it had settled) so the node's neighbours follow it,
// and stops fitting itself to the view, which would move the canvas under the pointer
function dragStart(view) {
  if (!view.graph) return;
  view.autoFit = false;
  if (layoutHeld(view)) return;
  view.dragging = true;
  view.graph.setConfigPartial(physics(view));
  if (!view.graph.isSimulationRunning) startLayout(view, DRAG_ALPHA);
}

// The drag ends: the layout cools and settles as it does after any reheat, with its full time to
// do so. The dragged node stays where it was dropped; a pinned one stays pinned there.
function dragEnd(view) {
  if (!view.dragging) return;
  view.dragging = false;
  view.layoutStart = Date.now();
}

// The layout has stopped (settled, or ended by cosmos.gl): it's fitted to the
// view once more
function settle(view) {
  if (!view.graph) return;
  // The layout keeps spreading after the first fit. (Fitted to where it was
  // last seen, as reading it now would wait for the GPU.)
  if (view.autoFit && view.seen && view.seen.length === 2 * view.points.length) fit(view, 750, view.seen);
  view.autoFit = false;
  drawOverlays(view);
}

// Copies the current layout into session.network.nodes, which the timeline,
// other views and saved sessions read (through MT.syncLayout). This waits for
// the GPU, unless the layout hasn't moved since it was last read, so it's
// done only when something asks: not when the layout stops, a drag ends or the
// view is hidden. Then the GPU has usually finished, and the read is quick;
// with software WebGL, one made just as the layout stopped took 20 s at 5,000
// nodes (#415).
function syncPositions(view) {
  if (!view.graph || !view.points.length) return;
  copyPositions(view, view.positions.get());
}

function copyPositions(view, p) {
  if (p.length < 2 * view.points.length) return;
  view.points.forEach((d, i) => {
    const x = p[2 * i], y = p[2 * i + 1];
    if (x !== x) return;
    d.x = x;
    d.y = y;
    if (d.fixed) {
      d.fx = x;
      d.fy = y;
    }
  });
}

// A change to what's visible comes as several events (nodes, links,
// clusters): it's drawn once, after them all
function renderSoon(view) {
  if (view.renderQueued) return;
  view.renderQueued = true;
  Promise.resolve().then(() => {
    view.renderQueued = false;
    render(view);
  });
}

// Behind another view the network stops laying out, and what changes
// meanwhile is drawn when it's shown again
function hideView(view) {
  if (view.hidden) return;
  view.hidden = true;
  if (!view.graph) return;
  view.wasRunning = view.graph.isSimulationRunning;
  if (view.wasRunning) {
    view.graph.pause();
    view.hiddenAfter = Date.now() - view.layoutStart;
  }
}
function showView(view) {
  if (!view.hidden) return;
  view.hidden = false;
  if (!view.graph) return;
  if (view.stale) {
    view.stale = false;
    render(view);
  } else if (view.wasRunning) {
    // (The time it spent hidden doesn't count towards the layout's time)
    view.layoutStart = Date.now() - (view.hiddenAfter || 0);
    view.graph.unpause();
  }
  showPending(view);
  drawOverlays(view);
}

function render(view) {
  if (!view.graph) return;
  if (view.hidden) {
    view.stale = true;
    return;
  }
  const start = Date.now();
  // While the global timeline plays, positions are kept in its nodes.
  const timeline = view.get('node-timeline-variable') !== 'None';
  const newNodes = app.MT.getVisibleNodes(true);
  if (newNodes.length === 0 && !timeline) return;
  // The same nodes (as a new threshold usually leaves them) keep their
  // places on the GPU: only the links change. Reading the places back
  // waits for the GPU to finish all it has queued.
  const same = !timeline && newNodes.length === view.points.length && newNodes.every((d, i) => d._id === view.points[i]._id);
  if (!same) syncPositions(view);
  const oldNodes = same ? view.points : timeline ? app.session.network.timelineNodes : app.session.network.nodes;

  const previous = new Map(oldNodes.map(d => [d._id, d]));
  // The nodes shown now stay where they are; the timeline's copies place those it brings back.
  // (It has none when it was turned on before the network was open, #551.)
  if (timeline && !same) view.points.forEach(d => previous.set(d._id, d));
  newNodes.forEach(d => {
    const match = previous.get(d._id);
    if (match) {
      ['x', 'y', 'fx', 'fy', 'vx', 'vy', 'fixed'].forEach(v => {
        if (typeof match[v] !== 'undefined') d[v] = match[v];
      });
    }
  });

  app.session.network.nodes = view.points = newNodes;
  view.pointIndex = new Map(view.points.map((d, i) => [d._id, i]));
  view.focused = view.focusId === undefined ? undefined : view.pointIndex.get(view.focusId);
  view.walk = view.adjacency = null;

  view.links = app.MT.getVisibleLinks().filter(l => view.pointIndex.has(l.source) && view.pointIndex.has(l.target));
  const pairs = new Float32Array(view.links.length * 2);
  view.links.forEach((l, i) => {
    pairs[2 * i] = view.pointIndex.get(l.source);
    pairs[2 * i + 1] = view.pointIndex.get(l.target);
  });

  // With the clusters arranged by size, the components are found and packed again for the new
  // links: the nodes keep their places and are pulled to their components' new ones (#574)
  view.arrangement = byComponents(view) ? arrangeComponents(view.points.length, pairs, linkDistance(view)) : null;
  if (!same) {
    view.graph.setPointPositions(initialPositions(view, view.arrangement));
    view.snapPositions = true;
  }
  setAttractors(view);
  view.graph.setLinks(pairs);
  describeView(view);
  redrawNodes(view);
  updateNodeColors(view);
  updateLinkColor(view);
  scaleLinkWidth(view);
  updateArrows(view);
  updatePins(view);
  updateGroups(view);
  updateTracking(view);
  refresh(view).then(() => view.graph && startLayout(view, 0.3));
  app.MT.time('Network render', start);
}

// Each node's pull towards its component's place, or none (#574). (cosmos.gl takes one pair a
// point, so this follows setPointPositions.)
function setAttractors(view) {
  if (view.arrangement) {
    view.graph.setPointAttractors(view.arrangement.attractors);
    view.attracting = true;
  } else if (view.attracting) {
    view.graph.setPointAttractors(new Float32Array(2 * view.points.length).fill(NaN));
    view.attracting = false;
  }
}

// The layout mode changed (#574). Arranged by size, every node that isn't pinned starts again in
// its component's place, so the arrangement shows at once, even with reduced motion (where the
// layout is held still after a moment); the forces then lay out each component on its own. Back
// to the force layout, the nodes stay where they are and the forces take over.
function rearrange(view) {
  if (!view.graph || view.hidden) {
    view.stale = true;
    return;
  }
  if (!view.points.length) return;
  const pairs = new Float32Array(view.links.length * 2);
  view.links.forEach((l, i) => {
    pairs[2 * i] = view.pointIndex.get(l.source);
    pairs[2 * i + 1] = view.pointIndex.get(l.target);
  });
  view.arrangement = byComponents(view) ? arrangeComponents(view.points.length, pairs, linkDistance(view)) : null;
  let pos = null;
  if (view.arrangement) {
    syncPositions(view);
    const starts = view.arrangement.starts;
    pos = new Float32Array(2 * view.points.length);
    view.points.forEach((d, i) => {
      const keep = d.fixed && typeof d.fx === 'number';
      pos[2 * i] = keep ? d.fx : starts[2 * i];
      pos[2 * i + 1] = keep ? d.fy : starts[2 * i + 1];
      if (!keep) {
        d.x = pos[2 * i];
        d.y = pos[2 * i + 1];
      }
    });
    view.graph.setPointPositions(pos);
    view.snapPositions = true;
    view.autoFit = true;
  }
  setAttractors(view);
  view.graph.setConfigPartial(physics(view));
  refresh(view).then(() => {
    if (!view.graph) return;
    startLayout(view, 0.3);
    if (pos) fit(view, app.MT.reducedMotion() ? 0 : 500, pos);
  });
}

// Fits the network to the view, leaving the docked tables at the right
// their room: a point as far right as they reach widens what's fitted
// (fitSoon doesn't wait for the GPU to read the places, #415)
function fitSoon(view, duration) {
  const graph = view.graph;
  if (!graph || !view.points.length) return;
  view.positions.read().then(p => { if (view.graph === graph && p.length) fit(view, duration, p); });
}

function fit(view, duration = 750, p = view.positions.get(), padding = 0.05) {
  if (!view.graph || !view.points.length) return;
  view.lastFit = Date.now();
  const positions = Array.from(p);
  const room = app.MT.dockRoom(view.root), width = view.root.clientWidth;
  if (room && width > 2 * room) {
    let min = Infinity, max = -Infinity;
    for (let i = 0; i < positions.length; i += 2) {
      if (positions[i] < min) min = positions[i];
      if (positions[i] > max) max = positions[i];
    }
    positions.push(max + (max - min) * room / (width - room), positions[1]);
  }
  view.graph.fitViewByPointPositions(positions, duration, padding);
}

// Selection, the node menu and pins ---------------------------------------------------

// Clicking a node selects it alone (with Ctrl, adds or removes it)
function clickHandler(view, index, position, event) {
  const n = view.points[index];
  if (!n || pickClick(view, index)) return;
  const node = app.MT.nodeById(n._id);
  if (!node) return;
  app.MT.clickSelect(node, !!(event && event.ctrlKey));
  // The keyboard carries on from the node clicked
  view.focused = index;
  view.focusId = n._id;
  view.walk = null;
  updateTracking(view);
  view.events.emit('node-selection-change', 'network');
}

// What the controls and the settings wiring need of the view, given to them rather than imported (#614)
const controlOps = () => ({ app, rearrange, tooltipVariables, showPinned, pinAll, fit, fitSoon, buildExportSVG, exportGraphML, redrawLabels, redrawNodes, showSymbolTable, reheat,
  updateArrows, updateLinkColor, showDashTable, drawOverlays, setLinkOpacity, scaleLinkWidth, regroup, showPolygonTable, setBackground, updateNodeColors, updateSelection, renderSoon });
const bindControls = view => bindIn(view, controlOps());
const subscribeSettings = (view, floaters) => subscribeIn(view, floaters, controlOps());

// What the keyboard needs of the view, given to it rather than imported (#614)
const bindKeyboard = view => bindKeys(view, { app, clickHandler, togglePin, showContextMenu, hideContextMenu, updateTracking, drawOverlays, tooltipVariables });

// What the overlays need of the view, given to them rather than imported (#614)
const overlayOps = () => ({ app, zoomScale, ringed, halo });
const drawOverlays = view => drawIn(view, overlayOps());
const labelPositions = view => labelsIn(view, overlayOps());

// What the legend tables need of the view, given to them rather than imported (#614)
const legendOps = () => ({ app, DASH_ATTRIBUTES, redrawNodes, drawOverlays, dashStyles });
const showSymbolTable = view => buildSymbolTable(view, legendOps());
const showDashTable = view => buildDashTable(view, legendOps());
const showPolygonTable = view => buildPolygonTable(view, legendOps());

// What the exports need of the view, given to them rather than imported (#614)
const exportOps = () => ({ app, DASH_ATTRIBUTES, syncPositions, zoomScale, linkWidths, dashStyles, linkColor, linkPattern, nodeAreas, nodeColor, nodeSymbol, labelPositions });
const buildExportSVG = view => buildSVG(view, exportOps());
const exportGraphML = (view, name) => buildGraphMLFile(view, name, exportOps());

// What the node menu needs of the view, given to it rather than imported (#614)
const menuOps = () => ({ MT: app.MT, hideTooltip, togglePin });
const showContextMenu = (view, index, position, event) => openContextMenu(view, index, position, event, menuOps());
const bindContextMenu = view => bindMenu(view, menuOps());

function togglePin(view, d) {
  if (d.fixed) {
    d.fx = null;
    d.fy = null;
    d.fixed = false;
    updatePins(view);
    refresh(view).then(() => reheat(view));
  } else {
    syncPositions(view);
    d.fx = d.x;
    d.fy = d.y;
    d.fixed = true;
    updatePins(view);
    refresh(view);
  }
}

function pinAll(view) {
  syncPositions(view);
  if (app.session.network.allPinned) {
    view.points.forEach(d => {
      delete d.fx;
      delete d.fy;
      d.fixed = false;
    });
    updatePins(view);
    refresh(view).then(() => reheat(view));
  } else {
    view.points.forEach(d => {
      d.fx = d.x;
      d.fy = d.y;
      d.fixed = true;
    });
    updatePins(view);
    refresh(view);
  }
  app.session.network.allPinned = !app.session.network.allPinned;
  showPinned(view);
}

// The pin button shows whether everything is pinned, however that changed
// (a click, the timeline, or an agent's network_control) (#326)
function showPinned(view) {
  const button = view.$('.pin-button');
  button.classList.toggle('active', !!app.session.network.allPinned);
  button.setAttribute('aria-pressed', !!app.session.network.allPinned);
}

function updatePins(view) {
  if (!view.graph) return;
  const pinned = [];
  view.points.forEach((d, i) => { if (d.fixed) pinned.push(i); });
  view.graph.setPinnedPoints(pinned.length ? pinned : null);
}

// Labels and polygon groups (the styling is in network/styling.js, #614) ----

function redrawLabels(view) {
  updateTracking(view);
  drawOverlays(view);
}

// Polygons group points by the foci variable (groups of 3 or more). The
// gather force pulls each group together with cosmos.gl's cluster force.
function updateGroups(view) {
  if (!view.graph) return;
  view.groups = [];
  if (view.get('polygons-show')) {
    const foci = view.get('polygons-foci');
    const byKey = new Map();
    view.points.forEach((d, i) => {
      const key = '' + d[foci];
      d.foci = key;
      if (!byKey.has(key)) byKey.set(key, { key, values: [], indices: [] });
      byKey.get(key).values.push(d);
      byKey.get(key).indices.push(i);
    });
    view.groups = Array.from(byKey.values()).filter(group => group.values.length > 2);
    app.temp.polygonGroups = view.groups;
  } else {
    delete app.temp.polygonGroups;
  }
  const clusters = new Array(view.points.length).fill(undefined);
  if (view.get('polygons-show') && view.get('polygons-gather-force') > 0) {
    view.groups.forEach((group, c) => group.indices.forEach(i => { clusters[i] = c; }));
  }
  view.graph.setPointClusters(clusters);
  view.graph.setConfigPartial({ simulationCluster: physics(view).simulationCluster });
}

function regroup(view) {
  updateGroups(view);
  updateTracking(view);
  if (view.get('polygons-show') && view.get('polygons-color-show')) showPolygonTable(view);
  reheat(view);
  drawOverlays(view);
}

// Zoom ------------------------------------------------------------------------

// Screen pixels per unit of simulation space
const zoomScale = view => view.graph ? view.graph.spaceToScreenRadius(1) : 1;

// Overlay tracking (the overlays are in network/overlays.js) --------------

// Points whose positions the overlays need every frame (labels, polygons)
function updateTracking(view) {
  if (!view.graph) return;
  const needAll = view.get('polygons-show') || (view.get('node-label-variable') !== 'None' && view.points.length <= 2000);
  // (and the keyboard's, for its ring, and the search's, for its halo)
  const some = [view.focused, haloIndex(view), ...analysisPoints(view)].filter(i => i !== undefined);
  view.graph.trackPointPositionsByIndices(needAll ? view.points.map((d, i) => i) : some);
}

// Controls ----------------------------------------------------------------------

function setBackground(view) {
  paintBackground(view.container, view.get('background-color'));
  drawOverlays(view);
}

// Creates the graph once cosmos.gl has loaded, and publishes the handle that
// other code and tests use
function startGraph(view, handle) {
  /** @type {any} */ (self).cosmosLoading.then(() => {
    if (view.destroyed) return;
    createGraph(view);
    // For other code and tests: the live graph and what its indices mean
    handle.graph = view.graph;
    app.temp.network = handle;
    render(view);
    if (view.get('node-timeline-variable') !== 'None') view.onWindowResize();
    // (A running layout keeps itself in view)
    view.fitTimer = setTimeout(() => { if (view.graph && !view.graph.isSimulationRunning) fitSoon(view); }, 1200);
  }).catch(e => {
    console.error(e);
    app.MT.toast.error('The 2D network needs WebGL, which this browser could not start.');
  });
}

export function mount(root, ctx) {
  app = ctx;
  useInteraction({ app, zoomScale });
  useStyling({ app, refresh, rgba, diameter, showDashTable });
  const { settings, events } = ctx;
  // The network is drawn and laid out on the GPU by cosmos.gl
  // (vendor/cosmos.min.js, loaded the first time this view opens). Point i of
  // the graph is points[i] (= session.network.nodes) and link i is links[i].
  // Two 2D canvases sit under and over it: polygons and gridlines below, node
  // and link labels above.
  const view = createViewState(root, settings, events);
  // The view's own legends stack with the page's in its panel dock
  app.MT.panelDock(root).append(view.symbolWrapper, view.polygonWrapper, view.dashWrapper);
  loadCosmos();

  bindContextMenu(view);
  const unbindBrush = bindBrush(view);
  bindHover(view);
  const unbindKeyboard = bindKeyboard(view);
  const { floaters, stopTooltip } = bindControls(view);
  const unbindAnalysis = bindAnalysis(view, { app, rgba, updateNodeColors, updateLinkColor, updateTracking, drawOverlays });
  const unbindHalo = bindSearchHalo(view, { app, nodeColor, zoomScale, updateTracking, drawOverlays });
  const stop = subscribeSettings(view, floaters);
  showRows(view);
  setBackground(view);
  showSymbolTable(view);
  showDashTable(view);
  showPolygonTable(view);

  // Say why there is no link when every distance is above the threshold (#424)
  const noLinks = root.querySelector('.network-no-links');
  const treeButton = noLinks.querySelector('.network-no-links-tree');
  const showNoLinks = () => {
    const text = app.MT.noLinkNote();
    noLinks.hidden = !text;
    noLinks.querySelector('.network-no-links-text').textContent = text;
    treeButton.hidden = !(app.session.files.length === 1 && app.session.files[0].format === 'newick');
  };
  const openTree = () => app.MT.launchView('phylogenetic_tree');
  treeButton.addEventListener('click', openTree);
  const stopNoLinks = ['link-visibility-change', 'node-visibility-change', 'session-loaded'].map(type => events.on(type, showNoLinks));
  const stopThreshold = settings.subscribe(['link-threshold', 'link-sort-variable'], showNoLinks);
  showNoLinks();

  const handle = {
    graph: null,
    get points() { return view.points; },
    get links() { return view.links; },
    get paused() { return view.hidden; },
    get focused() { return view.focused; },
    // The search's node and whether its halo pulses (for tests, #575)
    get halo() { return { id: view.haloId, index: haloIndex(view), animating: view.haloAnimating, colors: (halo(view) || {}).colors }; },
    // The path tools' result, for tests (#589): its kind, ends, path and distances by node ID
    get analysis() {
      const a = view.analysis, r = analysisResult(view);
      if (!a || !r) return { picking: view.pathFrom };
      return r.onPath ? { kind: a.kind, from: a.from, to: a.to, found: r.found, links: r.links, distance: r.distance, ties: r.ties, path: r.path.map(i => view.points[i]._id) }
        : { kind: a.kind, from: a.from, max: r.max, reached: r.reached, away: Object.fromEntries(view.points.map((d, i) => [d._id, r.dist[i]])) };
    },
    // Whether a drag keeps the layout warm (for tests, #556)
    get dragging() { return view.dragging; },
    // The clusters-by-size arrangement, when it's on (for tests, #574)
    get arrangement() { return view.arrangement; },
    focus: i => focusPoint(view, i),
    drawn: view.drawn,
    render: () => render(view),
    fit: duration => fit(view, duration),
    pinAll: () => pinAll(view),
    syncPositions: () => syncPositions(view),
    // The positions now (read back from the GPU only when they've changed)
    positions: () => view.positions.get(),
    // How many times they've been read back synchronously (for tests)
    get readbacks() { return view.positions ? view.positions.reads : 0; },
    contextMenu: (i, e) => showContextMenu(view, i, null, e)
  };
  startGraph(view, handle);

  return {
    // The page's floating panels this view shows (see MT.placePanels)
    panels: ['link-colors', 'node-colors'],
    resize: () => drawOverlays(view),
    show: () => showView(view),
    hide: () => hideView(view),
    destroy() {
      view.destroyed = true;
      stopNoLinks.forEach(off => off());
      stopThreshold();
      treeButton.removeEventListener('click', openTree);
      stop.forEach(fn => fn());
      unbindBrush();
      window.removeEventListener('resize', view.onWindowResize);
      clearTimeout(view.resizeTimer);
      // (Both check for the graph, but a closed view leaves no timer behind (#418))
      clearTimeout(view.calmTimer);
      clearTimeout(view.fitTimer);
      unbindKeyboard();
      unbindHalo();
      unbindAnalysis();
      stopTooltip();
      hideTooltip(view);
      if (view.graph) view.graph.destroy();
      view.graph = null;
      if (app.temp.network === handle) delete app.temp.network;
    }
  };
}
