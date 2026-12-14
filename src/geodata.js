// @ts-check
// The map's detailed geodata (#504): provinces and states worldwide, cities, rivers, lakes, roads,
// railways and finer coasts and borders, cut into tiles by zoom level. scripts/build-geodata.js
// makes them from Natural Earth into geodata/ (built, not committed, like dist/), and a release
// archive carries them. Without them the map draws the small outlines in data/ alone, and says so.
//
// This module picks the tiles a view needs (by the part of the world it shows and how far it is
// zoomed in), fetches them from this site (the CSP allows no other), checks them, and keeps the
// recent ones. It draws nothing: the map view does. The build script uses the same tile scheme
// (tileBounds, the bit sets), so the two can't disagree about where a tile is.
//
// An ES module with no globals; the unit tests import it in Node.

// The tiles: at level z, a tile is 180 / 2^z degrees square, so the world is 2^(z+1) tiles across
// and 2^z down. Tile (z, x, y) starts at longitude -180 + x * size and latitude 90 - y * size.
export const tileSize = (/** @type {number} */ z) => 180 / 2 ** z;
export const columns = (/** @type {number} */ z) => 2 ** (z + 1);
export const rows = (/** @type {number} */ z) => 2 ** z;

/** @returns {[[number, number], [number, number]]} the tile's [[west, south], [east, north]] */
export function tileBounds(/** @type {number} */ z, /** @type {number} */ x, /** @type {number} */ y) {
  const s = tileSize(z);
  return [[-180 + x * s, 90 - (y + 1) * s], [-180 + (x + 1) * s, 90 - y * s]];
}

// How many screen pixels a tile should span, about: the level for a view is the one whose tiles
// are between TILE_PIXELS and twice that across, so a view needs a handful of them.
export const TILE_PIXELS = 512;

// The level whose tiles suit a view that shows degreesPerPixel degrees of longitude in a pixel
// (may be below 0 or above the deepest level built: the caller clamps it to a layer's levels)
export function idealLevel(/** @type {number} */ degreesPerPixel) {
  if (!(degreesPerPixel > 0) || !isFinite(degreesPerPixel)) return -Infinity;
  return Math.floor(Math.log2(180 / (degreesPerPixel * TILE_PIXELS)));
}

/**
 * The tiles of level z that cover bounds ([[west, south], [east, north]], in degrees; west may be
 * more than east when the view crosses the antimeridian), as [x, y] pairs.
 * @returns {Array<[number, number]>}
 */
export function tilesFor(/** @type {number[][]} */ bounds, /** @type {number} */ z) {
  const s = tileSize(z), cols = columns(z), n = rows(z);
  const [[west, south], [east, north]] = bounds;
  const clampY = (/** @type {number} */ v) => Math.max(0, Math.min(n - 1, v));
  const y0 = clampY(Math.floor((90 - Math.min(90, north)) / s));
  const y1 = clampY(Math.ceil((90 - Math.max(-90, south)) / s) - 1);
  const column = (/** @type {number} */ lon) => Math.max(0, Math.min(cols - 1, Math.floor((lon + 180) / s)));
  /** @type {number[]} */
  let xs = [];
  if (east - west >= 360 || !isFinite(west) || !isFinite(east)) xs = [...Array(cols).keys()];
  else {
    const w = column(Math.max(-180, west)), e = column(Math.min(180, east) - 1e-9);
    if (west <= east) for (let x = w; x <= e; x++) xs.push(x);
    else {
      // Across the antimeridian: from the west edge to 180, then from -180 to the east edge
      for (let x = w; x < cols; x++) xs.push(x);
      for (let x = 0; x <= e; x++) xs.push(x);
    }
  }
  /** @type {Array<[number, number]>} */
  const tiles = [];
  for (let y = y0; y <= y1; y++) xs.forEach(x => tiles.push([x, y]));
  return tiles;
}

