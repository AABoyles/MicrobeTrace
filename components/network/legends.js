// @ts-check
// The network view's legend tables: node shapes, link dashes and polygon colors, each a floating
// table where values can be renamed and shapes or colors changed. Split out of components/network.js
// (#614). The view imports this; this never imports the view, so what it needs of the view comes in
// as `ops`: its `app` (ctx: MT, session, temp), DASH_ATTRIBUTES, redrawNodes, drawOverlays and dashStyles.

import * as intl from '../../src/format.js';
import { html } from '../../src/trusted.js';

// Shapes by a node variable: the symbol for each value, listed in a table
// where each can be changed
export function showSymbolTable(view, ops) {
  const variable = view.get('node-symbol-variable');
  if (!variable || variable === 'None') {
    ops.app.temp.style.nodeSymbolMap = () => view.get('node-symbol');
    view.symbolWrapper.hidden = true;
    view.symbolTable.replaceChildren();
    ops.redrawNodes(view);
    return;
  }

  let nodeSymbols = ops.app.session.style.nodeSymbolsTable[variable] = ops.app.session.style.nodeSymbolsTable[variable] || [...ops.app.session.style.nodeSymbols];
  // Each visible value, the most common first
  const tally = nodes => {
    const aggregates = {}, values = [];
    let count = 0;
    nodes.forEach(d => {
      if (!d.visible) return;
      count++;
      const dv = d[variable];
      if (!(dv in aggregates)) {
        aggregates[dv] = 0;
        values.push(dv);
      }
      aggregates[dv]++;
    });
    values.sort((a, b) => aggregates[b] - aggregates[a]); //#297
    return { aggregates, values, count };
  };
  const repeat = (symbols, n) => {
    let out = [];
    while (out.length < n) out = out.concat(symbols);
    return out.length ? out : symbols;
  };
  const { aggregates, values, count } = tally(ops.app.session.data.nodes);
  if (values.length > nodeSymbols.length) nodeSymbols = repeat(nodeSymbols, values.length);

  if (view.get('node-timeline-variable') === 'None') {
    ops.app.session.style.nodeSymbolsTableKeys[variable] = values;
    ops.app.session.style.nodeSymbolsTable[variable] = nodeSymbols;
  } else {
    // During the timeline the shapes stay with the values they had when it
    // started (keys from the timeline's nodes, if the variable has none yet)
    if (!ops.app.session.style.nodeSymbolsTableKeys[variable]) {
      const timeline = tally(ops.app.session.network.timelineNodes);
      ops.app.session.style.nodeSymbolsTableKeys[variable] = timeline.values;
      ops.app.session.style.nodeSymbolsTable[variable] = repeat([...ops.app.session.style.nodeSymbols], timeline.values.length);
    }
    const keys = ops.app.session.style.nodeSymbolsTableKeys[variable];
    nodeSymbols = values.map(v => nodeSymbols[keys.findIndex(k => k === v)]);
  }

  ops.app.temp.style.nodeSymbolMap = d3.scaleOrdinal(nodeSymbols).domain(values);
  const title = ops.app.session.style.overwrite && ops.app.session.style.overwrite.nodeSymbolHeaderTitle ? ops.app.session.style.overwrite.nodeSymbolHeaderTitle : 'Node ' + ops.app.MT.titleize(variable);
  const counts = view.get('node-symbol-table-counts'), frequencies = view.get('node-symbol-table-frequencies');
  view.symbolTable.replaceChildren(html`<thead><tr><th scope="col" class="legend-mark"><span class="visually-hidden">Shape</span></th><th scope="col">Value</th></tr></thead><tbody></tbody>`);
  const symbolHeader = view.symbolTable.querySelector('tr');
  if (counts) symbolHeader.append(html`<th scope="col" class="legend-number">Count</th>`);
  if (frequencies) symbolHeader.append(html`<th scope="col" class="legend-number">Frequency</th>`);
  // (Each row's choices are the Shape setting's)
  const shapes = Array.from(view.$('[data-setting="node-symbol"]').options, option => ({ value: option.value, label: option.textContent.replace(/^.*\((.*)\)\s*$/, '$1').trim() }));
  const body = view.symbolTable.querySelector('tbody');
  values.forEach((v, i) => {
    const row = document.createElement('tr');
    const shape = row.appendChild(html`<td class="legend-mark"><button type="button" class="legend-shape" aria-haspopup="dialog"></button></td>`.firstElementChild).firstElementChild;
    const draw = () => shape.replaceChildren(ops.app.MT.shapeGlyph(ops.app.temp.style.nodeSymbolMap(v)));
    draw();
    row.append(html`<td data-value="${v}">${ops.app.MT.valueLabel(v)}</td>`);
    if (counts) row.append(html`<td class="legend-number">${aggregates[v]}</td>`);
    if (frequencies) row.append(html`<td class="legend-number">${intl.count((aggregates[v] / count))}</td>`);
    ops.app.MT.nameRow(row, ops.app.MT.valueLabel(v));
    shape.addEventListener('click', () => ops.app.MT.shapePopover(shape, {
      title: 'Shape for ' + row.querySelector('td[data-value]').textContent,
      shape: ops.app.temp.style.nodeSymbolMap(v),
      shapes,
      onShape: symbol => {
        nodeSymbols.splice(i, 1, symbol);
        ops.app.temp.style.nodeSymbolMap = d3.scaleOrdinal(nodeSymbols).domain(values);
        // During the timeline, the saved shapes change too
        if (view.get('node-timeline-variable') !== 'None') {
          const key = ops.app.session.style.nodeSymbolsTableKeys[variable].findIndex(k => k === v);
          ops.app.session.style.nodeSymbolsTable[variable].splice(key, 1, symbol);
        }
        draw();
        ops.redrawNodes(view);
      }
    }));
    // Double-click a value (or press F2 or Enter on it) to rename it here
    const name = /** @type {HTMLElement} */ (row.querySelector('td[data-value]'));
    ops.app.MT.renamable(name);
    name.addEventListener('focusout', () => {
      name.contentEditable = 'false';
      ops.app.MT.nameRow(row, name.textContent);
    });
    body.append(row);
  });
  ops.app.MT.legendHead(view.symbolWrapper, title, values.length);
  ops.app.MT.sortableLegend(body);
  view.symbolWrapper.hidden = !view.get('node-symbol-table-show');
  ops.redrawNodes(view);
}

