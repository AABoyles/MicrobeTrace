// Unit tests for src/geodata.js (#504): the tile scheme, which tiles a view needs, checking a
// manifest and tiles (loaded data, so hostile), and the loader that fetches, caches and stands a
// coarser tile in for one still loading. The fetch is a stand-in; nothing goes to the network.
// Run with: npm test
import test from 'node:test';
import assert from 'node:assert';
import { geoMercator, geoOrthographic } from 'd3-geo';
import {
  tileBounds, tileSize, columns, rows, tilesFor, idealLevel, encodeBits, decodeBits,
  readManifest, readTile, viewOf, createGeodata, MAX_TILES_PER_LAYER
} from '../../src/geodata.js';

test('the tiles of a level cover the world without overlapping', () => {
  assert.strictEqual(tileSize(0), 180);
  assert.deepStrictEqual([columns(0), rows(0)], [2, 1]);
  assert.deepStrictEqual([columns(3), rows(3)], [16, 8]);
  assert.deepStrictEqual(tileBounds(0, 0, 0), [[-180, -90], [0, 90]]);
  assert.deepStrictEqual(tileBounds(2, 5, 1), [[45, 0], [90, 45]]);
});

test('a view needs the tiles under it, across the antimeridian too', () => {
  // Level 2 (45 degrees): the Mediterranean and the Sahara are tiles x 3 and 4 of row 1
  assert.deepStrictEqual(tilesFor([[-10, 5], [20, 40]], 2), [[3, 1], [4, 1]]);
  // From 170 E to 170 W: the last column and the first
  assert.deepStrictEqual(tilesFor([[170, 10], [-170, 20]], 2).map(([x]) => x), [7, 0]);
  // The whole world
  assert.strictEqual(tilesFor([[-180, -90], [180, 90]], 1).length, 8);
  // A view on a tile's edge doesn't take the next tile
  assert.deepStrictEqual(tilesFor([[0, 0], [45, 45]], 2), [[4, 1]]);
});

test('the level for a view grows by one each time it zooms in twice as far', () => {
  const z = idealLevel(0.1);
  assert.strictEqual(idealLevel(0.05), z + 1);
  assert.strictEqual(idealLevel(0.025), z + 2);
  // A 1,000 pixel wide world is below level 0: the detailed layers wait for a closer view
  assert.ok(idealLevel(0.36) < 0);
  assert.strictEqual(idealLevel(NaN), -Infinity);
  assert.strictEqual(idealLevel(0), -Infinity);
});

test('a bit set says which tiles exist, and is refused at the wrong length', () => {
  const bits = encodeBits([0, 5, 31], 32);
  const has = decodeBits(bits, 32);
  assert.deepStrictEqual([0, 1, 5, 31, 32, -1].map(has), [true, false, true, true, false, false]);
  assert.throws(() => decodeBits(bits, 64));
});

const manifest = (layers, extra = {}) => ({ format: 1, version: 'ne-test-1', source: 'Natural Earth', attribution: 'Made with Natural Earth.', layers, ...extra });
const level = (z, indices) => encodeBits(indices, columns(z) * rows(z));

test('a manifest is checked before it is used', () => {
  const read = readManifest(manifest({ land: { levels: { 2: level(2, [12]), 3: level(3, []) } } }));
  assert.deepStrictEqual([read.layers.land.minLevel, read.layers.land.maxLevel], [2, 3]);
  assert.strictEqual(read.layers.land.tiles[2](12), true);
  // The placeholder ensure-built.js writes: no layers
  assert.deepStrictEqual(readManifest({ format: 1, layers: null }).layers, {});
  for (const bad of [
    null, 'x', { format: 2 },
    manifest({ land: { levels: { 2: 'AA==' } } }, { version: '../../evil' }),
    manifest({}, { version: '.hidden' }),
    manifest({ scripts: { levels: { 0: level(0, []) } } }),
    manifest({ land: { levels: { 2: level(2, []), 4: level(4, []) } } }),
    manifest({ land: { levels: { 99: 'AA==' } } }),
    manifest({ land: { levels: { 3: 'AA==' } } }),
    manifest({ land: {} }),
  ]) assert.throws(() => readManifest(bad), JSON.stringify(bad));
});

