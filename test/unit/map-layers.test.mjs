// Unit tests for src/map-layers.js, the map view's layers of geography (#508): bounding caps
// for culling, simplification by level of detail, and the globe's quick projection.
// Run with: npm test
import test from 'node:test';
import assert from 'node:assert';
import * as d3Geo from 'd3-geo';

// src/map-layers.js reads d3-geo from the page's d3, as the lazy geo bundle provides it (#354)
globalThis.d3 = { ...d3Geo };
const { boundingCap, importances, levelFor, globeView, globePoint, MapLayer } = await import('../../src/map-layers.js');

const toVector = ([lon, lat]) => {
  const l = lon * Math.PI / 180, p = lat * Math.PI / 180;
  return [Math.cos(p) * Math.cos(l), Math.cos(p) * Math.sin(l), Math.sin(p)];
};
const angle = (a, b) => Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])));
// A ring around [lon, lat], n points (and the first again), wound as d3 wants (clockwise)
const circle = ([lon, lat], radius, n) => {
  const ring = d3Geo.geoCircle().center([lon, lat]).radius(radius).precision(360 / n)().coordinates[0];
  return ring;
};
// A jagged ring: a circle with every other point pulled in
const jagged = (center, radius, n, depth) => circle(center, radius, n).map((p, i, all) => {
  if (i % 2 === 0 || i === all.length - 1) return p;
  return d3Geo.geoInterpolate(center, p)(1 - depth);
});

test('a cap holds all of a geometry\'s points, and one wider than a hemisphere culls nothing', () => {
  const ring = circle([-100, 40], 5, 64);
  const cap = boundingCap({ type: 'Polygon', coordinates: [ring] });
  ring.forEach(p => assert.ok(angle(cap.center, toVector(p)) <= cap.radius + 1e-12));
  assert.ok(cap.radius < 6 * Math.PI / 180);
  const line = boundingCap({ type: 'LineString', coordinates: [[-170, 0], [170, 0]] });
  assert.ok(line.radius < 11 * Math.PI / 180, 'across the antimeridian, the cap is small');
  assert.strictEqual(boundingCap({ type: 'LineString', coordinates: [[0, 0], [120, 0], [240, 0]] }).radius, Math.PI);
  assert.strictEqual(boundingCap({ type: 'Sphere' }).radius, Math.PI);
  assert.strictEqual(boundingCap(null).radius, Math.PI);
  const collection = boundingCap({ type: 'GeometryCollection', geometries: [{ type: 'Point', coordinates: [10, 10] }, { type: 'Point', coordinates: [12, 10] }] });
  assert.ok(Math.abs(collection.radius - Math.PI / 180) < 1e-3);
});

test('importances keep the ends, keep a ring a triangle at least, and nest', () => {
  const ring = jagged([20, 50], 3, 200, 0.2);
  const importance = importances(ring, true);
  assert.strictEqual(importance.length, ring.length);
  assert.strictEqual(importance[0], Infinity);
  assert.strictEqual(importance[ring.length - 1], Infinity);
  assert.ok(importance.filter(x => x === Infinity).length >= 4, 'a ring keeps at least four positions');
  // A coarser tolerance keeps a subset of a finer one
  const kept = tolerance => new Set([...importance.keys()].filter(i => importance[i] >= tolerance));
  const fine = kept(1e-4), coarse = kept(1e-2);
  assert.ok(coarse.size < fine.size);
  coarse.forEach(i => assert.ok(fine.has(i)));
  // A straight line's middle points matter hardly at all (the chord cuts under the arc)
  const line = importances([[0, 0], [1, 0], [2, 0], [3, 0]], false);
  assert.deepStrictEqual([...line].map(x => x === Infinity ? 'end' : x < 5e-4), ['end', true, true, 'end']);
  assert.deepStrictEqual([...importances([[0, 0], [1, 1]], false)], [Infinity, Infinity]);
});

