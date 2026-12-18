// @ts-check
// The network view's node and link styling: the shape, size, color, dash pattern and width of each
// point and link, and the cosmos.gl calls that apply them. Split out of components/network.js
// (#614). The colours drawn give way to the path tools' while one is on (network/analysis.js, #589),
// without changing the colour settings. The view imports this; this never imports the view. What it needs of the view comes in
// as `ops` to useStyling (app, refresh, rgba, diameter, showDashTable), kept in `host` as the
// view's own `app` is, because the view runs from one mount at a time.

import { analysisLinkColor, analysisPointColor } from './analysis.js';

const isNumber = a => typeof a === 'number';
// The stroke patterns a link can take, in the order a dash variable's values
// get them. cosmos.gl draws each by its LinkStyle; the legend and the export
// draw the same patterns with these attributes.
const LINK_PATTERNS = ['Solid', 'Dashed', 'Dotted'];
/** @type {any} */
let host;

export function useStyling(ops) {
  host = ops;
}

export function nodeSymbol(view, d) {
  const symbolVariable = view.get('node-symbol-variable');
  return symbolVariable !== 'None' ? host.app.temp.style.nodeSymbolMap(d[symbolVariable]) : view.get('node-symbol');
}

// The d3 symbol area of each point, as the SVG view drew it
export function nodeAreas(view) {
  const defaultSize = view.get('node-radius');
  const sizeVariable = view.get('node-radius-variable');
  if (sizeVariable === 'None') return view.points.map(() => defaultSize);
  const nodes = view.get('node-timeline-variable') === 'None' ? view.points : host.app.session.network.timelineNodes;
  let min = Number.MAX_VALUE, max = Number.MIN_VALUE;
  nodes.forEach(d => {
    const size = d[sizeVariable];
    if (typeof size === 'undefined') return;
    if (size < min) min = size;
    if (size > max) max = size;
  });
  const med = (max - min) / 2;
  const scale = d3.scaleLinear().domain([min, max]).range([view.get('node-radius-min'), view.get('node-radius-max')]);
  return view.points.map(d => {
    let size = d[sizeVariable];
    if (!isNumber(size)) size = med;
    return scale(size);
  });
}

export function redrawNodes(view) {
  if (!view.graph) return;
  const areas = nodeAreas(view);
  view.diameters = Float32Array.from(areas, host.diameter);
  view.maxDiameter = view.diameters.reduce((a, b) => Math.max(a, b), 0);
  view.graph.setPointShapes(Float32Array.from(view.points, d => view.shapeOf(nodeSymbol(view, d))));
  view.graph.setPointSizes(view.diameters);
  host.refresh(view);
}

export function nodeColor(view, d) {
  const variable = view.get('node-color-variable');
  if (variable === 'None') return host.rgba(view.get('node-color'), 1);
  return host.rgba(host.app.temp.style.nodeColorMap(d[variable]), host.app.temp.style.nodeAlphaMap(d[variable]));
}

export function updateNodeColors(view) {
  if (!view.graph) return;
  const colors = new Float32Array(view.points.length * 4);
  view.points.forEach((d, i) => colors.set(analysisPointColor(view, i, nodeColor(view, d)), 4 * i));
  view.graph.setPointColors(colors);
  updateSelection(view);
}

export function updateSelection(view) {
  if (!view.graph) return;
  const selected = new Set(host.app.session.data.nodes.filter(d => d.selected).map(d => d._id));
  view.points.forEach(d => { d.selected = selected.has(d._id); });
  const outlined = [];
  view.points.forEach((d, i) => { if (d.selected) outlined.push(i); });
  view.graph.setConfigPartial({ outlinedPointIndices: outlined.length ? outlined : undefined });
  host.refresh(view);
}

export function updateArrows(view) {
  if (!view.graph) return;
  view.graph.setLinkArrows(new Array(view.links.length).fill(!!view.get('link-directed')));
  host.refresh(view);
}

// A link's color; links with several origins are dashed and colored by
// their first origin.
export function linkColor(view, l) {
  const variable = view.get('link-color-variable');
  if (variable === 'None') return host.rgba(view.get('link-color'), 1);
  const v = host.app.MT.linkColorValue(l, variable);
  return host.rgba(host.app.temp.style.linkColorMap(v), host.app.temp.style.linkAlphaMap(v));
}

// The dash variable's values, in order, each with its pattern. The patterns
// are handed out in turn, so past three values they repeat, and the colors
// still tell those values apart.
export function dashStyles(view) {
  const variable = view.get('link-dash-variable');
  if (variable === 'None') return null;
  const values = [...new Set(view.links.map(l => String(host.app.MT.linkColorValue(l, variable))))]
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return { variable, values, patterns: new Map(values.map((v, i) => [v, LINK_PATTERNS[i % LINK_PATTERNS.length]])) };
}

// A link's pattern: by the dash variable when there is one, else dashed when
// it has several origins and is colored by file (as it always was)
export function linkPattern(view, l, dash) {
  if (dash) return dash.patterns.get(String(host.app.MT.linkColorValue(l, dash.variable)));
  return view.get('link-color-variable') !== 'None' && l.origin.length > 1 ? 'Dashed' : 'Solid';
}

export function updateLinkColor(view) {
  if (view.graph) {
    const colors = new Float32Array(view.links.length * 4), styles = new Float32Array(view.links.length);
    const dash = dashStyles(view);
    view.links.forEach((l, i) => {
      colors.set(analysisLinkColor(view, i, linkColor(view, l)), 4 * i);
      styles[i] = Cosmos.LinkStyle[linkPattern(view, l, dash)];
    });
    view.graph.setLinkColors(colors);
    view.graph.setLinkStyles(styles);
    host.refresh(view);
  }
  host.showDashTable(view);
}

export function setLinkOpacity(view) {
  if (view.graph) view.graph.setConfigPartial({ linkOpacity: 1 - view.get('link-opacity') });
  host.refresh(view);
}

export function linkWidths(view) {
  const scalar = view.get('link-width');
  const variable = view.get('link-width-variable');
  if (variable === 'None') return view.links.map(() => scalar);
  let max = -Infinity, min = Infinity;
  for (const link of view.links) {
    const l = link[variable];
    if (!isNumber(l)) return null;
    if (l > max) max = l;
    if (l < min) min = l;
  }
  const mid = (max - min) / 2 + min;
  const scale = d3.scaleLinear().domain([min, max]).range([view.get('link-width-min'), view.get('link-width-max')]);
  return view.links.map(d => scale(isNumber(d[variable]) ? d[variable] : mid));
}

export function scaleLinkWidth(view) {
  if (!view.graph) return;
  const widths = linkWidths(view);
  if (!widths) return;
  view.graph.setLinkWidths(Float32Array.from(widths));
  host.refresh(view);
}
