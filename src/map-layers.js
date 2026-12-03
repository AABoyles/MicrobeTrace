// @ts-check
// The map view's layers of geography (#508): the land, the outlines, the shaded regions, the
// graticule and the user's GeoJSON are each a MapLayer, a list of features that keeps its own
// projected paths, bounding caps and simplified copies, so a frame only does the work the view
// in front of it needs.
//
// Measured in Chromium (#508): on the globe, building one Path2D out of the 94,000 points of
// the counties took 165 ms a frame, though projecting them took 33 ms. Canvas paths grow
// slowly once they're large, so each feature gets a Path2D of its own and the layer's whole
// path is their sum (addPath), which is as fast as the projecting. Then, on the globe:
//
// - Features on the far side, or outside the view when zoomed in, are skipped (culled) by a
//   cap around each feature's points, worked out once: a polygon wound as d3 wants (see
//   rewind in src/geo.js) lies inside the cap of its points, so skipping it draws the same.
// - While the globe moves, features are drawn simplified to under a pixel (levels of detail
//   from one Douglas-Peucker pass, kept per level). Once it settles, they're drawn in full,
//   so the still map looks as it always did.
//
// A flat map projects each feature once at its fitted scale and draws the cached paths moved
// and scaled for the zoom (components/geo_map.js), so panning and zooming project nothing.
//
// Adding geography: wrap any GeoJSON object in a MapLayer and list it in the map's layers
// (`layers` in components/geo_map.js). setData swaps what a layer holds (as tiles loaded for
// a zoom level would, #504) and drops its caches. The layer never changes the GeoJSON.
//
// An ES module that sets no globals. d3 (with d3-geo, the lazy geo bundle) is the page's
// global; the unit tests set it.

/** @typedef {{ center: number[], radius: number }} Cap  a center ([x, y, z] on the unit sphere) and an angle, in radians */
/**
 * What a frame asks of a layer.
 * key: paths made under one key are kept and reused while the key stays the same (a flat
 *   map's fit; a globe's frame). level: the level of detail, 0 for full (see levelFor).
 * projection: the d3 projection the paths are made under. globe: the globe's view (see
 *   globeView), to cull what's out of sight and draw what's in front quickly; null on a flat map.
 * @typedef {{ key: string, level: number, projection: any, globe?: ReturnType<typeof globeView> | null }} LayerView
 */

const RADIANS = Math.PI / 180;
// The finest level of detail kept: 2^-18 radians is 2.4 cm on the Earth; any finer, a frame
// draws the full outlines
const FINEST = 18;

// A point [lon, lat] (degrees) on the unit sphere
/** @param {number[]} position */
function toVector(position) {
  const [lon, lat] = position;
  const l = lon * RADIANS, p = lat * RADIANS, c = Math.cos(p);
  return [c * Math.cos(l), c * Math.sin(l), Math.sin(p)];
}
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const angle = (a, b) => Math.acos(Math.max(-1, Math.min(1, dot(a, b))));

// Every position of a geometry, however deep its arrays go
function eachPosition(geometry, fn) {
  if (!geometry) return;
  if (geometry.type === 'GeometryCollection') return void (geometry.geometries || []).forEach(g => eachPosition(g, fn));
  const walk = coordinates => {
    if (!Array.isArray(coordinates)) return;
    if (typeof coordinates[0] === 'number') fn(coordinates);
    else coordinates.forEach(walk);
  };
  walk(geometry.coordinates);
}

/**
 * The smallest-ish cap holding all of a geometry's points: around their mean direction, out to
 * the farthest. A cap wider than a hemisphere (or a geometry with no points, or a sphere)
 * gets a radius of pi, so nothing culls it.
 * @returns {Cap}
 */
export function boundingCap(geometry) {
  const sum = [0, 0, 0], points = [];
  eachPosition(geometry, position => {
    if (!isFinite(position[0]) || !isFinite(position[1])) return;
    const v = toVector(position);
    points.push(v);
    sum[0] += v[0]; sum[1] += v[1]; sum[2] += v[2];
  });
  const length = Math.hypot(sum[0], sum[1], sum[2]);
  if (!points.length || length < 1e-9) return { center: [1, 0, 0], radius: Math.PI };
  const center = sum.map(x => x / length);
  let radius = 0;
  points.forEach(v => { radius = Math.max(radius, angle(center, v)); });
  // Beyond a hemisphere a cap isn't convex, and a polygon's edges could leave it
  return { center, radius: radius < Math.PI / 2 - 1e-6 ? radius : Math.PI };
}

