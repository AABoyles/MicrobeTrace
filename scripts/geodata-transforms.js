// @ts-check
// The geometry scripts/build-geodata.js does (#504), kept apart so the unit tests can run it on a
// tiny fixture without the network: simplifying lines (Douglas-Peucker), cutting lines and
// polygons to a tile's box, winding polygons the way d3 fills them, rounding, and cutting a layer
// into the tiles of a level. Coordinates are [longitude, latitude] in degrees, treated as flat:
// tiles are boxes of longitude and latitude, so cutting along their edges is exact.
//
// The tile scheme itself (a tile's box, the bit sets of which tiles exist) is src/geodata.js's,
// which the page uses to find the tiles, so the two can't disagree.

// Douglas-Peucker: the points of a line that keep it within `tolerance` of where it was. The
// first and last points always stay. Iterative, since a coastline has hundreds of thousands of points.
function simplify(points, tolerance) {
  if (points.length <= 2 || !(tolerance > 0)) return points.slice();
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  const t2 = tolerance * tolerance;
  while (stack.length) {
    const [first, last] = stack.pop();
    const [ax, ay] = points[first], [bx, by] = points[last];
    const dx = bx - ax, dy = by - ay, length = dx * dx + dy * dy;
    let worst = -1, index = -1;
    for (let i = first + 1; i < last; i++) {
      const [px, py] = points[i];
      let d;
      if (length === 0) d = (px - ax) ** 2 + (py - ay) ** 2;
      else {
        const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length));
        d = (px - ax - t * dx) ** 2 + (py - ay - t * dy) ** 2;
      }
      if (d > worst) { worst = d; index = i; }
    }
    if (worst > t2) {
      keep[index] = 1;
      stack.push([first, index], [index, last]);
    }
  }
  return points.filter((_p, i) => keep[i]);
}

// A ring, simplified, or null if too little of it is left to enclose anything
function simplifyRing(ring, tolerance) {
  const out = simplify(ring, tolerance);
  return out.length >= 4 ? out : null;
}

// Twice the area a ring encloses, positive when it runs anticlockwise (longitude across, latitude up)
function signedArea(ring) {
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) sum += (ring[j][0] - ring[i][0]) * (ring[j][1] + ring[i][1]);
  return sum;
}

// d3-geo fills the side of a ring its winding points to, and takes an outer ring wound
// clockwise (a hole anticlockwise): wound the other way, a small island covers the rest of the
// sphere (#504; src/geo.js's rewind mends the same thing in data/). Winds a polygon's rings so,
// in place, and returns it.
function wind(polygon) {
  polygon.forEach((ring, i) => {
    const area = signedArea(ring);
    if ((i === 0 && area > 0) || (i > 0 && area < 0)) ring.reverse();
  });
  return polygon;
}

// Liang-Barsky: the parts of a line inside box [[west, south], [east, north]], as lines. A part
// that leaves and comes back is two lines; the points where it crosses the edge are added, so the
// lines of neighbouring tiles meet.
function clipLine(points, box) {
  const [[x0, y0], [x1, y1]] = box;
  const inside = ([x, y]) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
  const parts = [];
  let current = null;
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1], [bx, by] = points[i];
    const dx = bx - ax, dy = by - ay;
    let t0 = 0, t1 = 1, keep = true;
    for (const [p, q] of [[-dx, ax - x0], [dx, x1 - ax], [-dy, ay - y0], [dy, y1 - ay]]) {
      if (p === 0) { if (q < 0) { keep = false; break; } continue; }
      const r = q / p;
      if (p < 0) { if (r > t1) { keep = false; break; } if (r > t0) t0 = r; }
      else { if (r < t0) { keep = false; break; } if (r < t1) t1 = r; }
    }
    if (!keep) { current = null; continue; }
    const start = t0 === 0 ? points[i - 1] : [ax + t0 * dx, ay + t0 * dy];
    const end = t1 === 1 ? points[i] : [ax + t1 * dx, ay + t1 * dy];
    if (!current || t0 !== 0) {
      current = [start];
      parts.push(current);
    }
    current.push(end);
    if (t1 !== 1) current = null;
  }
  // (A single point inside makes no line)
  if (points.length === 1 && inside(points[0])) return [];
  return parts.filter(part => part.length >= 2);
}

