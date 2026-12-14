// @ts-check
// The districts (administrative level 2) outside the United States that the map can place nodes
// by (#522), from geoBoundaries gbOpen ADM2: which countries' licences let us include them, a
// point inside each district, the province (admin 1) it lies in, and the CSV rows. Pure
// functions with no network, so the unit tests can run them on a tiny fixture; the download and
// the writing of data/ belong to scripts/build-geodata.js.
// Coordinates are [longitude, latitude] in degrees.

const { partsOf, signedArea } = require('./geodata-transforms.js');

/** @typedef {[number, number]} Point */
/** @typedef {{ name: string, code: string }} Admin1 */
/** @typedef {(point: Point, iso3: string) => Admin1 | null} Admin1Lookup */
/** @typedef {{ name: string, id: string, admin1: string, admin1code: string, _lat: number, _lon: number }} DistrictRow */

// geoBoundaries gives each country's data its own licence, so one country may be shared
// alike while its neighbour is public domain. The maintainer decided (#522) to include only
// licences that ask for attribution at most: public domain, CC0, PDDL, any CC BY, and the
// national open licences whose terms are attribution alone. Everything that is ShareAlike
// (it would bind the rest of data/), ODbL (share-alike too), NonCommercial, "Other - Direct
// Permission" (a favour to geoBoundaries, not a licence to us) or not recognised is left out.
const ALLOWED = [
  /^public domain$/,
  /^cc0\b/,
  /^creative commons zero\b/,
  /^open data commons public domain dedication and license\b/,
  /^pddl\b/,
  // CC BY of any version, including 3.0 IGO and "Attribution 3.0 License"; the ShareAlike and
  // NonCommercial variants read "Attribution-ShareAlike" and "Attribution-NonCommercial", or
  // say so further on, and are refused below
  /^creative commons attribution (\d|international)/,
  /^cc by \d/,
  /^open government canada\b/,
  /^open government licence\b/,
  /^federal office of topography swisstopo\b/,
  /^data license germany - attribution\b/,
  /^national institute of statistics \(ine\) data license$/,
  /^etalab open licen[cs]e\b/,
  /^singapore open data licen[cs]e\b/,
];
const REFUSED = /share\s*-?\s*alike|\bsa\b|non\s*-?\s*commercial|\bnc\b|open database|\bodbl\b|direct permission/;

/**
 * Whether a geoBoundaries `boundaryLicense` string is one we may build into data/ (#522).
 * @param {unknown} licence
 */
function licenceAllowed(licence) {
  if (typeof licence !== 'string') return false;
  const text = licence.toLowerCase().replace(/\s+/g, ' ').trim();
  if (!text || REFUSED.test(text)) return false;
  return ALLOWED.some(pattern => pattern.test(text));
}

const round = (value, places) => { const k = 10 ** places; return Math.round(value * k) / k; };

// Distance from (px, py) to the segment a-b, all in the same flat units
function segmentDistance(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, length = dx * dx + dy * dy;
  const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length));
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

// Ray casting: whether (x, y) is inside a ring
function inRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * A point inside a polygon's largest part, near its visual centre (#522): the middle of the
 * widest part of the shape, found by a grid search for the point farthest from every edge,
 * narrowed a few times around the best. The centroid of a crescent or a C lies outside it, and
 * a district can have a hole (another district inside it), so the point is tested against the
 * rings. Longitude is scaled by the cosine of latitude so the distances are near true ones.
 * @param {{ type: string, coordinates: any } | null | undefined} geometry
 * @returns {Point | null} null if the geometry holds no polygon with an area
 */
function pointOnSurface(geometry) {
  const polygons = partsOf(geometry, 'polygon').filter(p => Array.isArray(p) && p[0] && p[0].length >= 4);
  if (!polygons.length) return null;
  let best = null, bestArea = -1;
  for (const polygon of polygons) {
    const area = Math.abs(signedArea(polygon[0]));
    if (area > bestArea) { bestArea = area; best = polygon; }
  }
  const polygon = /** @type {number[][][]} */ (best);
  const outer = polygon[0];
  let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity;
  for (const [x, y] of outer) {
    if (x < west) west = x;
    if (x > east) east = x;
    if (y < south) south = y;
    if (y > north) north = y;
  }
  const scale = Math.max(0.01, Math.cos(((south + north) / 2) * Math.PI / 180));
  // The vertices average, for a shape with no area to search
  const fallback = () => {
    let sx = 0, sy = 0;
    for (const [x, y] of outer) { sx += x; sy += y; }
    return /** @type {Point} */ ([sx / outer.length, sy / outer.length]);
  };
  if (!(east > west) || !(north > south)) return fallback();

  // Signed distance (in scaled degrees): positive inside the polygon, negative outside or in a hole
  const depth = (x, y) => {
    let inside = inRing(x, y, outer);
    for (let r = 1; r < polygon.length && inside; r++) if (inRing(x, y, polygon[r])) inside = false;
    let d = Infinity;
    for (const ring of polygon) {
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const e = segmentDistance(x * scale, y, ring[j][0] * scale, ring[j][1], ring[i][0] * scale, ring[i][1]);
        if (e < d) d = e;
      }
    }
    return inside ? d : -d;
  };

  const N = 16;
  let x0 = west, x1 = east, y0 = south, y1 = north;
  let found = /** @type {Point | null} */ (null), foundDepth = -Infinity;
  for (let round_ = 0; round_ < 6; round_++) {
    const dx = (x1 - x0) / N, dy = (y1 - y0) / N;
    let roundBest = /** @type {Point | null} */ (null), roundDepth = -Infinity;
    for (let i = 0; i <= N; i++) {
      for (let j = 0; j <= N; j++) {
        const x = x0 + i * dx, y = y0 + j * dy;
        const d = depth(x, y);
        if (d > roundDepth) { roundDepth = d; roundBest = [x, y]; }
      }
    }
    if (roundBest && roundDepth > foundDepth) { foundDepth = roundDepth; found = roundBest; }
    if (!roundBest) break;
    // Look again in the cells around the best point, at a finer grid
    x0 = roundBest[0] - dx; x1 = roundBest[0] + dx;
    y0 = roundBest[1] - dy; y1 = roundBest[1] + dy;
  }
  // A sliver thinner than the grid: no sample fell inside, so use a vertex-based point and keep
  // it only if it is inside
  if (!found || foundDepth <= 0) {
    const f = fallback();
    return depth(f[0], f[1]) > 0 ? f : /** @type {Point} */ ([outer[0][0], outer[0][1]]);
  }
  return found;
}