/**
 * What a frame of the globe needs to know to cull and to draw quickly: where it faces, how far
 * from there it shows (`reach`, in radians: the view's corners when zoomed in, or the
 * horizon), and its projection as a matrix. An orthographic projection turns the sphere and
 * then drops a coordinate, so a point's place on screen is a few multiplications from its
 * vector, where d3 works it out with trigonometry and clips it to the horizon.
 * @param {any} projection  a d3.geoOrthographic
 * @param {number} reach
 */
export function globeView(projection, reach) {
  const rotation = projection.rotate(), [tx, ty] = projection.translate();
  // Linear on the sphere's vectors, the projection's matrix has the axes' places on screen
  // (relative to the center) as its columns. (Projecting a point doesn't clip it.)
  const [ex, ey, ez] = [[0, 0], [90, 0], [0, 90]].map(p => projection(p));
  return { facing: toVector([-rotation[0], -rotation[1]]), reach, radius: projection.scale(),
    x: [ex[0] - tx, ey[0] - tx, ez[0] - tx, tx], y: [ex[1] - ty, ey[1] - ty, ez[1] - ty, ty] };
}
/** Where globeView puts a point [lon, lat] on screen, if it's on the side facing the viewer. */
export function globePoint(view, position) {
  const v = toVector(position), { x, y } = view;
  return [x[0] * v[0] + x[1] * v[1] + x[2] * v[2] + x[3], y[0] * v[0] + y[1] * v[1] + y[2] * v[2] + y[3]];
}

// From point p to the chord from a to b, all on the unit sphere (in chord lengths, which are
// radians for short distances, and a little more than the arc's distance for long ones)
function chordDistance(p, a, b) {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], length = dot(d, d);
  const t = length ? Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1] + (p[2] - a[2]) * d[2]) / length)) : 0;
  return Math.hypot(p[0] - a[0] - t * d[0], p[1] - a[1] - t * d[1], p[2] - a[2] - t * d[2]);
}

/**
 * How far each position of a line or ring is from the line simplified without it
 * (Douglas-Peucker), capped by the positions it was split from, so the positions kept at a
 * tolerance are those whose importance is at least that tolerance, and a coarser tolerance
 * keeps a subset of a finer one. Ends are kept always, and a closed ring keeps at least four
 * positions (a triangle), so it stays a polygon.
 * @param {number[][]} line  positions [lon, lat]
 * @param {boolean} ring  whether the line is a closed ring
 */
export function importances(line, ring) {
  const n = line.length, importance = new Float64Array(n);
  if (n < 3) return importance.fill(Infinity);
  const v = line.map(toVector);
  importance[0] = importance[n - 1] = Infinity;
  // The position in (a, b) farthest from the chord from a to b, and how far it is
  const farthest = (a, b) => {
    let far = -1, most = -1;
    for (let i = a + 1; i < b; i++) {
      const d = chordDistance(v[i], v[a], v[b]);
      if (d > most) { most = d; far = i; }
    }
    return [far, most];
  };
  // Stretches [a, b] still to split, each worth no more than its cap
  const stack = [];
  if (ring) {
    // A ring's ends are the same point, so it splits first at the position farthest from
    // them, then each half at its farthest; the farther of those makes a triangle, kept always
    let far = 1;
    for (let i = 2; i < n - 1; i++) if (angle(v[0], v[i]) > angle(v[0], v[far])) far = i;
    importance[far] = Infinity;
    const halves = [[0, far], [far, n - 1]].map(([a, b]) => [a, b, ...farthest(a, b)]);
    const third = halves[0][3] >= halves[1][3] ? halves[0] : halves[1];
    halves.forEach(half => {
      const [a, b, middle, d] = half;
      if (middle < 0) return;
      importance[middle] = half === third ? Infinity : d;
      stack.push([a, middle, importance[middle]], [middle, b, importance[middle]]);
    });
  } else {
    stack.push([0, n - 1, Infinity]);
  }
  while (stack.length) {
    const [a, b, cap] = stack.pop();
    if (b - a < 2) continue;
    const [middle, d] = farthest(a, b);
    importance[middle] = Math.min(d, cap);
    stack.push([a, middle, importance[middle]], [middle, b, importance[middle]]);
  }
  return importance;
}

/**
 * The level of detail for a tolerance in radians: the coarsest level whose tolerance (2^-level
 * radians) is within it, or 0 (full detail) when even the finest kept level is too coarse.
 * @param {number} tolerance
 */
