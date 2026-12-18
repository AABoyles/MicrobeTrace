// @ts-check
// The network view's overlays: the gridlines and polygons under the nodes, and the node and link
// labels, the search halo and the keyboard's focus ring over them, on two 2D canvases. Split out of
// components/network.js (#614). The view imports this; this never imports the view, so what it
// needs of the view comes in as `ops`: its `app` (ctx: temp), zoomScale, ringed and halo.

import { analysisResult } from './analysis.js';

const isNumber = a => typeof a === 'number';

// While the layout runs, the overlays (labels, polygons, the focus ring) are
// drawn where the GPU last said the points were, a frame or two behind, rather
// than waiting for it on every frame (#415)
const readOptions = view => view.graph && view.graph.isSimulationRunning ? { nonBlocking: true } : undefined;

function spacePosition(view, i, tracked) {
  const p = tracked.get(i);
  if (p) return p;
  return [view.points[i].x, view.points[i].y];
}

// Node labels to draw: every point while there are few, otherwise the
// evenly spaced sample of on-screen points cosmos.gl provides. Labels keep
// their size on screen as the view zooms (their place beside the node
// follows the node's size).
export function labelPositions(view, ops) {
  const labelVar = view.get('node-label-variable');
  if (!labelVar || labelVar === 'None' || !view.graph || !view.points.length) return [];
  const k = ops.zoomScale(view), size = view.get('node-label-size');
  const tracked = view.graph.getTrackedPointPositionsMap(readOptions(view));
  const sample = view.points.length <= 2000 ? null : view.graph.getSampledPointPositionsMap(readOptions(view));
  const indices = sample ? Array.from(sample.keys()) : view.points.map((d, i) => i);
  let anchor = 'start', dx = 8, dy = (size - 4 * k) / 2;
  switch (view.get('node-label-orientation')) {
    case 'Left': anchor = 'end'; dx = -8; break;
    case 'Top': anchor = 'middle'; dx = 0; dy = 4 * k - size; break;
    case 'Bottom': anchor = 'middle'; dx = 0; dy = size + 4 * k; break;
    case 'Middle': anchor = 'middle'; dx = 0; break;
  }
  return indices.map(i => {
    const [x, y] = view.graph.spaceToScreenPosition(sample ? sample.get(i) : spacePosition(view, i, tracked));
    return { text: view.points[i][labelVar], x: x + dx * k, y: y + dy, anchor, size };
  }).filter(l => l.text != null && l.text !== '');
}

export function drawOverlays(view, ops) {
  if (view.overlayQueued) return;
  view.overlayQueued = true;
  requestAnimationFrame(() => {
    view.overlayQueued = false;
    paintOverlays(view, ops);
  });
}

function sizeCanvas(view, canvas) {
  const ratio = window.devicePixelRatio || 1;
  const w = view.container.clientWidth, h = view.container.clientHeight;
  if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
    canvas.width = Math.round(w * ratio);
    canvas.height = Math.round(h * ratio);
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return ctx;
}

// Gridlines every 100 pixels, on the underlay
function paintGridlines(under, w, h) {
  under.strokeStyle = 'lightgray';
  under.lineWidth = 1;
  under.beginPath();
  for (let d = 0; d * 100 <= Math.max(w, h); d++) {
    under.moveTo(0, d * 100); under.lineTo(w, d * 100);
    under.moveTo(d * 100, 0); under.lineTo(d * 100, h);
  }
  under.stroke();
}

// A rounded hull around each group's nodes, on the underlay
function paintPolygons(view, under, k, tracked, ops) {
  view.groups.forEach(group => {
    const hull = d3.polygonHull(group.indices.map(i => view.graph.spaceToScreenPosition(spacePosition(view, i, tracked))));
    if (!hull) return;
    const fill = view.get('polygons-color-show') ? ops.app.temp.style.polygonColorMap(group.key) : view.get('polygon-color');
    under.globalAlpha = view.get('polygons-color-show') ? ops.app.temp.style.polygonAlphaMap(group.key) : 0.4;
    under.fillStyle = under.strokeStyle = fill;
    under.lineWidth = 40 * k;
    under.lineJoin = 'round';
    under.beginPath();
    hull.forEach(([x, y], i) => i ? under.lineTo(x, y) : under.moveTo(x, y));
    under.closePath();
    under.fill();
    under.stroke();
    view.drawn.polygons++;
  });
  under.globalAlpha = 1;
}

