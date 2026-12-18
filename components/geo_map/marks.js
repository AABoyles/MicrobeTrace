// @ts-check
// The map's nodes and links, drawn over its geography (#667, moved out of
// components/geo_map.js): the links as arcs on the globe, curves between projections and
// straight lines on the flat map, then the nodes, then the ring round the search's match. The
// code is as it was; what it read from the view comes in `m` (see drawMarks). Its loops are
// the map's hottest (70,000 links, #528, #533, #534), so keep them free of per-item closures.
import { midway, naturalCurve } from '../../src/geo.js';

// A node's radius in pixels
export const RADIUS = 5;

// The most links the flat map strokes in a frame while it is dragged or zoomed (#661). Where
// there is no GPU the CPU strokes them, 70,000 taking over half a second a frame; the ones left
// out are still in the frame's list (they are there to point at), and the frame after the map
// stops strokes them all.
export const MOVING_LINKS = 6000;

// A link's stroke: its color at the alpha it's drawn with. There are few colors and many links,
// so each stroke is parsed once. Returns the function that looks one up, with its own cache.
export function strokeCache() {
  const strokes = new Map();
  return function strokeOf(color, alpha) {
    const key = color + '|' + alpha;
    let stroke = strokes.get(key);
    if (stroke === undefined) {
      const parsed = d3.color(color);
      if (parsed) parsed.opacity = alpha;
      stroke = parsed ? parsed.toString() : color;
      strokes.set(key, stroke);
    }
    return stroke;
  };
}

/**
 * Draws the visible links and nodes into c, w pixels wide, and records them in the frame
 * (frame.links, frame.nodes, their alphas, and frame.halo for the match's ring).
 * @param {CanvasRenderingContext2D} c
 * @param {number} w
 * @param {any} frame what render reports; frame.globe says the globe is drawn (not a blend)
 * @param {{ MT: any, temp: any, settings: any, positions: Map<any, any>, lonLat: (id: any) => number[],
 *   screenAt: (place: number[]) => [number, number] | null, projection: any, blending: boolean, moving?: boolean,
 *   world: number, palette: any, strokeOf: (color: string, alpha: number) => string, matchId: string | null }} m
 *   projection is the one drawn under (the blend's, while blending); world the flat map's width
 *   in pixels; matchId the search's match to ring, or null for none
 */