// Sutherland-Hodgman: a ring cut to the box. The part of a ring outside comes back along the
// box's edge, so a ring cut this way can have edges on the box's sides: drawn filled that is
// right, but its outline would show the tile's edges, so outlines come from lines (the coastline
// and border layers), not from these rings. Null when nothing of the ring is inside.
function clipRing(ring, box) {
  const [[x0, y0], [x1, y1]] = box;
  const edges = [
    [p => p[0] >= x0, (a, b) => [x0, a[1] + (b[1] - a[1]) * (x0 - a[0]) / (b[0] - a[0])]],
    [p => p[0] <= x1, (a, b) => [x1, a[1] + (b[1] - a[1]) * (x1 - a[0]) / (b[0] - a[0])]],
    [p => p[1] >= y0, (a, b) => [a[0] + (b[0] - a[0]) * (y0 - a[1]) / (b[1] - a[1]), y0]],
    [p => p[1] <= y1, (a, b) => [a[0] + (b[0] - a[0]) * (y1 - a[1]) / (b[1] - a[1]), y1]],
  ];
  let points = ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1] ? ring.slice(0, -1) : ring.slice();
  for (const [inside, cross] of edges) {
    if (!points.length) break;
    const out = [];
    for (let i = 0; i < points.length; i++) {
      const a = points[(i + points.length - 1) % points.length], b = points[i];
      const ain = inside(a), bin = inside(b);
      if (bin) {
        if (!ain) out.push(cross(a, b));
        out.push(b);
      } else if (ain) out.push(cross(a, b));
    }
    points = out;
  }
  if (points.length < 3) return null;
  points.push(points[0].slice());
  return Math.abs(signedArea(points)) > 0 ? points : null;
}

// A polygon (outer ring, then holes) cut to the box, or null
function clipPolygon(polygon, box) {
  const outer = clipRing(polygon[0], box);
  if (!outer) return null;
  return [outer, ...polygon.slice(1).map(hole => clipRing(hole, box)).filter(Boolean)];
}

// Points along a cut ring's edges that run along the box's top or bottom, at most `step` apart:
// on the globe d3 draws an edge as a great circle, which leaves the parallel it should follow,
// so the long flat edges of neighbouring tiles' pieces would not meet.
function densify(ring, box, step) {
  const [[, y0], [, y1]] = box;
  const out = [ring[0]];
  for (let i = 1; i < ring.length; i++) {
    const a = ring[i - 1], b = ring[i];
    if (a[1] === b[1] && (a[1] === y0 || a[1] === y1)) {
      const n = Math.ceil(Math.abs(b[0] - a[0]) / step);
      for (let k = 1; k < n; k++) out.push([a[0] + (b[0] - a[0]) * k / n, a[1]]);
    }
    out.push(b);
  }
  return out;
}

// Coordinates rounded to `decimals` places, with the repeats that leaves taken out
function roundLine(points, decimals) {
  const f = 10 ** decimals;
  const out = [];
  for (const [x, y] of points) {
    const p = [Math.round(x * f) / f, Math.round(y * f) / f];
    const last = out[out.length - 1];
    if (!last || last[0] !== p[0] || last[1] !== p[1]) out.push(p);
  }
  return out;
}

// The simplest form of a geometry: its lines (for line layers), polygons (for polygon layers)
// or points (for point layers), whatever single or multi type it came as
function partsOf(geometry, kind) {
  if (!geometry) return [];
  const { type, coordinates } = geometry;
  if (kind === 'point') return type === 'Point' ? [coordinates] : type === 'MultiPoint' ? coordinates : [];
  if (kind === 'line') return type === 'LineString' ? [coordinates] : type === 'MultiLineString' ? coordinates : [];
  return type === 'Polygon' ? [coordinates] : type === 'MultiPolygon' ? coordinates : [];
}

// How far a tile at level z may move a point when simplified (in degrees), and how many decimal
// places it keeps: about a quarter of a pixel when the tile is drawn at its smallest
// (TILE_PIXELS across), and a quarter of that for rounding
function toleranceAt(z, tileSize, tilePixels) {
  return tileSize(z) / (tilePixels * 4);
}
function decimalsAt(z, tileSize, tilePixels) {
  return Math.max(0, Math.min(6, Math.ceil(-Math.log10(toleranceAt(z, tileSize, tilePixels) / 4))));
}

// The bounding box of a list of points
function extent(points, box = [[Infinity, Infinity], [-Infinity, -Infinity]]) {
  for (const [x, y] of points) {
    if (x < box[0][0]) box[0][0] = x;
    if (y < box[0][1]) box[0][1] = y;
    if (x > box[1][0]) box[1][0] = x;
    if (y > box[1][1]) box[1][1] = y;
  }
  return box;
}
const overlaps = (a, b) => a[0][0] <= b[1][0] && a[1][0] >= b[0][0] && a[0][1] <= b[1][1] && a[1][1] >= b[0][1];