// Which tiles of a level exist is a bit set (bit x + y * columns), written as base64 in the
// manifest, so empty tiles (the open sea) are never asked for and the manifest stays small
export function encodeBits(/** @type {Iterable<number>} */ indices, /** @type {number} */ size) {
  const bytes = new Uint8Array(Math.ceil(size / 8));
  for (const i of indices) bytes[i >> 3] |= 1 << (i & 7);
  let text = '';
  bytes.forEach(b => text += String.fromCharCode(b));
  return btoa(text);
}
export function decodeBits(/** @type {string} */ base64, /** @type {number} */ size) {
  const text = atob(base64);
  if (text.length !== Math.ceil(size / 8)) throw new Error('The bit set is the wrong length');
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return (/** @type {number} */ i) => i >= 0 && i < size && (bytes[i >> 3] & (1 << (i & 7))) !== 0;
}

// The layers, how each is drawn (a fill, lines or points), and which properties its tiles may
// carry. A manifest may hold any of them; one it names that isn't here is refused.
/** @type {Record<string, { kind: 'polygon' | 'line' | 'point', properties: Record<string, 'string' | 'number'> }>} */
export const LAYERS = {
  land: { kind: 'polygon', properties: {} },
  lakes: { kind: 'polygon', properties: {} },
  coastline: { kind: 'line', properties: {} },
  borders: { kind: 'line', properties: {} },
  admin1: { kind: 'line', properties: {} },
  rivers: { kind: 'line', properties: { rank: 'number' } },
  roads: { kind: 'line', properties: { rank: 'number' } },
  railways: { kind: 'line', properties: {} },
  cities: { kind: 'point', properties: { name: 'string', rank: 'number', population: 'number' } },
  airports: { kind: 'point', properties: { name: 'string', code: 'string', rank: 'number' } },
  ports: { kind: 'point', properties: { name: 'string', rank: 'number' } },
  urban: { kind: 'polygon', properties: {} },
};
const GEOMETRIES = { polygon: ['Polygon', 'MultiPolygon'], line: ['LineString', 'MultiLineString'], point: ['Point', 'MultiPoint'] };
const MAX_LEVEL = 12, MAX_FEATURES = 50000, MAX_POINTS = 2000000;

/**
 * @typedef {{ minLevel: number, maxLevel: number, tiles: Record<number, (i: number) => boolean> }} LayerInfo
 * @typedef {{ version: string, source: string, attribution: string, layers: Record<string, LayerInfo>, postcodes: string[] }} Manifest
 */

// Checks a manifest (loaded data, so hostile until checked) and returns what the loader uses of
// it, or throws. The version names the folder the tiles are in, so it is held to safe characters.
// A manifest with no layers is a placeholder: the build that writes one (scripts/ensure-built.js)
// says no detailed data was built, and the map says so.
/** @returns {Manifest} */
export function readManifest(/** @type {any} */ json) {
  if (!json || typeof json !== 'object' || json.format !== 1) throw new Error('Not a geodata manifest (format 1)');
  const text = (/** @type {any} */ v) => typeof v === 'string' ? v.slice(0, 500) : '';
  /** @type {Manifest} */
  const manifest = { version: '', source: text(json.source), attribution: text(json.attribution), layers: {}, postcodes: [] };
  if (json.layers == null) return manifest;
  if (typeof json.version !== 'string' || !/^[A-Za-z0-9._-]{1,64}$/.test(json.version) || json.version.startsWith('.')) throw new Error('The geodata manifest has no usable version');
  manifest.version = json.version;
  if (typeof json.layers !== 'object') throw new Error('The geodata manifest has no layers');
  // The countries with a file of postcodes (#521), by their id in data/countries.json, which also
  // names the file: so three capitals, or the list is refused
  if (json.postcodes != null) {
    if (!Array.isArray(json.postcodes) || json.postcodes.length > 400 || !json.postcodes.every((/** @type {any} */ id) => typeof id === 'string' && /^[A-Z]{3}$/.test(id))) throw new Error('The geodata manifest has a bad list of postcodes');
    manifest.postcodes = json.postcodes.slice();
  }
  for (const [name, layer] of Object.entries(json.layers)) {
    if (!Object.hasOwn(LAYERS, name)) throw new Error('Unknown geodata layer: ' + name.slice(0, 40));
    if (!layer || typeof layer !== 'object' || !layer.levels || typeof layer.levels !== 'object') throw new Error('Geodata layer ' + name + ' has no levels');
    /** @type {Record<number, (i: number) => boolean>} */
    const tiles = {};
    for (const [key, bits] of Object.entries(layer.levels)) {
      const z = Number(key);
      if (!Number.isInteger(z) || z < 0 || z > MAX_LEVEL || typeof bits !== 'string') throw new Error('Geodata layer ' + name + ' has a bad level');
      tiles[z] = decodeBits(bits, columns(z) * rows(z));
    }
    const levels = Object.keys(tiles).map(Number);
    if (!levels.length) continue;
    // The levels must run without a gap, so every level between has tiles to stand in
    const minLevel = Math.min(...levels), maxLevel = Math.max(...levels);
    if (levels.length !== maxLevel - minLevel + 1) throw new Error('Geodata layer ' + name + ' skips a level');
    manifest.layers[name] = { minLevel, maxLevel, tiles };
  }
  return manifest;
}

