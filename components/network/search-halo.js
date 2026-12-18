// @ts-check
// The network view's search halo (#575): the node the search box has moved to is brought to the
// middle of the view (zoomed in if it is too small to see) and ringed by a halo that pulses until
// the user interacts with the view, or stays still when reduced motion is preferred (#191). The
// search (src/search.js) says which node with its search-match-change event; stepping through the
// matches is its Previous and Next buttons, and Enter in its box. The view imports this; this
// never imports the view, so what it needs of the view comes in as `ops`: its `app` (ctx: MT),
// nodeColor, zoomScale, updateTracking and drawOverlays.

// How big a found node is drawn at least, in pixels across, once the view has zoomed to it
const READABLE = 24;
// How far the view zooms in to get there, at most
const MOST_ZOOM = 8;
// One pulse of the halo, in milliseconds
export const PULSE_MS = 1200;

/**
 * The halo's two colours for a node fill (cosmos.gl's [r, g, b, a], 0 to 1) and a background
 * (any CSS colour): the inner ring, next to the node, is black or white, whichever stands out more
 * against the fill; the outer ring does the same against the background. So the halo is seen
 * whatever the node's colour, unlike the fixed selection outline (#575).
 * @param {ArrayLike<number>} fill
 * @param {string} background
 * @returns {[string, string]} [inner, outer]
 */
export function haloColors(fill, background) {
  const inner = luminance(fill[0], fill[1], fill[2]) > 0.18 ? '#000000' : '#ffffff';
  const b = d3.rgb(background);
  const outer = Number.isFinite(b.r) && luminance(b.r / 255, b.g / 255, b.b / 255) <= 0.18 ? '#ffffff' : '#000000';
  return [inner, outer];
}

// WCAG's relative luminance. 0.18 is where black and white text contrast equally.
const channel = c => c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
const luminance = (r, g, b) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);

/**
 * How far the halo has pulsed out, 0 to 1, a time `t` ms after it started
 * @param {number} t
 */
export const pulse = t => 0.5 - 0.5 * Math.cos(2 * Math.PI * (t % PULSE_MS) / PULSE_MS);

/** @type {any} */
let host;

// The point the halo is on: the search's node, while it is shown and still selected (a click
// elsewhere, or clearing the selection, takes the halo away with it)
export function haloIndex(view) {
  if (view.haloId == null) return undefined;
  const i = view.pointIndex.get(view.haloId);
  return i !== undefined && view.points[i] && view.points[i].selected ? i : undefined;
}

// What the overlay draws for the halo, or null: where, its colours, and how far it has pulsed
export function halo(view) {
  const i = haloIndex(view);
  if (i === undefined) return null;
  return {
    index: i,
    colors: haloColors(host.nodeColor(view, view.points[i]), view.get('background-color')),
    pulse: view.haloAnimating ? pulse(Date.now() - view.haloStart) : 0
  };
}

// Brings the found node to the middle of the view, zooming in if it is too small to see. With
// reduced motion preferred it jumps there rather than gliding.
function centre(view, tries = 3) {
  const i = haloIndex(view);
  if (i === undefined || !view.graph) return;
  // (Nor does the fit made just after the view opens take it away again)
  view.autoFit = false;
  clearTimeout(view.fitTimer);
  const across = (view.diameters[i] || 0) * host.zoomScale(view);
  const level = view.graph.getZoomLevel();
  const zoom = across > 0 && across < READABLE ? level * Math.min(MOST_ZOOM, READABLE / across) : level;
  const duration = host.app.MT.reducedMotion() ? 0 : 500;
  // Bring cosmos.gl's idea of the canvas size up to date first, so the target is worked out for
  // the size the view has now
  if (typeof view.graph.syncScreenSize === 'function') view.graph.syncScreenSize();
  view.graph.zoomToPointByIndex(i, duration, zoom);
  // The search box opens above the view and shrinks it by a few pixels while the glide runs, and
  // cosmos.gl applies that resize as an instant transform, which cuts the glide short and leaves
  // the node off the middle (#676). So once it should have arrived, look, and glide again if not.
  clearTimeout(view.haloCheck);
  view.haloCheck = setTimeout(() => verify(view, i, tries), duration + 100);
}

// How far the node is from the middle of the canvas, in pixels (Infinity if it can't be told)
function offCentre(view, i) {
  const graph = view.graph;
  const canvas = graph && view.cosmosDiv && view.cosmosDiv.querySelector('canvas');
  if (!canvas) return Infinity;
  const p = graph.getPointPositions();
  if (!p || p[2 * i] === undefined) return Infinity;
  const [x, y] = graph.spaceToScreenPosition([p[2 * i], p[2 * i + 1]]);
  return Math.hypot(x - canvas.clientWidth / 2, y - canvas.clientHeight / 2);
}

function verify(view, i, tries) {
  if (!view.graph || view.hidden || haloIndex(view) !== i) return;
  if (tries > 0 && offCentre(view, i) > 3) centre(view, tries - 1);
}

// Redraws the overlay every frame while the halo pulses
function animate(view) {
  cancelAnimationFrame(view.haloFrame);
  const tick = () => {
    if (!view.haloAnimating || haloIndex(view) === undefined) {
      view.haloAnimating = false;
      view.haloFrame = 0;
      return;
    }
    if (!view.hidden) host.drawOverlays(view);
    view.haloFrame = requestAnimationFrame(tick);
  };
  view.haloFrame = requestAnimationFrame(tick);
}

// The user has done something to the view: the halo stops pulsing, and stays until the search is
// cleared or the node is no longer selected
function still(view) {
  // (A hand on the view also cancels the check that the glide arrived)
  clearTimeout(view.haloCheck);
  if (!view.haloAnimating) return;
  view.haloAnimating = false;
  host.drawOverlays(view);
}

// Moves the halo to the search's node (id null takes it away)
export function showMatch(view, id) {
  view.haloId = id == null ? null : String(id);
  view.haloStart = Date.now();
  view.haloAnimating = view.haloId !== null && !host.app.MT.reducedMotion();
  host.updateTracking(view);
  // Behind another view it is brought into view once the network is shown again
  if (view.hidden) view.haloPending = true;
  else centre(view);
  host.drawOverlays(view);
  if (view.haloAnimating) animate(view);
}

// The network is shown again: a node found while it was hidden is brought into view
export function showPending(view) {
  if (!view.haloPending) return;
  view.haloPending = false;
  centre(view);
}

/**
 * Listens for the search's matches, and for the user's hand on the view. Returns what stops.
 * @param {any} view
 * @param {{ app: any, nodeColor: Function, zoomScale: Function, updateTracking: Function, drawOverlays: Function }} ops
 */
export function bindSearchHalo(view, ops) {
  host = ops;
  const stopEvent = view.events.on('search-match-change', detail => showMatch(view, detail && detail.id));
  const touched = () => still(view);
  const kinds = ['pointerdown', 'wheel', 'keydown'];
  kinds.forEach(type => view.container.addEventListener(type, touched, { passive: true }));
  return () => {
    stopEvent();
    kinds.forEach(type => view.container.removeEventListener(type, touched));
    cancelAnimationFrame(view.haloFrame);
    clearTimeout(view.haloCheck);
    view.haloAnimating = false;
  };
}