/**
 * Cuts features into the tiles of level z. `kind` is 'line', 'polygon' or 'point'; each feature
 * is { geometry, properties } (properties already cut down to what the tile keeps). Cuts from the
 * two tiles of level 0 down, a level at a time, so each step only looks at what the last kept.
 * Returns a Map from the tile's index (x + y * columns) to its features: for lines and polygons
 * one feature per distinct set of properties (a MultiLineString or MultiPolygon), for points one
 * feature each.
 */
function tileLevel(features, kind, z, scheme) {
  const { tileBounds, tileSize, columns, tilePixels } = scheme;
  const tolerance = toleranceAt(z, tileSize, tilePixels), decimals = decimalsAt(z, tileSize, tilePixels);
  // tile index -> properties key -> { properties, parts }
  const tiles = new Map();
  const add = (x, y, properties, part) => {
    const index = x + y * columns(z);
    if (!tiles.has(index)) tiles.set(index, new Map());
    const groups = tiles.get(index);
    const key = JSON.stringify(properties);
    if (!groups.has(key)) groups.set(key, { properties, parts: [] });
    groups.get(key).parts.push(part);
  };
  const step = tileSize(z) / 16;

  for (const feature of features) {
    const parts = partsOf(feature.geometry, kind);
    if (kind === 'point') {
      for (const p of parts) {
        if (!Array.isArray(p) || !isFinite(p[0]) || !isFinite(p[1])) continue;
        const s = tileSize(z);
        const x = Math.max(0, Math.min(columns(z) - 1, Math.floor((p[0] + 180) / s)));
        const y = Math.max(0, Math.min(2 ** z - 1, Math.floor((90 - p[1]) / s)));
        add(x, y, feature.properties, roundLine([p], decimals)[0]);
      }
      continue;
    }
    // Simplified once for the level, then cut down through the levels above it
    let pieces = kind === 'line'
      ? parts.map(line => simplify(line, tolerance)).filter(line => line.length >= 2)
      : parts.map(polygon => {
        const outer = simplifyRing(polygon[0], tolerance);
        return outer && wind([outer, ...polygon.slice(1).map(hole => simplifyRing(hole, tolerance)).filter(Boolean)]);
      }).filter(Boolean);
    if (!pieces.length) continue;
    const cut = (piece, box) => kind === 'line' ? clipLine(piece, box) : [clipPolygon(piece, box)].filter(Boolean);
    const box = piece => extent(kind === 'line' ? piece : piece[0]);
    // [level, x, y, pieces]
    const work = [[0, 0, 0, pieces], [0, 1, 0, pieces]];
    while (work.length) {
      const [level, x, y, given] = work.pop();
      const bounds = tileBounds(level, x, y);
      const inside = given.filter(piece => overlaps(box(piece), bounds)).flatMap(piece => cut(piece, bounds));
      if (!inside.length) continue;
      if (level < z) {
        for (const [cx, cy] of [[2 * x, 2 * y], [2 * x + 1, 2 * y], [2 * x, 2 * y + 1], [2 * x + 1, 2 * y + 1]]) work.push([level + 1, cx, cy, inside]);
        continue;
      }
      for (const piece of inside) {
        if (kind === 'line') {
          const line = roundLine(piece, decimals);
          if (line.length >= 2) add(x, y, feature.properties, line);
        } else {
          const [outer, ...holes] = piece.map(ring => roundLine(densify(ring, bounds, step), decimals));
          // (The outer ring must survive rounding; a hole that doesn't is left out)
          if (outer.length >= 4 && Math.abs(signedArea(outer)) > 0) add(x, y, feature.properties, wind([outer, ...holes.filter(ring => ring.length >= 4)]));
        }
      }
    }
  }

  const out = new Map();
  for (const [index, groups] of tiles) {
    const list = [];
    for (const { properties, parts } of groups.values()) {
      if (kind === 'point') parts.forEach(p => list.push({ type: 'Feature', properties, geometry: { type: 'Point', coordinates: p } }));
      else list.push({ type: 'Feature', properties, geometry: kind === 'line' ? { type: 'MultiLineString', coordinates: parts } : { type: 'MultiPolygon', coordinates: parts } });
    }
    out.set(index, list);
  }
  return out;
}

module.exports = { simplify, signedArea, wind, clipLine, clipRing, clipPolygon, densify, roundLine, partsOf, toleranceAt, decimalsAt, tileLevel };