const finite = (/** @type {any} */ v, /** @type {number} */ limit) => typeof v === 'number' && isFinite(v) && Math.abs(v) <= limit;
// A position, checked and copied
function position(/** @type {any} */ p, /** @type {{ n: number }} */ count) {
  if (!Array.isArray(p) || p.length < 2 || !finite(p[0], 180.5) || !finite(p[1], 90.5)) throw new Error('A geodata tile has a bad position');
  if (++count.n > MAX_POINTS) throw new Error('A geodata tile is too big');
  return [p[0], p[1]];
}
const list = (/** @type {any} */ v, /** @type {(x: any) => any} */ each) => {
  if (!Array.isArray(v)) throw new Error('A geodata tile has a bad geometry');
  return v.map(each);
};

// Checks a tile of a layer (loaded data, so hostile until checked) and returns a clean copy:
// a FeatureCollection of the geometries the layer's kind allows, with only the properties it
// declares, of the right types. Anything else in the file is left behind; anything wrong throws.
export function readTile(/** @type {any} */ json, /** @type {string} */ layer) {
  const spec = LAYERS[layer];
  if (!spec) throw new Error('Unknown geodata layer');
  if (!json || json.type !== 'FeatureCollection' || !Array.isArray(json.features) || json.features.length > MAX_FEATURES) throw new Error('A geodata tile is not a FeatureCollection');
  const count = { n: 0 };
  const pos = (/** @type {any} */ p) => position(p, count);
  const line = (/** @type {any} */ l) => list(l, pos);
  const polygon = (/** @type {any} */ p) => list(p, line);
  /** @type {Record<string, (c: any) => any>} */
  const read = { Point: pos, MultiPoint: line, LineString: line, MultiLineString: polygon, Polygon: polygon, MultiPolygon: (/** @type {any} */ m) => list(m, polygon) };
  const features = json.features.map((/** @type {any} */ f) => {
    const g = f && f.geometry;
    if (!g || !GEOMETRIES[spec.kind].includes(g.type)) throw new Error('A geodata tile has the wrong kind of geometry');
    /** @type {Record<string, string | number>} */
    const properties = {};
    const given = f.properties && typeof f.properties === 'object' ? f.properties : {};
    for (const [key, type] of Object.entries(spec.properties)) {
      const v = Object.hasOwn(given, key) ? given[key] : undefined;
      if (type === 'string' && typeof v === 'string') properties[key] = v.slice(0, 200);
      if (type === 'number' && typeof v === 'number' && isFinite(v)) properties[key] = v;
    }
    return { type: 'Feature', properties, geometry: { type: g.type, coordinates: read[g.type](g.coordinates) } };
  });
  return { type: 'FeatureCollection', features };
}

/**
 * The part of the world a projection shows on a w by h canvas, and how many degrees of longitude
 * a pixel at its middle spans: { bounds: [[west, south], [east, north]], degreesPerPixel }, or
 * null when the view shows nothing it can measure. Found by turning a grid of screen points back
 * into places (projection.invert), so it works for any projection; a view that reaches past
 * both sides of the antimeridian is taken as all the way round.
 * @param {{ invert?: (p: [number, number]) => [number, number] | null }} projection
 */
