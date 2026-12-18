// @ts-check
// The network view's pointer interaction: the Ctrl + drag brush, node hover, and the node and link
// tooltips. Split out of components/network.js (#614). The view imports this; this never imports
// the view. What it needs of the view comes in as `ops` to useInteraction (app, zoomScale), kept
// in `host` as the view's own `app` is, because the view runs from one mount at a time.

import { html } from '../../src/trusted.js';

/** @type {any} */
let host;

export function useInteraction(ops) {
  host = ops;
}

// Ctrl + drag selects the nodes in a rectangle (toggling any already
// selected), as the SVG view's brush did. Returns what removes its window listeners.
export function bindBrush(view) {
  const brushPointer = e => { view.brushLayer.style.pointerEvents = e.ctrlKey ? 'all' : 'none'; };
  window.addEventListener('keydown', brushPointer);
  window.addEventListener('keyup', brushPointer);
  const brushPoint = e => {
    const box = view.container.getBoundingClientRect();
    return [e.clientX - box.left, e.clientY - box.top];
  };
  view.brushLayer.addEventListener('mousedown', e => {
    view.brushStart = brushPoint(e);
    view.brushRect.hidden = false;
    Object.assign(view.brushRect.style, { left: view.brushStart[0] + 'px', top: view.brushStart[1] + 'px', width: 0, height: 0 });
  });
  view.brushLayer.addEventListener('mousemove', e => {
    if (!view.brushStart) return;
    const [x, y] = brushPoint(e);
    Object.assign(view.brushRect.style, {
      left: Math.min(x, view.brushStart[0]) + 'px', top: Math.min(y, view.brushStart[1]) + 'px',
      width: Math.abs(x - view.brushStart[0]) + 'px', height: Math.abs(y - view.brushStart[1]) + 'px'
    });
  });
  const endBrush = e => {
    if (!view.brushStart || !view.graph) return;
    const [x, y] = brushPoint(e);
    const rect = [[Math.min(x, view.brushStart[0]), Math.min(y, view.brushStart[1])], [Math.max(x, view.brushStart[0]), Math.max(y, view.brushStart[1])]];
    view.brushStart = null;
    view.brushRect.hidden = true;
    if (rect[1][0] - rect[0][0] < 2 && rect[1][1] - rect[0][1] < 2) return;
    const inside = new Set(view.graph.findPointsInRect(rect).map(i => view.points[i]._id));
    host.app.session.data.nodes.forEach(d => {
      if (inside.has(d._id)) d.selected = !d.selected;
    });
    view.events.emit('node-selection-change', 'network');
  };
  view.brushLayer.addEventListener('mouseup', endBrush);
  view.brushLayer.addEventListener('mouseleave', endBrush);
  return () => {
    window.removeEventListener('keydown', brushPointer);
    window.removeEventListener('keyup', brushPointer);
  };
}

// Tooltips: a node's tooltip variables (a table when there are several),
// a link's tooltip variable
export function tooltipVariables(view) {
  return [].concat(view.get('node-tooltip-variable')).filter(v => v && v !== 'None');
}

function showNodeTooltip(view, index, position, event) {
  const d = view.points[index];
  if (!d) return;
  if (view.get('node-highlight')) highlightNeighbors(view, index);
  // With no tooltip variable chosen, the tooltip gives the value the node
  // is colored by, so a category is never told by its color alone
  let variables = tooltipVariables(view);
  if (!variables.length && view.get('node-color-variable') && view.get('node-color-variable') !== 'None') variables = [view.get('node-color-variable')];
  if (!variables.length) return;
  const content = variables.length === 1 ? String(d[variables[0]] ?? '') :
    html`<table><tbody>${variables.map(v => html`<tr><td>${host.app.MT.titleize(v)}</td><td>${d[v] ?? ''}</td></tr>`)}</tbody></table>`;
  host.app.MT.tooltip(content, event || view.mouse);
}

function highlightNeighbors(view, index) {
  view.graph.setConfigPartial({
    highlightedPointIndices: [index].concat(view.graph.getNeighboringPointIndices(index)),
    highlightedLinkIndices: view.graph.getConnectedLinkIndices(index)
  });
}

export function showLinkTooltip(view, index) {
  let v = view.get('link-tooltip-variable'); const d = view.links[index];
  if ((!v || v === 'None') && view.get('link-color-variable') && view.get('link-color-variable') !== 'None') v = view.get('link-color-variable');
  if (!v || v === 'None' || !d) return;
  host.app.MT.tooltip(String(d[v] ?? ''), view.mouse);
}

export function hideTooltip(view) {
  if (view.graph && view.get('node-highlight')) {
    view.graph.setConfigPartial({ highlightedPointIndices: undefined, highlightedLinkIndices: undefined });
  }
  host.app.MT.tooltip(null);
}

// Node hover is found here with cosmos.gl's synchronous point query: its own
// hover detection reads the GPU back asynchronously, and that read can stall
// once the layout stops moving.
export function bindHover(view) {
  view.container.addEventListener('mousemove', e => {
    view.mouse = { clientX: e.clientX, clientY: e.clientY, buttons: e.buttons };
    if (view.hoverQueued) return;
    view.hoverQueued = true;
    requestAnimationFrame(() => {
      view.hoverQueued = false;
      detectHover(view);
    });
  });
  view.container.addEventListener('mouseleave', () => setHovered(view, undefined));
}

function detectHover(view) {
  if (!view.graph || !view.points.length || view.brushStart || view.mouse.buttons) return;
  const box = view.container.getBoundingClientRect();
  const k = host.zoomScale(view);
  const x = view.mouse.clientX - box.left, y = view.mouse.clientY - box.top, r = Math.max(8, view.maxDiameter * k / 2);
  const hits = view.graph.findPointsInRect([[x - r, y - r], [x + r, y + r]]);
  let best, bestDistance = Infinity;
  if (hits.length) {
    const p = view.positions.get();
    hits.forEach(i => {
      const [sx, sy] = view.graph.spaceToScreenPosition([p[2 * i], p[2 * i + 1]]);
      const distance = Math.hypot(sx - x, sy - y);
      if (distance <= Math.max(4, view.diameters[i] * k / 2 + 2) && distance < bestDistance) {
        best = i;
        bestDistance = distance;
      }
    });
  }
  setHovered(view, best);
}

function setHovered(view, index) {
  if (index === view.hovered) return;
  if (view.hovered !== undefined) hideTooltip(view);
  view.hovered = index;
  if (!view.graph) return;
  view.graph.setConfigPartial({ focusedPointIndex: index });
  view.cosmosDiv.style.cursor = index === undefined ? '' : 'pointer';
  if (index !== undefined) showNodeTooltip(view, index, null, view.mouse);
}
