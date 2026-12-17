// @ts-check
// The network view's exports: the image (an SVG copy of what is on screen) and GraphML.
// Split out of components/network.js (#614). The view imports this; this never imports the view,
// so what it needs of the view comes in as `ops`: the view's `app` (ctx: MT, session, temp), its
// DASH_ATTRIBUTES, and the functions that read positions, colors and sizes off the view.

import * as intl from '../../src/format.js';
import { plural } from '../../src/format.js';

const isNumber = a => typeof a === 'number';

// An SVG copy of what's on screen, with real d3 symbols and the selected nodes' outlines,
// the color legends and the network summary, for export.
export function buildExportSVG(view, ops) {
  ops.syncPositions(view);
  const width = view.container.clientWidth, height = view.container.clientHeight, k = ops.zoomScale(view);
  const svgNode = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const svg = d3.select(svgNode)
    .attr('xmlns', 'http://www.w3.org/2000/svg')
    .attr('width', width)
    .attr('height', height);
  // Off screen while it's being saved (the SVG itself must stay unstyled,
  // since its computed styles are copied into the file)
  const wrapper = document.createElement('div');
  wrapper.style.cssText = 'position: absolute; left: -100000px; top: 0;';
  wrapper.appendChild(svgNode);
  view.container.appendChild(wrapper);
  svg.append('rect').attr('width', width).attr('height', height).attr('fill', view.get('background-color'));
  const screen = view.points.map(d => view.graph.spaceToScreenPosition([d.x, d.y]));

  svg.append('defs').append('marker')
    .attr('id', 'export-end-arrow')
    .attr('viewBox', '0 0 10 10')
    .attr('refX', 20)
    .attr('refY', 5)
    .attr('markerWidth', 4)
    .attr('markerHeight', 4)
    .attr('orient', 'auto')
    .append('path')
    .attr('d', 'M0,0 L0,10 L10,5 z');

  exportPolygons(view, svg, screen, k, ops);
  exportLinks(view, svg, screen, k, ops);
  exportNodes(view, svg, screen, k, ops);
  exportLabels(view, svg, ops);
  const [nodeLegend, linkLegend] = exportLegends(view, svgNode, ops);
  const stats = exportStatistics(view, svg, ops);
  view.exportExtras = [wrapper, nodeLegend, linkLegend, stats].filter(Boolean);
  return svgNode;
}

function exportPolygons(view, svg, screen, k, ops) {
  if (!view.get('polygons-show')) return;
  const polygons = svg.append('g').attr('class', 'clusters');
  view.groups.forEach(group => {
    const hull = d3.polygonHull(group.indices.map(i => screen[i]));
    if (!hull) return;
    const fill = view.get('polygons-color-show') ? ops.app.temp.style.polygonColorMap(group.key) : view.get('polygon-color');
    const opacity = view.get('polygons-color-show') ? ops.app.temp.style.polygonAlphaMap(group.key) : 0.4;
    polygons.append('path')
      .attr('d', 'M' + hull.join('L') + 'Z')
      .style('fill', fill).style('stroke', fill)
      .style('stroke-width', 40 * k).style('stroke-linejoin', 'round')
      .style('opacity', opacity);
  });
}

function exportLinks(view, svg, screen, k, ops) {
  const widths = ops.linkWidths(view) || view.links.map(() => view.get('link-width'));
  const linkOpacity = 1 - view.get('link-opacity');
  const linkGroup = svg.append('g').attr('class', 'links');
  const dash = ops.dashStyles(view);
  view.links.forEach((l, i) => {
    const a = screen[view.pointIndex.get(l.source)], b = screen[view.pointIndex.get(l.target)];
    const [r, g, bl, alpha] = ops.linkColor(view, l);
    const line = linkGroup.append('line')
      .attr('x1', a[0]).attr('y1', a[1]).attr('x2', b[0]).attr('y2', b[1])
      .attr('stroke', d3.rgb(r * 255, g * 255, bl * 255).toString())
      .attr('opacity', alpha * linkOpacity)
      .attr('stroke-width', widths[i] * k);
    Object.entries(ops.DASH_ATTRIBUTES[ops.linkPattern(view, l, dash)] || {}).forEach(([name, value]) => line.attr(name, value));
    if (view.get('link-directed')) line.attr('marker-end', 'url(#export-end-arrow)');
  });
}

function exportNodes(view, svg, screen, k, ops) {
  const areas = ops.nodeAreas(view);
  const nodeGroup = svg.append('g').attr('class', 'nodes');
  view.points.forEach((d, i) => {
    const [r, g, b, alpha] = ops.nodeColor(view, d);
    nodeGroup.append('path')
      .attr('d', d3.symbol().size(areas[i] * k * k).type(d3[ops.nodeSymbol(view, d)] || d3.symbolCircle)())
      .attr('transform', `translate(${screen[i][0]}, ${screen[i][1]})`)
      .attr('fill', d3.rgb(r * 255, g * 255, b * 255).toString())
      .attr('opacity', alpha)
      // Only the selected nodes have an outline, as on screen (#544)
      .attr('stroke', d.selected ? '#ff8300' : 'none')
      .attr('stroke-width', d.selected ? 4 : 0);
  });
}