export function viewOf(projection, /** @type {number} */ w, /** @type {number} */ h, steps = 12) {
  if (!projection.invert || !(w > 0) || !(h > 0)) return null;
  const invert = /** @type {(p: [number, number]) => [number, number] | null} */ (projection.invert);
  const places = [];
  for (let i = 0; i <= steps; i++) for (let j = 0; j <= steps; j++) {
    const p = invert([w * i / steps, h * j / steps]);
    if (p && isFinite(p[0]) && isFinite(p[1]) && Math.abs(p[1]) <= 90) places.push(p);
  }
  if (!places.length) return null;
  let south = 90, north = -90;
  places.forEach(p => { south = Math.min(south, p[1]); north = Math.max(north, p[1]); });
  // The longitudes, as the smallest arc that holds them all: the widest gap between neighbours
  // (going round) is what the view doesn't show
  const lons = places.map(p => ((p[0] + 540) % 360) - 180).sort((a, b) => a - b);
  let gap = lons[0] + 360 - lons[lons.length - 1], west = lons[0], east = lons[lons.length - 1];
  for (let i = 1; i < lons.length; i++) {
    if (lons[i] - lons[i - 1] > gap) {
      gap = lons[i] - lons[i - 1];
      west = lons[i];
      east = lons[i - 1];
    }
  }
  // A grid's points can step over a tile; widen by one step's worth so the edges are covered
  const pad = Math.min(5, Math.max(360 - gap, north - south) / steps);
  if (gap < 2 * 360 / steps) { west = -180; east = 180; }
  else { west -= pad; east += pad; }
  south = Math.max(-90, south - pad);
  north = Math.min(90, north + pad);
  // How far a pixel reaches over the ground (in degrees of a great circle), at the middle and
  // halfway to two corners: the coarsest of them, so a flat map that shows the far north at its
  // middle (where Mercator stretches the land) isn't taken for one zoomed in, and loads only what
  // the rest of the view needs. A place off the world (past the globe's rim) is skipped.
  let degreesPerPixel = NaN;
  for (const [x, y] of [[w / 2, h / 2], [w / 4, h / 4], [3 * w / 4, 3 * h / 4]]) {
    const a = invert([x - 0.5, y]), b = invert([x + 0.5, y]);
    if (a && b && isFinite(a[0]) && isFinite(b[0])) {
      const d = Math.abs(((b[0] - a[0] + 540) % 360) - 180) * Math.cos(((a[1] + b[1]) / 2) * Math.PI / 180) || Math.abs(b[1] - a[1]);
      if (d > 0 && !(d <= degreesPerPixel)) degreesPerPixel = d;
    }
  }
  if (!(degreesPerPixel > 0)) return null;
  return { bounds: [[west, south], [east, north]], degreesPerPixel };
}

// The most tiles of one layer a view asks for at once: past this, it uses a coarser level
export const MAX_TILES_PER_LAYER = 48;

/**
 * Loads tiles for the map view. `fetch` is the page's (a test passes its own); `base` is the
 * folder holding manifest.json. onLoad is called when a tile arrives, so the view can draw again.
 * @param {{ fetch?: typeof globalThis.fetch, base?: string, onLoad?: () => void, cacheSize?: number, parallel?: number }} [options]
 */
