// @ts-check
// The network view's two path tools (#589). Shortest path: pick two nodes and the path between them
// is drawn over the network, with its length in links and its summed distance (one path is shown
// when several tie, and the note says how many). Links away: every node is coloured by how many
// links it is from one node, with the nodes it can't reach greyed. Both are temporary: they change
// the colours drawn, never the colour settings, and a click on the background, Escape or the note's
// Clear button takes them away. The paths and distances come from src/network-algorithms.js, which
// the WebMCP shortest_path and get_neighbors tools use too.
//
// The view imports this; this never imports the view, so what it needs of the view comes in as
// `ops` to bindAnalysis (app, updateNodeColors, updateLinkColor, updateTracking, drawOverlays). The
// state is on the view: `pathFrom`, the node ID a shortest path is being picked from, and
// `analysis`, what is shown: { kind: 'path', from, to } or { kind: 'away', from }, by node ID, with
// what was worked out for the points and links drawn kept on it as `result`.

import { buildNetwork, bfsDistances, shortestPath } from '../../src/network-algorithms.js';
import { colorRamp } from '../../src/color-ramp.js';
import * as intl from '../../src/format.js';
import { plural } from '../../src/format.js';
import { announce } from './announce.js';

/** @type {any} */
let host;

// How much of its colour a node or link off the path keeps
export const DIMMED = 0.15;
// The colour of the nodes links away can't reach (as the ramp's missing values), and how much of it
const UNREACHED_ALPHA = 0.45;
// Past this many steps, the legend is a gradient rather than a swatch a step
const MOST_SWATCHES = 10;

// The network drawn, as the algorithms take it: point indexes, and link indexes into view.links
function networkOf(view) {
  return buildNetwork(view.points.length, view.links.keys(),
    e => view.pointIndex.get(view.links[e].source), e => view.pointIndex.get(view.links[e].target));
}

// A link's distance, by the variable links are sorted by (NaN when it has none, as the algorithms expect)
const weightOf = view => {
  const key = view.get('link-sort-variable');
  return e => {
    const v = view.links[e] && view.links[e][key];
    return typeof v === 'number' ? v : parseFloat(v);
  };
};

/**
 * What is shown, worked out for the points and links drawn now (again only when they change). When
 * a node it starts or ends at is no longer drawn, it is taken away and null returned.
 * @param {any} view
 */
export function analysisResult(view) {
  const a = view.analysis;
  if (!a) return null;
  if (a.result && a.result.points === view.points && a.result.links === view.links) return a.result;
  const s = view.pointIndex.get(a.from), t = a.kind === 'path' ? view.pointIndex.get(a.to) : s;
  if (s === undefined || t === undefined) {
    view.analysis = null;
    showNote(view);
    announce(view, (a.kind === 'path' ? 'The shortest path' : 'The links away colouring') + ' was cleared: a node it used is no longer shown.');
    return null;
  }
  const net = networkOf(view);
  /** @type {any} */
  const result = { points: view.points, links: view.links, from: s };
  if (a.kind === 'path') {
    const found = shortestPath(net, s, t, { weight: weightOf(view) });
    Object.assign(result, found, { to: t, onPath: new Set(found.path), linksOn: new Set(found.edges) });
  } else {
    const dist = bfsDistances(net, s);
    const max = dist.reduce((m, d) => Math.max(m, d), 0);
    Object.assign(result, { dist, max, reached: dist.reduce((c, d) => c + (d >= 0 ? 1 : 0), 0), ramp: colorRamp({ domain: [0, Math.max(1, max)] }) });
  }
  a.result = result;
  showNote(view);
  return result;
}

/**
 * A point's colour while a path tool is on ([r, g, b, a], 0 to 1), from its own colour; or its own
 * colour when none is.
 * @param {any} view
 * @param {number} i
 * @param {Float32Array | number[]} base
 */
export function analysisPointColor(view, i, base) {
  const r = analysisResult(view);
  if (!r) return base;
  if (r.onPath) return r.onPath.has(i) || !r.found ? base : [base[0], base[1], base[2], base[3] * DIMMED];
  const d = r.dist[i];
  return d < 0 ? host.rgba(r.ramp.missing, UNREACHED_ALPHA) : host.rgba(r.ramp(d), 1);
}