export function drawMarks(c, w, frame, m) {
  const { MT, settings, positions, screenAt, blending, world, palette, strokeOf } = m;
  // Each node's place and its point on the screen, worked out once a frame, not again for
  // each of its links (#528)
  /** @type {Map<string, { place: [number, number], p: [number, number] | null }>} */
  const located = new Map();
  const locate = id => {
    let found = located.get(id);
    if (!found) {
      const place = /** @type {[number, number]} */ (m.lonLat(id));
      located.set(id, found = { place, p: screenAt(place) });
    }
    return found;
  };

  if (settings.get('map-link-show')) {
    const colorVariable = settings.get('link-color-variable'), linkColor = settings.get('link-color');
    // The links' transparency in Styling (link-opacity, shared with the network), times each
    // value's alpha: as the network draws them (#546)
    const linkOpacity = 1 - settings.get('link-opacity');
    const groups = new Map();
    // On the flat map, straight, the short way round: to the copy of the far end nearest the
    // near one
    const flat = !frame.globe && !blending;
    MT.getVisibleLinks().forEach(d => {
      if (!positions.has(d.source) || !positions.has(d.target)) return;
      const from = locate(d.source), to = locate(d.target), s = from.place, t = to.place, a = from.p, b = to.p;
      if (frame.globe && (!a || !b)) return;
      const color = colorVariable === 'None' ? linkColor : m.temp.style.linkColorMap(MT.linkColorValue(d, colorVariable));
      const alpha = colorVariable === 'None' ? 1 : m.temp.style.linkAlphaMap(MT.linkColorValue(d, colorVariable)) ?? 1;
      const stroke = strokeOf(color, alpha * linkOpacity);
      let group = groups.get(stroke);
      if (!group) groups.set(stroke, group = []);
      // (On the globe, an arc through the middle of the great circle, or a straight line if
      // that's out of sight, as it can be for ends almost opposite each other)
      const points = frame.globe ? [a, screenAt(midway(s, t)) || [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], b]
        : flat ? [a, [b[0] + Math.round((a[0] - b[0]) / world) * world, b[1]]] : [a, b];
      const link = { d, s, t, stroke, points };
      group.push(link);
      frame.links.push(link);
    });
    c.globalAlpha = frame.linkAlpha = 1 - settings.get('map-link-transparency');
    if (frame.globe) {
      // Each an arc over the surface, under a casing that contrasts with the sea (dark on the
      // light theme's, light on the dark theme's, #558), so links of any color stand out. One path for the casing and one for each color, unlike the flat map's
      // straight links (#528): a CPU strokes a curve at a time far slower than many at once.
      // (The curve is d3.curveNatural's, drawn without d3.line, #533.)
      c.beginPath();
      frame.links.forEach(({ points: [a, mid, b] }) => naturalCurve(c, a, mid, b));
      c.lineWidth = 3.5;
      c.strokeStyle = palette.casing;
      c.stroke();
      c.lineWidth = 2;
      groups.forEach((links, color) => {
        c.beginPath();
        links.forEach(({ points: [a, mid, b] }) => naturalCurve(c, a, mid, b));
        c.strokeStyle = color;
        c.stroke();
      });
    } else if (blending) {
      // Between projections, each link a curve through where the blend puts its ends and the
      // middle of its great circle (#534): d3's geoPath bent each through the blend point by
      // point, which took most of a second a frame with 70,000 links. One whose ends are more
      // than half the view apart (crossing the antimeridian as the map flattens) still goes
      // through geoPath, which cuts it there.
      const path = d3.geoPath(m.projection, c);
      c.lineWidth = 1.5;
      groups.forEach((links, color) => {
        c.beginPath();
        links.forEach(l => {
          const [a, b] = l.points;
          const mid = a && b && Math.abs(a[0] - b[0]) < w / 2 ? screenAt(midway(l.s, l.t)) : null;
          if (mid) naturalCurve(c, a, mid, b);
          else path({ type: 'LineString', coordinates: [l.s, l.t] });
        });
        c.strokeStyle = color;
        c.stroke();
      });
    } else {
      // A link that runs off an edge of the view goes on from the other, so it is drawn a
      // world over too. Each is stroked on its own: a canvas the CPU draws (where the GPU
      // isn't used, and in Firefox) took ten times as long to fill one path of every link of a
      // color, whose edges cross each row of pixels thousands of times, as to draw them one
      // by one; the GPU draws either about as fast (#528).
      const shifts = [0, -world, world];
      // While the map moves, every step-th link (#661)
      const step = m.moving ? Math.max(1, Math.ceil(frame.links.length / MOVING_LINKS)) : 1;
      let index = 0;
      c.lineWidth = 1.5;
      groups.forEach((links, color) => {
        c.strokeStyle = color;
        links.forEach(({ points: [a, b] }) => {
          if (index++ % step) return;
          for (const shift of shifts) {
            if (Math.max(a[0], b[0]) + shift < 0 || Math.min(a[0], b[0]) + shift > w) continue;
            c.beginPath();
            c.moveTo(a[0] + shift, a[1]);
            c.lineTo(b[0] + shift, b[1]);
            c.stroke();
          }
        });
      });
    }
    c.globalAlpha = 1;
  }

  if (settings.get('map-node-show')) {
    const colorVariable = settings.get('node-color-variable'), nodeColor = settings.get('node-color');
    const selected = settings.get('selected-color');
    c.globalAlpha = frame.nodeAlpha = 1 - settings.get('map-node-transparency');
    // The context parses a color each time one is set, so a color is set only when it
    // differs from the last node's (#508)
    let lastFill = null, lastStroke = null, lastWidth = null;
    MT.getVisibleNodes().forEach(d => {
      if (!positions.has(d._id)) return;
      const p = locate(d._id).p;
      if (!p) return;
      const fill = colorVariable === 'None' ? nodeColor : m.temp.style.nodeColorMap(d[colorVariable]);
      const edge = d.selected ? selected : '#000000', lineWidth = d.selected ? 2.5 : 1;
      c.beginPath();
      c.arc(p[0], p[1], RADIUS, 0, 2 * Math.PI);
      if (fill !== lastFill) c.fillStyle = lastFill = fill;
      c.fill();
      if (lineWidth !== lastWidth) c.lineWidth = lastWidth = lineWidth;
      if (edge !== lastStroke) c.strokeStyle = lastStroke = edge;
      c.stroke();
      frame.nodes.push({ d, x: p[0], y: p[1], fill, stroke: edge });
    });
    c.globalAlpha = 1;
  }
  // The search's current match is ringed, while it is selected (#654): dark inside light, so it
  // shows on any color
  const { matchId } = m;
  const match = matchId !== null ? frame.nodes.find(n => String(n.d._id) === matchId && n.d.selected) : null;
  if (match) {
    for (const [color, lineWidth] of [['#ffffff', 5], ['#000000', 2]]) {
      c.beginPath();
      c.arc(match.x, match.y, RADIUS + 4, 0, 2 * Math.PI);
      c.lineWidth = /** @type {number} */ (lineWidth);
      c.strokeStyle = /** @type {string} */ (color);
      c.stroke();
    }
    frame.halo = { id: matchId, x: match.x, y: match.y };
  }
}