test('a tile is checked, and only what its layer may hold is kept', () => {
  const tile = readTile({
    type: 'FeatureCollection',
    features: [{ type: 'Feature', properties: { name: '<img src=x onerror=alert(1)>', rank: 1, population: 5, extra: 'x', ['__proto__']: { polluted: true } }, geometry: { type: 'Point', coordinates: [2.35, 48.86, 35] } }]
  }, 'cities');
  assert.deepStrictEqual(tile.features[0].properties, { name: '<img src=x onerror=alert(1)>', rank: 1, population: 5 });
  assert.deepStrictEqual(tile.features[0].geometry.coordinates, [2.35, 48.86]);
  assert.strictEqual({}.polluted, undefined);
  const line = readTile({ type: 'FeatureCollection', features: [{ geometry: { type: 'MultiLineString', coordinates: [[[0, 0], [1, 1]]] } }] }, 'rivers');
  assert.deepStrictEqual(line.features[0].properties, {});
  for (const [bad, layer] of [
    [{ type: 'FeatureCollection', features: [{ geometry: { type: 'Point', coordinates: [0, 0] } }] }, 'land'],
    [{ type: 'FeatureCollection', features: [{ geometry: { type: 'Point', coordinates: [500, 0] } }] }, 'cities'],
    [{ type: 'FeatureCollection', features: [{ geometry: { type: 'Point', coordinates: ['1', 0] } }] }, 'cities'],
    [{ type: 'FeatureCollection', features: [{ geometry: { type: 'LineString', coordinates: 'nope' } }] }, 'rivers'],
    [{ type: 'FeatureCollection', features: [{ geometry: { type: 'GeometryCollection', geometries: [] } }] }, 'rivers'],
    [{ type: 'Feature' }, 'rivers'],
    [{ type: 'FeatureCollection', features: [] }, 'unknown'],
  ]) assert.throws(() => readTile(bad, layer), JSON.stringify(bad));
});

test('a view is measured from its projection: where it looks and how far in', () => {
  const projection = geoMercator().scale(1000 / (2 * Math.PI)).translate([500, 300]).precision(0);
  const world = viewOf(projection, 1000, 600);
  assert.ok(Math.abs(world.degreesPerPixel - 0.36) < 0.01, String(world.degreesPerPixel));
  // Zoomed in on Paris, 1,024 times
  projection.scale(1024 * 1000 / (2 * Math.PI)).center([2.35, 48.86]).translate([500, 300]);
  const paris = viewOf(projection, 1000, 600);
  const [[w, s], [e, n]] = paris.bounds;
  assert.ok(w < 2.35 && e > 2.35 && s < 48.86 && n > 48.86, JSON.stringify(paris.bounds));
  assert.ok(e - w < 2, 'a narrow view');
  assert.ok(idealLevel(paris.degreesPerPixel) >= 5);
  // A globe facing the Pacific crosses the antimeridian
  const globe = geoOrthographic().rotate([-180, 0]).scale(300).translate([300, 300]).clipAngle(90);
  const pacific = viewOf(globe, 600, 600);
  assert.ok(pacific.bounds[0][0] > pacific.bounds[1][0], 'west is east of east: across 180');
  // A projection with no inverse, or a view with no size, measures nothing
  assert.strictEqual(viewOf({}, 100, 100), null);
  assert.strictEqual(viewOf(projection, 0, 100), null);
});

// A stand-in server: the manifest and a few tiles, counting what is asked for
function server(files) {
  const asked = [];
  const fetch = async url => {
    asked.push(url);
    if (!(url in files)) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(files[url])) };
  };
  return { fetch, asked };
}
const tileOf = (lon, lat) => ({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'MultiPolygon', coordinates: [[[[lon, lat], [lon, lat + 1], [lon + 1, lat + 1], [lon + 1, lat], [lon, lat]]]] } }] });
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