export function levelFor(tolerance) {
  if (!(tolerance > 0)) return 0;
  const level = Math.max(1, Math.ceil(-Math.log2(tolerance)));
  return level > FINEST ? 0 : level;
}

// A geometry simplified to a level (see levelFor), with its importances kept on the side
function simplify(geometry, level, memo) {
  if (!geometry || level === 0) return geometry;
  const tolerance = Math.pow(2, -level);
  const thin = (line, ring) => {
    if (!memo.has(line)) memo.set(line, importances(line, ring));
    const importance = memo.get(line);
    return line.filter((_, i) => importance[i] >= tolerance);
  };
  const polygon = rings => {
    const outer = thin(rings[0], true);
    if (outer.length < 4) return null;
    const kept = [outer].concat(rings.slice(1).map(ring => thin(ring, true)).filter(ring => ring.length >= 4));
    // Thinning can turn a small ring inside out, and d3 would fill the rest of the sphere with
    // it: such a polygon is drawn in full instead
    return d3.geoArea({ type: 'Polygon', coordinates: kept }) > 2 * Math.PI ? rings : kept;
  };
  switch (geometry.type) {
    case 'LineString': return { type: 'LineString', coordinates: thin(geometry.coordinates, false) };
    case 'MultiLineString': return { type: 'MultiLineString', coordinates: geometry.coordinates.map(line => thin(line, false)) };
    case 'Polygon': { const rings = polygon(geometry.coordinates); return rings ? { type: 'Polygon', coordinates: rings } : null; }
    case 'MultiPolygon': return { type: 'MultiPolygon', coordinates: geometry.coordinates.map(polygon).filter(Boolean) };
    case 'GeometryCollection': return { type: 'GeometryCollection', geometries: geometry.geometries.map(g => simplify(g, level, memo)).filter(Boolean) };
    default: return geometry;
  }
}

// The geometries a GeoJSON object holds, one per feature (or the object itself, if it's a
// geometry, such as the graticule)
function geometries(data) {
  if (!data) return [];
  if (data.type === 'FeatureCollection') return (data.features || []).map(f => (f && f.geometry) || null);
  if (data.type === 'Feature') return [data.geometry || null];
  return [data];
}

// A geometry's lines and rings, each as its points' vectors one after another; a ring's last
// point (its first again) is left off and the ring closed instead, as d3 draws it. Also the
// longest step between two points (as a chord of the unit sphere): see featurePath.
function toLines(geometry) {
  let longest = 0;
  const line = (positions, closed) => {
    const n = closed ? positions.length - 1 : positions.length, points = new Float64Array(3 * Math.max(0, n));
    for (let i = 0; i < n; i++) points.set(toVector(positions[i]), 3 * i);
    for (let i = 3; i < points.length + (closed ? 3 : 0); i += 3) {
      const j = i % points.length;
      longest = Math.max(longest, Math.hypot(points[j] - points[i - 3], points[j + 1] - points[i - 2], points[j + 2] - points[i - 1]));
    }
    return { points, closed };
  };
  let lines;
  switch (geometry.type) {
    case 'LineString': lines = [line(geometry.coordinates, false)]; break;
    case 'MultiLineString': lines = geometry.coordinates.map(l => line(l, false)); break;
    case 'Polygon': lines = geometry.coordinates.map(r => line(r, true)); break;
    case 'MultiPolygon': lines = geometry.coordinates.flatMap(polygon => polygon.map(r => line(r, true))); break;
    default: return null;
  }
  return { lines, longest };
}
function drawLines({ lines }, globe) {
  const path = new Path2D(), { x, y } = globe;
  lines.forEach(({ points, closed }) => {
    for (let i = 0; i < points.length; i += 3) {
      const a = points[i], b = points[i + 1], c = points[i + 2];
      const px = x[0] * a + x[1] * b + x[2] * c + x[3], py = y[0] * a + y[1] * b + y[2] * c + y[3];
      if (i) path.lineTo(px, py); else path.moveTo(px, py);
    }
    if (closed && points.length) path.closePath();
  });
  return path;
}

export class MapLayer {
  /** @param {any} data  any GeoJSON object */
  constructor(data) {
    this.setData(data);
  }