// The dash legend: each value of the dash variable, with its line
export function showDashTable(view, ops) {
  const dash = ops.dashStyles(view);
  view.dashWrapper.hidden = !dash || !view.get('link-dash-table-show');
  if (!dash) {
    view.dashTable.replaceChildren();
    return;
  }
  view.dashTable.replaceChildren(html`<thead><tr><th scope="col" class="legend-mark legend-line"><span class="visually-hidden">Line</span></th><th scope="col">Value</th></tr></thead><tbody></tbody>`);
  view.dashTable.querySelector('tbody').append(...dash.values.map(v => {
    const row = html`<tr><td class="legend-mark legend-line"><svg width="40" height="10" aria-hidden="true"><line x1="0" y1="5" x2="40" y2="5" stroke="currentColor" stroke-width="2"/></svg></td><td data-value="${v}">${ops.app.MT.valueLabel(v)}</td></tr>`;
    const line = row.querySelector('line');
    Object.entries(ops.DASH_ATTRIBUTES[dash.patterns.get(v)] || {}).forEach(([name, value]) => line.setAttribute(name, value));
    return row;
  }));
  ops.app.MT.legendHead(view.dashWrapper, 'Link ' + ops.app.MT.titleize(dash.variable), dash.values.length);
}

// The polygon table's heading row: the swatches' column, then Value and Count, which sort
// it, and Frequency. Its title is in its header, where it can be renamed (#295).
function polygonTableHeader(view, header, counts, frequencies, ops) {
  // (Sorted by count and then by name, the name decides the order, so only its arrow shows)
  const byname = !!view.get('polygon-color-table-name-sort');
  // The column it's sorted by flips; the other sorts ascending
  const sortBy = (key, other) => () => {
    const sorted = (key === 'polygon-color-table-name-sort') === byname;
    view.settings.set(other, '');
    view.settings.set(key, sorted && view.get(key) === 'ASC' ? 'DESC' : 'ASC');
    showPolygonTable(view, ops);
  };
  header.append(html`<th scope="col" class="legend-mark"><span class="visually-hidden">Color</span></th>`);
  header.append(ops.app.MT.sortHeader('Value', view.get('polygon-color-table-name-sort'), sortBy('polygon-color-table-name-sort', 'polygon-color-table-counts-sort')));
  if (counts) header.append(ops.app.MT.sortHeader('Count', byname ? '' : view.get('polygon-color-table-counts-sort'), sortBy('polygon-color-table-counts-sort', 'polygon-color-table-name-sort')));
  if (frequencies) header.append(html`<th scope="col" class="legend-number">Frequency</th>`);
}

// The polygon table's title: the grouping variable's name, or the one it was renamed to
function polygonTableTitle(view, ops) {
  const foci = view.get('polygons-foci');
  return ops.app.session.style.overwrite && ops.app.session.style.overwrite.polygonColorHeaderVariable == foci ? ops.app.session.style.overwrite.polygonColorHeaderTitle : 'Polygon ' + ops.app.MT.titleize(foci); // eslint-disable-line eqeqeq -- variable names may come from a saved session, where they may be stored as numbers
}