// Labels in the contrast color with a halo of the background, skipping
// any that would run into one already drawn (or off the view). This leaves
// the overlay's fill and stroke in those colors, for the focus ring.
function paintNodeLabels(view, over, w, h, ops) {
  over.fillStyle = d3.hsl(view.get('background-color')).l < 0.5 ? '#ffffff' : '#000000';
  over.strokeStyle = view.get('background-color');
  over.lineWidth = 3;
  over.lineJoin = 'round';
  const placed = [];
  labelPositions(view, ops).forEach(({ text, x, y, anchor, size }) => {
    over.font = size + 'px sans-serif';
    over.textAlign = anchor === 'middle' ? 'center' : anchor === 'end' ? 'right' : 'left';
    const width = over.measureText(text).width;
    const left = anchor === 'middle' ? x - width / 2 : anchor === 'end' ? x - width : x;
    const box = [left - 2, y - size, left + width + 2, y + size * 0.25];
    if (box[0] < 0 || box[2] > w || box[1] < 0 || box[3] > h) return;
    if (placed.some(b => box[0] < b[2] && b[0] < box[2] && box[1] < b[3] && b[1] < box[3])) return;
    placed.push(box);
    over.strokeText(text, x, y);
    over.fillText(text, x, y);
    view.drawn.labels++;
  });
}

// The link label variable along the sampled links, turned to read left to
// right, while it is big enough to read
function paintLinkLabels(view, over, k) {
  const linkLabel = view.get('link-label-variable');
  if (!linkLabel || linkLabel === 'None' || !view.links.length) return;
  const size = 16 * k;
  if (size < 4) return;
  const { indices, positions, angles } = view.graph.getSampledLinks();
  over.font = size + 'px sans-serif';
  over.textAlign = 'center';
  indices.forEach((l, i) => {
    const text = view.links[l] && view.links[l][linkLabel];
    if (text == null) return;
    const [x, y] = view.graph.spaceToScreenPosition([positions[2 * i], positions[2 * i + 1]]);
    let angle = angles[i];
    if (angle > Math.PI / 2) angle -= Math.PI;
    if (angle < -Math.PI / 2) angle += Math.PI;
    over.save();
    over.translate(x, y);
    over.rotate(angle);
    over.fillText(text, 0, view.get('link-width') * k + 2 + size);
    over.restore();
  });
}

// The keyboard's node: a ring in the contrast color with a halo of the
// background, and its ID above it
function paintFocusRing(view, over, k, tracked) {
  const p = spacePosition(view, view.focused, tracked);
  if (!isNumber(p[0]) || !isNumber(p[1])) return;
  const [x, y] = view.graph.spaceToScreenPosition(p);
  const r = Math.max(6, view.diameters[view.focused] * k / 2) + 5;
  over.beginPath();
  over.arc(x, y, r, 0, 2 * Math.PI);
  over.lineWidth = 6;
  over.stroke();
  over.lineWidth = 2.5;
  over.strokeStyle = over.fillStyle;
  over.stroke();
  over.font = 'bold 14px sans-serif';
  over.textAlign = 'center';
  over.lineWidth = 3;
  over.strokeStyle = view.get('background-color');
  over.strokeText(view.points[view.focused]._id, x, y - r - 6);
  over.fillText(view.points[view.focused]._id, x, y - r - 6);
  view.drawn.focus = 1;
}