/**
 * A function that says which province (admin 1) a point lies in, from Natural Earth's
 * ne_10m_admin_1_states_provinces (#522). It tests a bounding box first, then the rings, and
 * looks only among the features of the country it is asked about.
 * @param {{ features: any[] }} collection
 * @returns {Admin1Lookup}
 */
function admin1Finder(collection) {
  /** @type {Map<string, { name: string, code: string, box: number[], polygons: number[][][][] }[]>} */
  const byCountry = new Map();
  for (const feature of (collection && collection.features) || []) {
    const props = feature.properties || {};
    const polygons = partsOf(feature.geometry, 'polygon');
    if (!props.adm0_a3 || !polygons.length) continue;
    let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity;
    for (const polygon of polygons) for (const [x, y] of polygon[0]) {
      if (x < west) west = x;
      if (x > east) east = x;
      if (y < south) south = y;
      if (y > north) north = y;
    }
    const name = String(props.name_en || props.name || '');
    // A postal code of digits or a dash is no use as a code
    const code = /^[A-Za-z]+$/.test(String(props.postal || '')) ? String(props.postal) : '';
    const list = byCountry.get(props.adm0_a3) || [];
    list.push({ name, code, box: [west, south, east, north], polygons });
    byCountry.set(props.adm0_a3, list);
  }
  return ([x, y], iso3) => {
    for (const f of byCountry.get(iso3) || []) {
      if (x < f.box[0] || x > f.box[2] || y < f.box[1] || y > f.box[3]) continue;
      for (const polygon of f.polygons) {
        if (!inRing(x, y, polygon[0])) continue;
        if (polygon.slice(1).some(hole => inRing(x, y, hole))) continue;
        return { name: f.name, code: f.code };
      }
    }
    return null;
  };
}

/**
 * One country's ADM2 collection as rows for data/districts.csv (#522). A district with no name,
 * or none of whose geometry is a polygon, is skipped. The id is the ISO 3166-2 code where
 * geoBoundaries has one (959 of 33,499 districts do), else its shapeID, which is always there.
 * @param {{ features: any[] }} collection
 * @param {string} iso3
 * @param {Admin1Lookup} [admin1]
 * @returns {DistrictRow[]}
 */
function districtRows(collection, iso3, admin1) {
  /** @type {DistrictRow[]} */
  const rows = [];
  for (const feature of (collection && collection.features) || []) {
    const props = feature.properties || {};
    const name = String(props.shapeName == null ? '' : props.shapeName).trim();
    if (!name) continue;
    const point = pointOnSurface(feature.geometry);
    if (!point || !isFinite(point[0]) || !isFinite(point[1])) continue;
    const lon = round(point[0], 3), lat = round(point[1], 3);
    const parent = admin1 ? admin1([lon, lat], iso3) : null;
    rows.push({
      name,
      id: String(props.shapeISO || props.shapeID || ''),
      admin1: parent ? parent.name : '',
      admin1code: parent ? parent.code : '',
      _lat: lat,
      _lon: lon,
    });
  }
  return rows;
}

// Quotes a CSV cell that holds a comma, a quote or a line break, as build-geodata.js does
const csvCell = value => /[",\r\n]/.test(String(value)) ? '"' + String(value).replace(/"/g, '""') + '"' : String(value);

/**
 * The text of data/districts.csv for these rows (#522)
 * @param {DistrictRow[]} rows
 */
function districtsCSV(rows) {
  const lines = rows.map(r => [r.name, r.id, r.admin1, r.admin1code, r._lat, r._lon].map(csvCell).join(','));
  return ['name,id,admin1,admin1code,_lat,_lon', ...lines].join('\n') + '\n';
}

module.exports = { licenceAllowed, pointOnSurface, admin1Finder, districtRows, districtsCSV };