// The groups, sorted by their counts in aggregates and then by name, as the
// table's settings say
function sortedPolygonValues(view, aggregates) {
  const values = Object.keys(aggregates);
  if (view.get('polygon-color-table-counts-sort') === 'ASC') values.sort((a, b) => aggregates[a] - aggregates[b]);
  else if (view.get('polygon-color-table-counts-sort') === 'DESC') values.sort((a, b) => aggregates[b] - aggregates[a]);
  if (view.get('polygon-color-table-name-sort') === 'ASC') values.sort((a, b) => Number(a) - Number(b));
  else if (view.get('polygon-color-table-name-sort') === 'DESC') values.sort((a, b) => Number(b) - Number(a));
  return values;
}

// The polygon table's row for the ith of values: its swatch (which sets its color and
// transparency), name, count and frequency; the name can be changed too
function polygonTableRow(view, values, i, ops, { aggregates, total, counts, frequencies, remap }) {
  const value = values[i];
  ops.app.session.style.polygonColors.splice(i, 1, ops.app.temp.style.polygonColorMap(value));
  ops.app.session.style.polygonAlphas.splice(i, 1, ops.app.temp.style.polygonAlphaMap(value));
  const row = document.createElement('tr');
  const mark = row.appendChild(document.createElement('td'));
  mark.className = 'legend-mark';
  mark.append(ops.app.MT.legendSwatch({
    value: ops.app.session.style.polygonValueNames[value] || ops.app.MT.valueLabel(value),
    color: () => ops.app.temp.style.polygonColorMap(value),
    alpha: () => ops.app.temp.style.polygonAlphaMap(value),
    palette: () => ops.app.MT.COLOR_BLIND_SAFE,
    onColor: color => {
      ops.app.session.style.polygonColors.splice(i, 1, color);
      remap();
      ops.drawOverlays(view);
    },
    onAlpha: alpha => {
      ops.app.session.style.polygonAlphas.splice(i, 1, alpha);
      remap();
      ops.drawOverlays(view);
    }
  }));
  row.append(html`<td data-value="${value}">${ops.app.session.style.polygonValueNames[value] || ops.app.MT.valueLabel(value)}</td>`);
  if (counts) row.append(html`<td class="legend-number">${aggregates[value]}</td>`);
  if (frequencies) row.append(html`<td class="legend-number">${intl.count((aggregates[value] / total))}</td>`);
  ops.app.MT.nameRow(row, ops.app.session.style.polygonValueNames[value] || ops.app.MT.valueLabel(value));
  // Double-click a value (or press F2 or Enter on it) to rename it
  const name = /** @type {HTMLElement} */ (row.querySelector('td[data-value]'));
  ops.app.MT.renamable(name);
  name.addEventListener('focusout', () => {
    name.contentEditable = 'false';
    ops.app.session.style.polygonValueNames[value] = name.textContent;
    ops.app.MT.nameRow(row, name.textContent);
  });
  return row;
}

// Polygon colors by group, listed in a table where each can be changed
export function showPolygonTable(view, ops) {
  if (!view.get('polygons-show') || !view.get('polygons-color-show')) {
    view.polygonTable.replaceChildren();
    view.polygonWrapper.hidden = true;
    return;
  }
  const counts = view.get('polygon-color-table-counts'), frequencies = view.get('polygon-color-table-frequencies');
  view.polygonTable.replaceChildren(html`<thead><tr></tr></thead><tbody></tbody>`);
  polygonTableHeader(view, view.polygonTable.querySelector('tr'), counts, frequencies, ops);

  if (!ops.app.session.style.polygonValueNames) ops.app.session.style.polygonValueNames = {};
  const aggregates = ops.app.MT.createPolygonColorMap();
  const values = sortedPolygonValues(view, aggregates);
  const total = values.reduce((sum, v) => sum + aggregates[v], 0);
  const remap = () => {
    ops.app.temp.style.polygonColorMap = d3.scaleOrdinal(ops.app.session.style.polygonColors).domain(values);
    ops.app.temp.style.polygonAlphaMap = d3.scaleOrdinal(ops.app.session.style.polygonAlphas).domain(values);
  };
  const body = view.polygonTable.querySelector('tbody');
  values.forEach((value, i) => {
    body.append(polygonTableRow(view, values, i, ops, { aggregates, total, counts, frequencies, remap }));
  });
  remap();
  ops.app.MT.legendHead(view.polygonWrapper, polygonTableTitle(view, ops), values.length);
  ops.app.MT.sortableLegend(body);
  view.polygonWrapper.hidden = !view.get('polygon-color-table-show');
  ops.drawOverlays(view);
}