// The search's node (#575): a two-tone ring, black or white next to the node whichever stands out
// against its fill, and the other against the background, pulsing out unless reduced motion is
// preferred (see network/search-halo.js)
function paintHalo(view, over, k, tracked, halo) {
  const p = spacePosition(view, halo.index, tracked);
  if (!isNumber(p[0]) || !isNumber(p[1])) return;
  const [x, y] = view.graph.spaceToScreenPosition(p);
  const r = Math.max(6, view.diameters[halo.index] * k / 2) + 6 + 8 * halo.pulse;
  const [inner, outer] = halo.colors;
  over.save();
  over.globalAlpha = 1 - 0.4 * halo.pulse;
  over.beginPath();
  over.arc(x, y, r, 0, 2 * Math.PI);
  over.lineWidth = 8;
  over.strokeStyle = outer;
  over.stroke();
  over.lineWidth = 4;
  over.strokeStyle = inner;
  over.stroke();
  over.restore();
  view.drawn.halo = 1;
}

// The path tools (#589): a shortest path is a wide band under its links, in the contrast colour,
// and its ends (or the node links away counts from, or the one a path is being picked from) are
// ringed with their IDs, as the focus ring is. Nothing moves, so reduced motion needs nothing more.
function paintAnalysis(view, under, over, k, tracked) {
  const r = analysisResult(view);
  const contrast = d3.hsl(view.get('background-color')).l < 0.5 ? '#ffffff' : '#000000';
  const screen = i => {
    const p = spacePosition(view, i, tracked);
    return isNumber(p[0]) && isNumber(p[1]) ? view.graph.spaceToScreenPosition(p) : null;
  };
  let ends = [];
  if (r && r.onPath && r.found) {
    const points = r.path.map(screen);
    if (points.every(Boolean)) {
      under.save();
      under.globalAlpha = 0.35;
      under.strokeStyle = contrast;
      under.lineWidth = Math.max(10, view.get('link-width') * k * 4);
      under.lineCap = under.lineJoin = 'round';
      under.beginPath();
      points.forEach(([x, y], i) => i ? under.lineTo(x, y) : under.moveTo(x, y));
      under.stroke();
      under.restore();
      view.drawn.path = r.path.length;
    }
    ends = [r.path[0], r.path[r.path.length - 1]];
  } else if (r) ends = [r.from];
  else if (view.pathFrom != null && view.pointIndex.has(view.pathFrom)) ends = [view.pointIndex.get(view.pathFrom)];
  ends.forEach(i => {
    const p = screen(i);
    if (!p) return;
    const [x, y] = p, rad = Math.max(6, view.diameters[i] * k / 2) + 7;
    over.save();
    over.setLineDash(r ? [] : [4, 3]);
    over.beginPath();
    over.arc(x, y, rad, 0, 2 * Math.PI);
    over.lineWidth = 6;
    over.strokeStyle = view.get('background-color');
    over.stroke();
    over.lineWidth = 2.5;
    over.strokeStyle = contrast;
    over.stroke();
    over.setLineDash([]);
    over.font = 'bold 14px sans-serif';
    over.textAlign = 'center';
    over.lineWidth = 3;
    over.strokeStyle = view.get('background-color');
    over.fillStyle = contrast;
    over.strokeText(view.points[i]._id, x, y + rad + 16);
    over.fillText(view.points[i]._id, x, y + rad + 16);
    over.restore();
    view.drawn.ends++;
  });
}

// Draws what goes under the nodes (gridlines, polygons) and over them
// (labels, the focus ring) on their two canvases
function paintOverlays(view, ops) {
  if (!view.graph) return;
  const w = view.container.clientWidth, h = view.container.clientHeight, k = ops.zoomScale(view);
  const under = sizeCanvas(view, view.underlay), over = sizeCanvas(view, view.overlay);
  const tracked = view.graph.getTrackedPointPositionsMap(readOptions(view));
  view.drawn.labels = view.drawn.polygons = view.drawn.focus = view.drawn.halo = view.drawn.path = view.drawn.ends = 0;
  if (view.get('network-gridlines-show')) paintGridlines(under, w, h);
  if (view.get('polygons-show')) paintPolygons(view, under, k, tracked, ops);
  paintAnalysis(view, under, over, k, tracked);
  paintNodeLabels(view, over, w, h, ops);
  paintLinkLabels(view, over, k);
  const halo = ops.halo && ops.halo(view);
  if (halo) paintHalo(view, over, k, tracked, halo);
  if (ops.ringed(view)) paintFocusRing(view, over, k, tracked);
}