test('the loader asks only for tiles that exist in view, keeps them, and stands a coarser tile in (#504)', async () => {
  // Land at level 2 and 3; the view is Western Europe at level 3
  const z2 = [3 + 1 * columns(2), 4 + 1 * columns(2)];
  const z3 = [7 + 2 * columns(3), 8 + 2 * columns(3), 7 + 3 * columns(3), 8 + 3 * columns(3)];
  const files = {
    'geodata/manifest.json': manifest({ land: { levels: { 2: level(2, z2), 3: level(3, z3.slice(0, 3)) } } }),
    'geodata/ne-test-1/land/2/3/1.json': tileOf(-10, 40),
    'geodata/ne-test-1/land/2/4/1.json': tileOf(10, 40),
    'geodata/ne-test-1/land/3/7/2.json': tileOf(-10, 40),
    // (3/8/2 is missing on the server, so asking fails)
    'geodata/ne-test-1/land/3/7/3.json': { type: 'FeatureCollection', features: [{ geometry: { type: 'Point', coordinates: [0, 0] } }] },
  };
  const { fetch, asked } = server(files);
  let loads = 0;
  const geodata = createGeodata({ fetch, onLoad: () => loads++ });
  const view = level => ({ bounds: [[-20, 10], [20, 70]], degreesPerPixel: 180 / 2 ** level / 600 });
  assert.deepStrictEqual(geodata.want(view(3), ['land']), {});
  await settle();
  assert.strictEqual(geodata.status, 'ready');
  // First the coarser level, so it can stand in
  let out = geodata.want(view(2), ['land', 'cities']);
  assert.deepStrictEqual(Object.keys(out), ['land']);
  assert.strictEqual(out.land.complete, false);
  await settle(); await settle();
  out = geodata.want(view(2), ['land']);
  assert.strictEqual(out.land.complete, true);
  assert.strictEqual(out.land.tiles.length, 2);
  // Then zoomed in: the level 3 tiles load; until each is in, its level 2 parent is drawn
  out = geodata.want(view(3), ['land']);
  assert.strictEqual(out.land.level, 3);
  assert.strictEqual(out.land.complete, false);
  assert.ok(out.land.tiles.length >= 1, 'the parents stand in');
  await settle(); await settle(); await settle();
  out = geodata.want(view(3), ['land']);
  // 3/7/2 loaded; 3/7/3 was refused by the checks and the third doesn't exist on the server:
  // both are drawn from their parent, and never asked for again
  assert.strictEqual(out.land.complete, false);
  const before = asked.length;
  geodata.want(view(3), ['land']);
  await settle();
  assert.strictEqual(asked.length, before, 'failed tiles are not asked for again');
  // No tile outside the manifest's bit sets was ever asked for
  assert.ok(asked.every(url => url === 'geodata/manifest.json' || url in files || url === 'geodata/ne-test-1/land/3/8/2.json'), asked.join(' '));
  assert.ok(loads > 0);
});

test('without detailed data, the loader says so and asks for nothing more (#504)', async () => {
  const { fetch, asked } = server({ 'geodata/manifest.json': { format: 1, layers: null } });
  const geodata = createGeodata({ fetch });
  geodata.want({ bounds: [[-10, 40], [10, 50]], degreesPerPixel: 0.001 }, ['land']);
  await settle();
  assert.strictEqual(geodata.status, 'missing');
  assert.deepStrictEqual(geodata.want({ bounds: [[-10, 40], [10, 50]], degreesPerPixel: 0.001 }, ['land']), {});
  assert.deepStrictEqual(asked, ['geodata/manifest.json']);
  // A server with no manifest at all is the same
  const none = createGeodata({ fetch: server({}).fetch });
  await none.loadManifest();
  assert.strictEqual(none.status, 'missing');
});

test('a view too wide for a layer\'s finest level uses a coarser one, and a layer it is too far out for is left out', async () => {
  const all = z => level(z, [...Array(columns(z) * rows(z)).keys()]);
  const { fetch } = server({ 'geodata/manifest.json': manifest({ roads: { levels: { 3: all(3), 4: all(4), 5: all(5) } } }) });
  const geodata = createGeodata({ fetch });
  await geodata.loadManifest();
  // A wide view zoomed to level 5 would need hundreds of tiles: it falls back to fewer, bigger ones
  const out = geodata.want({ bounds: [[-180, -80], [180, 80]], degreesPerPixel: 180 / 2 ** 5 / 600 }, ['roads']);
  assert.ok(!out.roads || out.roads.level < 5);
  const near = geodata.want({ bounds: [[0, 40], [10, 50]], degreesPerPixel: 180 / 2 ** 5 / 600 }, ['roads']);
  assert.strictEqual(near.roads.level, 5);
  assert.ok(MAX_TILES_PER_LAYER >= 16);
  // Out at level 1, the roads (from level 3) aren't drawn at all
  assert.deepStrictEqual(geodata.want({ bounds: [[0, 40], [10, 50]], degreesPerPixel: 180 / 2 / 600 }, ['roads']), {});
});