test('levelFor picks the coarsest level within the tolerance, and full detail past the finest', () => {
  assert.strictEqual(levelFor(0), 0);
  assert.strictEqual(levelFor(NaN), 0);
  assert.strictEqual(levelFor(1e-9), 0);
  assert.strictEqual(levelFor(0.001), 10);
  assert.ok(Math.pow(2, -levelFor(0.003)) <= 0.003);
  assert.ok(Math.pow(2, -(levelFor(0.003) - 1)) > 0.003);
  assert.strictEqual(levelFor(5), 1);
});

test('a layer simplifies within its tolerance, keeps each polygon wound as it was, and leaves the data alone', () => {
  const ring = jagged([-90, 35], 2, 400, 0.01);
  const data = { type: 'FeatureCollection', features: [
    { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } },
    { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [1, 2] } },
    { type: 'Feature', properties: {}, geometry: null }
  ] };
  const before = JSON.stringify(data);
  const layer = new MapLayer(data);
  assert.strictEqual(layer.size, 3);
  assert.strictEqual(layer.geometry(0, 0), data.features[0].geometry);
  const level = 9, tolerance = Math.pow(2, -level);
  const simple = layer.geometry(0, level);
  assert.ok(simple.coordinates[0].length < ring.length / 4, 'it drops most of the points');
  assert.ok(simple.coordinates[0].length >= 4);
  // Every dropped point is within the tolerance of the simplified outline (as chords on the sphere)
  const outline = simple.coordinates[0].map(toVector);
  const near = p => outline.slice(1).some((b, i) => {
    const a = outline[i], v = toVector(p), d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], len = d[0] ** 2 + d[1] ** 2 + d[2] ** 2;
    const t = Math.max(0, Math.min(1, ((v[0] - a[0]) * d[0] + (v[1] - a[1]) * d[1] + (v[2] - a[2]) * d[2]) / len));
    return Math.hypot(v[0] - a[0] - t * d[0], v[1] - a[1] - t * d[1], v[2] - a[2] - t * d[2]) <= tolerance + 1e-12;
  });
  ring.forEach(p => assert.ok(near(p)));
  assert.ok(d3Geo.geoArea(simple) < 2 * Math.PI, 'still the small side of the sphere');
  assert.ok(Math.abs(d3Geo.geoArea(simple) - d3Geo.geoArea(data.features[0])) < 0.05 * d3Geo.geoArea(data.features[0]));
  assert.strictEqual(layer.geometry(0, level), simple, 'kept for the next frame');
  assert.deepStrictEqual(layer.geometry(1, level), data.features[1].geometry);
  assert.strictEqual(layer.geometry(2, level), null);
  assert.strictEqual(JSON.stringify(data), before);
  // A polygon too small for the level is left out, and setData starts afresh
  const tiny = new MapLayer({ type: 'Feature', properties: {}, geometry: { type: 'MultiPolygon', coordinates: [[circle([0, 0], 1e-4, 8)], [ring]] } });
  assert.ok(tiny.geometry(0, 3).coordinates.length <= 2);
  tiny.setData({ type: 'LineString', coordinates: [[0, 0], [0.5, 1e-6], [1, 0]] });
  assert.strictEqual(tiny.size, 1);
  assert.strictEqual(tiny.geometry(0, 10).coordinates.length, 2);
});

test('the globe\'s quick projection puts points where d3 does, turned any way', () => {
  for (const rotate of [[0, 0, 0], [100, -30, 0], [-75.5, 38.2, 0], [12, 70, 25]]) {
    const projection = d3Geo.geoOrthographic().clipAngle(90).scale(431.7).translate([700, 420]).rotate(rotate);
    const view = globeView(projection, Math.PI / 2);
    const facing = [-rotate[0], -rotate[1]];
    for (const p of [[0, 0], [-120, 30], [45, -60], [170, 10], facing, [facing[0] + 20, facing[1] - 10]]) {
      if (d3Geo.geoDistance(p, facing) >= Math.PI / 2) continue;
      const [x, y] = globePoint(view, p), [ex, ey] = projection(p);
      assert.ok(Math.abs(x - ex) < 1e-6 && Math.abs(y - ey) < 1e-6, `${p} under ${rotate}: ${[x, y]} vs ${[ex, ey]}`);
    }
    assert.ok(angle(view.facing, toVector(facing)) < 1e-6);
  }
});