export function createGeodata(options = {}) {
  const get = options.fetch || ((/** @type {any} */ url, /** @type {any} */ init) => globalThis.fetch(url, init));
  const base = options.base || 'geodata/';
  const cacheSize = options.cacheSize || 600, parallel = options.parallel || 6;
  let onLoad = options.onLoad || (() => {});
  /** @type {Manifest | null} */
  let manifest = null;
  /** @type {'loading' | 'ready' | 'missing'} */
  let status = 'loading';
  /** @type {Promise<Manifest | null> | null} */
  let manifestRequest = null;
  // Loaded tiles by key (layer/z/x/y), oldest first: a hit moves a tile to the end
  /** @type {Map<string, any>} */
  const cache = new Map();
  // Tiles that couldn't be loaded aren't asked for again in this session
  const failed = new Set();
  /** @type {string[]} */
  let queue = [];
  const loading = new Set();

  function loadManifest() {
    if (!manifestRequest) {
      manifestRequest = Promise.resolve()
        .then(() => get(base + 'manifest.json'))
        .then(response => {
          if (!response.ok) throw new Error('HTTP ' + response.status);
          return response.json();
        })
        .then(json => {
          manifest = readManifest(json);
          status = Object.keys(manifest.layers).length ? 'ready' : 'missing';
          return manifest;
        })
        .catch(() => {
          status = 'missing';
          manifest = null;
          return null;
        })
        .then(m => { onLoad(); return m; });
    }
    return manifestRequest;
  }

  const keyOf = (/** @type {string} */ layer, /** @type {number} */ z, /** @type {number} */ x, /** @type {number} */ y) => layer + '/' + z + '/' + x + '/' + y;
  const hit = (/** @type {string} */ key) => {
    const tile = cache.get(key);
    if (tile !== undefined) { cache.delete(key); cache.set(key, tile); }
    return tile;
  };

  function pump() {
    while (loading.size < parallel && queue.length) {
      const key = /** @type {string} */ (queue.shift());
      if (cache.has(key) || loading.has(key) || failed.has(key) || !manifest) continue;
      const version = manifest.version;
      const [layer] = key.split('/');
      loading.add(key);
      Promise.resolve()
        .then(() => get(base + version + '/' + key + '.json'))
        .then(response => {
          if (!response.ok) throw new Error('HTTP ' + response.status);
          return response.json();
        })
        .then(json => {
          cache.set(key, readTile(json, layer));
          while (cache.size > cacheSize) cache.delete(/** @type {string} */ (cache.keys().next().value));
        })
        .catch(() => failed.add(key))
        .finally(() => {
          loading.delete(key);
          pump();
          onLoad();
        });
    }
  }

  /**
   * What to draw of each layer for a view ({ bounds, degreesPerPixel }, see viewOf): for each
   * named layer that has data at this zoom, the loaded tiles (FeatureCollections) that cover the
   * view, and whether they are all at the level wanted (complete). A tile still loading is stood
   * in for by a loaded tile of a coarser level that covers it, if there is one. Asks for the
   * missing tiles, the ones in view first; onLoad says when each arrives.
   * @returns {Record<string, { level: number, tiles: any[], complete: boolean }>}
   */
  function want(/** @type {{ bounds: number[][], degreesPerPixel: number } | null} */ view, /** @type {string[]} */ layers) {
    if (status === 'loading') loadManifest();
    /** @type {Record<string, { level: number, tiles: any[], complete: boolean }>} */
    const out = {};
    if (!manifest || !view) return out;
    const ideal = idealLevel(view.degreesPerPixel);
    /** @type {string[]} */
    const missing = [];
    layers.forEach(name => {
      const info = manifest && manifest.layers[name];
      if (!info || ideal < info.minLevel) return;
      let z = Math.min(ideal, info.maxLevel);
      let tiles = tilesFor(view.bounds, z);
      while (tiles.length > MAX_TILES_PER_LAYER && z > info.minLevel) tiles = tilesFor(view.bounds, --z);
      if (tiles.length > MAX_TILES_PER_LAYER) return;
      const shown = new Set(), drawn = [];
      let complete = true;
      for (const [x, y] of tiles) {
        if (!info.tiles[z](x + y * columns(z))) continue;
        const key = keyOf(name, z, x, y);
        let tile = hit(key);
        if (tile === undefined) {
          complete = false;
          if (!failed.has(key)) missing.push(key);
          // A coarser tile that covers this one, while it loads
          for (let up = z - 1, ux = x >> 1, uy = y >> 1; up >= info.minLevel && tile === undefined; up--, ux >>= 1, uy >>= 1) {
            if (info.tiles[up](ux + uy * columns(up))) {
              const k = keyOf(name, up, ux, uy);
              if (cache.has(k)) { tile = hit(k); if (!shown.has(k)) { shown.add(k); drawn.push(tile); } }
            }
          }
          continue;
        }
        if (!shown.has(key)) { shown.add(key); drawn.push(tile); }
      }
      out[name] = { level: z, tiles: drawn, complete };
    });
    // The newest view's tiles go first; ones no view wants any more are dropped
    queue = missing;
    pump();
    return out;
  }

  return {
    want,
    loadManifest,
    /** 'loading' until the manifest has been read, then 'ready', or 'missing' if there's no detailed data */
    get status() { return status; },
    get manifest() { return manifest; },
    set onLoad(fn) { onLoad = fn; },
    // (for the tests)
    get cached() { return cache.size; },
    get loading() { return loading.size; },
  };
}