function exportLabels(view, svg, ops) {
  ops.labelPositions(view).forEach(({ text, x, y, anchor, size }) => {
    svg.append('text').attr('x', x).attr('y', y).attr('text-anchor', anchor)
      .style('font-size', size + 'px').style('font-family', 'sans-serif').text(text);
  });
}

// Whether a floating panel is on screen: one with no colour variable, or that the user hid, has
// display: none and an empty box, and would be exported as an empty table at a stray place (#387)
const shown = element => !!element && element.getClientRects().length > 0;

// The color legends, as their tables show them, or null for one that isn't shown (#387)
function exportLegends(view, svgNode, ops) {
  const legend = (kind, aggregates, total) => {
    const wrapper = document.getElementById(kind + '-color-table-wrapper');
    const variable = view.get(kind + '-color-variable');
    if (variable === 'None' || !shown(wrapper)) return null;
    const columns = [(kind === 'node' ? 'Node ' : 'Link ') + ops.app.MT.titleize(variable)];
    if (view.get(kind + '-color-table-counts')) columns.push('Count');
    if (view.get(kind + '-color-table-frequencies')) columns.push('Frequency');
    columns.push('Color');
    const names = ops.app.session.style[kind + 'ValueNames'], colorMap = ops.app.temp.style[kind + 'ColorMap'];
    const data = Object.keys(aggregates).map(value => ({
      [kind === 'node' ? 'Node' : 'Link']: names[value] ? names[value] : ops.app.MT.valueLabel(value),
      Count: view.get(kind + '-color-table-counts') ? aggregates[value] : undefined,
      Frequency: view.get(kind + '-color-table-frequencies') ? intl.count((aggregates[value] / total)) : undefined,
      Color: { swatch: colorMap(value) }
    }));
    return ops.app.MT.tabulate(data, columns, wrapper, svgNode, view.container);
  };
  return [legend('node', ops.app.MT.createNodeColorMap(), ops.app.MT.getVisibleNodes().length), legend('link', ops.app.MT.createLinkColorMap(), ops.app.MT.getVisibleLinks().length)];
}

// The network summary, as one line of text along the bottom of the image, or null when it isn't
// shown. It is a line along the bottom of the page now, under every view, rather than a box over
// the network (#529), and its words are written as text, never as markup (#388).
function exportStatistics(view, svg, ops) {
  const summary = document.getElementById('network-statistics');
  if (!shown(summary)) return null;
  const text = ops.app.MT.networkSummaryText();
  return svg.append('text').attr('class', 'network-summary')
    .attr('x', 8).attr('y', view.container.clientHeight - 8)
    .attr('fill', view.get('background-color-contrast'))
    .style('font-size', '12px').style('font-family', 'sans-serif')
    .text(text).node();
}

// Saves the visible network as GraphML and says what was written (#314). The layout is what the
// view shows: positions read back from the GPU, the color and the diameter in pixels.
// (The writer loads when the export runs, not with the view (Refs #421))
export async function exportGraphML(view, name, ops) {
  const { buildGraphML, prepareGraphML } = await import('../../src/formats/graphml.js');
  const checked = field => view.$(`[name="${field}"]`).checked;
  const nodes = ops.app.MT.getVisibleNodes(true);
  let layout = null;
  if (checked('export-graphml-layout') && view.graph) {
    ops.syncPositions(view);
    layout = new Map();
    nodes.forEach(d => {
      const i = view.pointIndex.get(d._id);
      const point = i === undefined ? undefined : view.points[i];
      if (!point || !isNumber(point.x)) return;
      const c = d3.rgb(...ops.nodeColor(view, point).slice(0, 3).map(v => v * 255));
      layout.set(String(d._id), { x: point.x, y: point.y, color: c.formatHex(), size: view.diameters[i] });
    });
  }
  const prepared = prepareGraphML({
    nodes, links: ops.app.MT.getVisibleLinks(),
    nodeFields: ops.app.session.data.nodeFields.filter(field => field !== 'index' && field !== 'visible'),
    linkFields: ops.app.session.data.linkFields,
    metric: view.get('default-distance-metric') ?? ops.app.session.style.widgets['default-distance-metric'],
    layout, sequences: checked('export-graphml-sequences')
  });
  const result = buildGraphML(prepared.nodes, prepared.links, prepared.nodeFields, prepared.linkFields, !!view.get('link-directed'));
  ops.app.MT.exportBlob(result.text, 'application/xml', name + '.graphml');
  ops.app.MT.toast.success('Saved ' + plural(result.nodes, 'node') + ' and ' + plural(result.links, 'link') + ' as GraphML.');
}