  /** Swaps what the layer holds, dropping everything worked out from the last data. */
  setData(data) {
    this.data = data;
    /** @type {any[]} one geometry per feature, in the order of data.features */
    this.geometries = geometries(data);
    /** @type {(Cap | undefined)[]} */
    this.caps = [];
    // Each level's simplified geometries, by level, and each line's importances
    this.levels = new Map();
    this.importance = new WeakMap();
    // Each level's features as lists of points on the unit sphere, for drawing the globe quickly
    this.vectors = new Map();
    this.cache = this.emptyCache('');
    return this;
  }

  /** How many features it holds. */
  get size() {
    return this.geometries.length;
  }

  /** Feature i's cap (worked out the first time it's asked for). */
  cap(i) {
    return this.caps[i] || (this.caps[i] = boundingCap(this.geometries[i]));
  }

  /** Feature i's geometry at a level of detail (0 is the geometry as loaded). */
  geometry(i, level) {
    if (!level) return this.geometries[i];
    if (!this.levels.has(level)) this.levels.set(level, []);
    const list = this.levels.get(level);
    if (list[i] === undefined) list[i] = simplify(this.geometries[i], level, this.importance);
    return list[i];
  }

  // Paths are kept for one key at a time: a new key starts afresh
  paths(view) {
    if (this.cache.key !== view.key) this.cache = this.emptyCache(view.key);
    return this.cache;
  }
  emptyCache(key) {
    // One d3.geoPath for all the features, drawing into whichever Path2D is the target. A
    // geoPath made for each feature cost d3 a new stream (rotation, clipping, resampling) per
    // feature, and with the counties that was half the time of a frame (#508).
    const sink = {
      target: /** @type {Path2D | null} */ (null),
      moveTo(x, y) { this.target.moveTo(x, y); },
      lineTo(x, y) { this.target.lineTo(x, y); },
      closePath() { this.target.closePath(); },
      arc(x, y, r, a0, a1) { this.target.arc(x, y, r, a0, a1); }
    };
    return { key, sink, draw: null, each: /** @type {(Path2D | null | undefined)[]} */ ([]), all: /** @type {Path2D | null} */ (null) };
  }

  /**
   * Feature i's path, or null when it's out of sight or has nothing to draw.
   * @param {number} i
   * @param {LayerView} view
   */
  featurePath(i, view) {
    const cache = this.paths(view);
    if (cache.each[i] !== undefined) return cache.each[i];
    const geometry = this.geometry(i, view.level), globe = view.globe;
    if (!geometry) return (cache.each[i] = null);
    if (globe) {
      const cap = this.cap(i);
      if (cap.radius < Math.PI) {
        const away = angle(cap.center, globe.facing);
        if (away - cap.radius > globe.reach) return (cache.each[i] = null);
        // Wholly in front, a feature needs no clipping, and is drawn from its vectors by the
        // matrix. Simplified (as it moves), d3's resampling would add nothing a moving picture
        // needs. In full, it's drawn so only where d3 would add no points either: d3 adds one
        // to a step whose arc strays more than 0.3 px from the straight line, which a step of
        // chord s strays by about radius * s^2 / 8 (and toward the rim, where the globe
        // foreshortens, d3 has other reasons to, so that's left to it). With the detailed
        // layers in view, a still globe took 70 ms to draw through d3 (#508).
        const front = view.level ? Math.PI / 2 - 1e-3 : Math.PI / 3;
        if (away + cap.radius < front) {
          const lines = this.lines(i, view.level);
          if (lines && (view.level || (lines.longest < 0.05 && globe.radius * lines.longest * lines.longest / 8 < 0.2))) return (cache.each[i] = drawLines(lines, globe));
        }
      }
    }
    if (!cache.draw) cache.draw = d3.geoPath(view.projection, cache.sink);
    const path = cache.sink.target = new Path2D();
    cache.draw(geometry);
    return (cache.each[i] = path);
  }

  // Feature i at a level as lines of vectors ({ lines: [{ points, closed }], longest }), or
  // null if it isn't made of lines or polygons
  lines(i, level) {
    if (!this.vectors.has(level)) this.vectors.set(level, []);
    const list = this.vectors.get(level);
    if (list[i] === undefined) list[i] = toLines(this.geometry(i, level));
    return list[i];
  }

  /**
   * All of its features in sight, as one path.
   * @param {LayerView} view
   */
  path(view) {
    const cache = this.paths(view);
    if (!cache.all) {
      const all = new Path2D();
      for (let i = 0; i < this.size; i++) {
        const path = this.featurePath(i, view);
        if (path) all.addPath(path);
      }
      cache.all = all;
    }
    return cache.all;
  }
}