/**
 * A link's colour while a path tool is on, from its own: those off a shortest path are dimmed, and
 * links away dims those between unreached nodes.
 * @param {any} view
 * @param {number} e the link's index in view.links
 * @param {Float32Array | number[]} base
 */
export function analysisLinkColor(view, e, base) {
  const r = analysisResult(view);
  if (!r) return base;
  const on = r.onPath ? !r.found || r.linksOn.has(e) : r.dist[view.pointIndex.get(view.links[e].source)] >= 0;
  return on ? base : [base[0], base[1], base[2], base[3] * DIMMED];
}

// The points the overlay draws over: the path's, for its line and its ends' rings
export function analysisPoints(view) {
  const r = analysisResult(view);
  if (r && r.onPath && r.found) return r.path;
  if (r) return [r.from];
  const i = view.pathFrom == null ? undefined : view.pointIndex.get(view.pathFrom);
  return i === undefined ? [] : [i];
}

const format = v => intl.number(v, { maximumSignificantDigits: 4 });

// What the note says, which is also what a screen reader hears
function describeResult(view, a, r) {
  const ids = r.path ? r.path.map(i => view.points[i]._id) : [];
  if (a.kind === 'path') {
    if (!r.found) return `No path links ${a.from} and ${a.to}: they are not connected by the links shown.`;
    const distance = Number.isFinite(r.distance) ? `, summed ${host.app.MT.titleize(view.get('link-sort-variable'))} ${format(r.distance)}` : '';
    const ties = r.ties > 1 ? ` One of ${intl.count(r.ties)} paths as short is shown.` : '';
    return `Shortest path from ${a.from} to ${a.to}: ${plural(r.links, 'link')}${distance}. ${ids.join(', ')}.${ties}`;
  }
  const unreached = view.points.length - r.reached;
  return `Links away from ${a.from}: ${plural(r.reached - 1, 'node')} up to ${plural(r.max, 'link')} away` +
    (unreached ? `, ${plural(unreached, 'node')} not reachable.` : '.');
}

// A legend row: its colour's swatch and what it means. (Built as elements: the CSP allows no
// style attribute in markup.)
function row(color, alpha, text) {
  const item = document.createElement('li'), swatch = document.createElement('span');
  swatch.className = 'network-analysis-swatch';
  swatch.style.backgroundColor = color;
  swatch.style.opacity = String(alpha);
  item.append(swatch, text);
  return item;
}

// The legend of links away: a swatch a step while there are few, otherwise the ramp with its ticks
function legend(view, r) {
  const unreached = view.points.length - r.reached;
  const rows = [];
  if (r.max <= MOST_SWATCHES) {
    for (let d = 0; d <= r.max; d++) {
      rows.push(row(r.ramp(d), 1, d === 0 ? '0 (the node itself)' : plural(d, 'link')));
    }
  } else {
    const bar = document.createElement('li');
    bar.className = 'network-analysis-ramp';
    const gradient = document.createElement('span');
    gradient.className = 'network-analysis-gradient';
    gradient.style.backgroundImage = r.ramp.gradient();
    const ticks = document.createElement('span');
    ticks.className = 'network-analysis-ticks';
    ticks.append(...r.ramp.ticks().map(t => {
      const tick = document.createElement('span');
      tick.textContent = intl.count(t.value);
      tick.style.left = (t.position * 100) + '%';
      return tick;
    }));
    bar.append(gradient, ticks);
    rows.push(bar);
  }
  if (unreached) rows.push(row(r.ramp.missing, UNREACHED_ALPHA, 'Not reachable'));
  const list = document.createElement('ul');
  list.className = 'network-analysis-legend list-unstyled mb-1';
  list.setAttribute('aria-label', 'Links away');
  list.append(...rows);
  return list;
}

// The note under the network: what is shown, its legend, and its Clear button
function showNote(view) {
  const note = view.analysisNote;
  if (!note) return;
  const a = view.analysis, r = a && a.result;
  const text = note.querySelector('.network-analysis-text');
  if (a && r) text.textContent = describeResult(view, a, r);
  else if (view.pathFrom != null) text.textContent = `Shortest path from ${view.pathFrom}: now pick the node it goes to (click it, or choose Shortest Path to Here in its menu).`;
  else text.textContent = '';
  note.querySelector('.network-analysis-legend-box').replaceChildren(...(a && r && !r.onPath ? [legend(view, r)] : []));
  note.hidden = !text.textContent;
}

// Draws what is shown again: the colours and the overlay
function redraw(view) {
  host.updateNodeColors(view);
  host.updateLinkColor(view);
  host.updateTracking(view);
  host.drawOverlays(view);
  showNote(view);
}

// Brings the path into view (at once with reduced motion preferred), unless it is already
function showPath(view, r) {
  if (!view.graph || !r.found) return;
  view.autoFit = false;
  clearTimeout(view.fitTimer);
  view.graph.fitViewByPointIndices(r.path, host.app.MT.reducedMotion() ? 0 : 500, 0.2);
}

/**
 * Starts picking a shortest path from point i. (Picking from the same node again stops it.)
 * @param {any} view
 * @param {number} i
 */
export function startPath(view, i) {
  const d = view.points[i];
  if (!d) return;
  if (view.pathFrom === d._id) {
    view.pathFrom = null;
    redraw(view);
    announce(view, 'Shortest path cancelled.');
    return;
  }
  view.pathFrom = d._id;
  view.analysis = null;
  redraw(view);
  announce(view, `Shortest path from ${d._id}. Now pick the node it goes to: click it, or move to it and press S.`);
}

/**
 * Shows the shortest path from the node being picked from to point i
 * @param {any} view
 * @param {number} i
 */
export function finishPath(view, i) {
  const d = view.points[i];
  if (!d || view.pathFrom == null) return;
  if (view.pathFrom === d._id) return startPath(view, i);
  view.analysis = { kind: 'path', from: view.pathFrom, to: d._id };
  view.pathFrom = null;
  const r = analysisResult(view);
  redraw(view);
  if (!r) return;
  showPath(view, r);
  announce(view, describeResult(view, view.analysis, r));
}

/**
 * Colours every node by how many links it is from point i (again on the same node: clears it)
 * @param {any} view
 * @param {number} i
 */
export function showLinksAway(view, i) {
  const d = view.points[i];
  if (!d) return;
  if (view.analysis && view.analysis.kind === 'away' && view.analysis.from === d._id) {
    clearAnalysis(view);
    return;
  }
  view.pathFrom = null;
  view.analysis = { kind: 'away', from: d._id };
  const r = analysisResult(view);
  redraw(view);
  if (r) announce(view, describeResult(view, view.analysis, r));
}

/**
 * Takes away what is shown, or stops picking a path. Returns whether there was anything to clear.
 * @param {any} view
 */
export function clearAnalysis(view) {
  if (!view.analysis && view.pathFrom == null) return false;
  const was = view.analysis ? (view.analysis.kind === 'path' ? 'Shortest path cleared.' : 'Links away cleared.') : 'Shortest path cancelled.';
  view.analysis = null;
  view.pathFrom = null;
  redraw(view);
  announce(view, was);
  return true;
}

/**
 * A click on point i while a shortest path is being picked ends it there. Returns whether it did,
 * so the click doesn't also select.
 * @param {any} view
 * @param {number} i
 */
export function pickClick(view, i) {
  if (view.pathFrom == null || !view.points[i]) return false;
  finishPath(view, i);
  return true;
}

/**
 * Finds the note and wires its Clear button. Returns what unbinds it.
 * @param {any} view
 * @param {{ app: any, rgba: Function, updateNodeColors: Function, updateLinkColor: Function, updateTracking: Function, drawOverlays: Function }} ops
 */
export function bindAnalysis(view, ops) {
  host = ops;
  view.analysis = null;
  view.pathFrom = null;
  view.analysisNote = view.$('.network-analysis');
  const clear = () => {
    clearAnalysis(view);
    view.container.focus();
  };
  const button = view.analysisNote.querySelector('.network-analysis-clear');
  button.addEventListener('click', clear);
  return () => button.removeEventListener('click', clear);
}
