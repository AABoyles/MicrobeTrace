// @ts-check
// Geography the map view needs that doesn't touch the page: putting GeoJSON polygons the
// right way round for d3, and upgrading the settings of sessions saved when the map, the
// globe and the choropleth were three views, or when the map had a United States projection or
// drew and shaded counties.
//
// An ES module. d3 is the page's global: the primary bundle holds most of it, and the geo
// bundle (#354) adds d3.geoArea and the other geography. The unit tests set it. rewind() needs
// the geo bundle loaded first, which MT.getMapData waits for (src/loading.js).

// d3 fills a polygon on the side its winding points to, so one wound the other way covers
// the rest of the sphere (as Bermuda's does in countries.json). Reverses, in place, every
// polygon that covers more than half of it, and returns the collection. Doing it twice
// changes nothing.
export function rewind(collection) {
  if (!collection || !Array.isArray(collection.features)) return collection;
  collection.features.forEach(feature => {
    if (!feature || !feature.geometry || d3.geoArea(feature) <= 2 * Math.PI) return;
    const { type, coordinates } = feature.geometry;
    if (type === 'Polygon') coordinates.forEach(ring => ring.reverse());
    else if (type === 'MultiPolygon') coordinates.forEach(polygon => polygon.forEach(ring => ring.reverse()));
  });
  return collection;
}

// The kinds of region the map can shade, and the location field each is counted by
export const SHADE_FIELDS = { countries: 'country', states: 'state' };

// What the shading can be measured by: nodes in each region, or nodes per 100,000 people (#525)
export const SHADE_MEASURES = ['count', 'per100k'];
// A region with fewer people than this is left unshaded in the per-person measure: one node in
// a micro-state would outshine a real outbreak
export const MIN_POPULATION = 100000;
// The measures that work for each kind of region: only countries and US states have populations
export const MEASURED_BY_POPULATION = ['countries', 'states'];

// Nodes per 100,000 people, or null where there is no rate to show: the population is unknown
// (missing, zero or not a number) or under MIN_POPULATION
export function ratePer100k(count, population) {
  if (typeof population !== 'number' || !Number.isFinite(population) || population < MIN_POPULATION) return null;
  const n = Number(count);
  return Number.isFinite(n) ? n / population * 100000 : null;
}

// A five-digit code (a ZIP code or a county's FIPS code) as the map's files write it,
// or null if the value is no such code (#410). A spreadsheet's number cells, and CSV
// files saved before cells kept their leading zeros (workers/cells.js), turn 02139
// into 2139, so a whole number of 3 or 4 digits gets its zeros back. A ZIP+4
// (02139-4307) is its first five digits.
export function fiveDigitCode(value) {
  if (value == null) return null;
  const text = String(value).trim();
  const match = /^(\d{3,5})(?:\.0*)?$/.exec(text) || /^(\d{5})-\d{4}$/.exec(text);
  return match ? match[1].padStart(5, '0') : null;
}

// Words that only say what kind of unit a district is, so "Nairobi County" and "Nairobi" match
// (#522), and the little words such a word leaves behind ("Municipio de São Paulo"). Not
// "distrito" or "comune": "Distrito Federal" names a place. A generic word is dropped only from
// either end of a name, and never when it is all the name has.
const GENERIC_DISTRICT = new Set([
  'district', 'county', 'municipality', 'municipio', 'municipal', 'department', 'departamento',
  'departement', 'region', 'province', 'provincia', 'prefecture', 'subcounty', 'city', 'lga',
  'regency', 'kabupaten', 'kota',
]);
const CONNECTING = new Set(['de', 'del', 'do', 'da', 'dos', 'das', 'di', 'du', 'des', 'of']);

// The key two spellings of a district's name share (#522): no accents, case, punctuation or
// spaces, and no generic word at either end
export function plainDistrict(/** @type {unknown} */ name) {
  const text = String(name == null ? '' : name).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/sub[-\s]county/g, 'subcounty').replace(/ø/g, 'o').replace(/ß/g, 'ss').replace(/æ/g, 'ae');
  const words = text.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  while (words.length > 1 && GENERIC_DISTRICT.has(words[0])) {
    words.shift();
    if (words.length > 1 && CONNECTING.has(words[0])) words.shift();
  }
  while (words.length > 1 && GENERIC_DISTRICT.has(words[words.length - 1])) words.pop();
  return words.join('');
}

// The views a layout saved by MT.cacheLayout holds, in order
export function layoutViews(layout) {
  if (!layout || typeof layout !== 'object') return [];
  if (Array.isArray(layout.content)) return layout.content.flatMap(layoutViews);
  return typeof layout.type === 'string' ? [layout.type] : [];
}

// Whether a place ([lon, lat] in degrees) is within `angle` radians of `center` along the
// sphere: d3.geoDistance(place, center) <= angle, as the dot product of the two as unit
// vectors, which needs no stream. d3.geoDistance measures a line through geoLength's stream,
// which took a quarter of a globe frame's time asked for each node and link (#533).
export function within([lon0, lat0], angle) {
  const r = Math.PI / 180, c0 = Math.cos(lat0 * r);
  const cx = c0 * Math.cos(lon0 * r), cy = c0 * Math.sin(lon0 * r), cz = Math.sin(lat0 * r), limit = Math.cos(angle);
  return ([lon, lat]) => {
    const c = Math.cos(lat * r);
    return c * Math.cos(lon * r) * cx + c * Math.sin(lon * r) * cy + Math.sin(lat * r) * cz >= limit;
  };
}

// The point halfway along the great circle from s to t ([lon, lat] in degrees), as
// d3.geoInterpolate(s, t)(0.5) gives it, without making an interpolator for each of a globe's
// links every frame (#533)
export function midway([lon0, lat0], [lon1, lat1]) {
  const r = Math.PI / 180, c0 = Math.cos(lat0 * r), c1 = Math.cos(lat1 * r);
  const x = c0 * Math.cos(lon0 * r) + c1 * Math.cos(lon1 * r), y = c0 * Math.sin(lon0 * r) + c1 * Math.sin(lon1 * r);
  const z = Math.sin(lat0 * r) + Math.sin(lat1 * r);
  return [Math.atan2(y, x) / r, Math.atan2(z, Math.hypot(x, y)) / r];
}

// Adds to a canvas path the curve d3.line().curve(d3.curveNatural) draws through three points
// (a natural cubic spline: two Béziers, whose control points for three points are these), for
// the globe's links, without d3.line's arrays and calls for each (#533)
export function naturalCurve(c, [x0, y0], [x1, y1], [x2, y2]) {
  const dx = x2 - x0, dy = y2 - y0;
  c.moveTo(x0, y0);
  c.bezierCurveTo((x0 + x1) / 2 - dx / 12, (y0 + y1) / 2 - dy / 12, x1 - dx / 6, y1 - dy / 6, x1, y1);
  c.bezierCurveTo(x1 + dx / 6, y1 + dy / 6, (x1 + x2) / 2 + dx / 12, (y1 + y2) / 2 + dy / 12, x2, y2);
}

// The map's jitter (#530): the setting is the farthest a node moves, in kilometres, as a power of
// ten, from 10 m (-2, which is off) to 1,000 km (3), so the slider's first step moves nodes about
// 10 m and each tick is ten times the last. (It was 2 to the setting in degrees, whose first step
// moved them about 28 km.)
export const JITTER_OFF = -2, JITTER_MAX = 3;
// The farthest the setting moves a node, in km: 0 when off
export function jitterKm(value) {
  const v = value === null || value === '' ? NaN : Number(value);
  return Number.isFinite(v) && v > JITTER_OFF ? Math.pow(10, Math.min(v, JITTER_MAX)) : 0;
}
// The setting as words: "Off", or "Up to 250 m", "Up to 1.5 km", "Up to 120 km"
export function jitterText(value) {
  const km = jitterKm(value);
  if (!km) return 'Off';
  const round = n => Number(n.toPrecision(2)).toLocaleString('en-US');
  return 'Up to ' + (km < 1 ? round(km * 1000) + ' m' : round(km) + ' km');
}
// A place moved by `km` kilometres at an angle (radians): north and south by the degrees of
// latitude, east and west by those of longitude, which shrink towards the poles. ([lat, lon])
const KM_PER_DEGREE = 111.32;
export function moved([lat, lon], km, angle) {
  const north = km * Math.sin(angle) / KM_PER_DEGREE;
  const east = km * Math.cos(angle) / (KM_PER_DEGREE * Math.max(Math.cos(lat * Math.PI / 180), 0.01));
  return [Math.max(-90, Math.min(90, lat + north)), lon + east];
}
const GLOBE_KEYS = ['field-lat', 'field-lon', 'field-zipcode', 'field-county', 'field-state', 'field-country',
  'node-show', 'link-show', 'node-transparency', 'link-transparency', 'node-jitter', 'countries-show', 'graticule-show'];
const RETIRED = /^(globe|choropleth)-|^map-(basemap|satellite)-show$|^map-collapsing-on$/;

// Upgrades, in place, the settings (session.style.widgets) of a session saved before the
// globe and the choropleth became modes of the map. `views` are the views the session had
// open (and its default view): a globe without a map makes the map a globe, with the
// globe's settings, and a choropleth turns on the map's shading. The choropleth's colors
// become the shading's, and its field the map's field for that kind of region, if the map
// had none. The old settings, and those of the tiles and marker clusters, are dropped.
// A map drawn as the United States (Albers USA, since retired as too narrow for a tool used
// worldwide) opens flat, in every copy of the view. The county outlines are gone too (the map
// places nodes by county from their points alone), so a map that shaded counties shades
// nothing, and one that drew them doesn't. The states and the world's provinces, once two
// settings, are one. Returns whether anything changed.
// The jitter is a distance now (#530).
/* eslint-disable no-restricted-syntax -- a session upgrade, before anything subscribes (as #236 and #249 are) */
export function upgradeMapSettings(widgets, views = []) {
  if (!widgets) return false;
  const copies = name => Object.keys(widgets).filter(key => new RegExp('^' + name + '(@\\d+)?$').test(key));
  // (After the rest, which may give the map the globe's jitter)
  const changed = upgradeViews(widgets, views, copies);
  return upgradeJitter(widgets, copies) || changed;
}
function upgradeViews(widgets, views, copies) {
  const usa = copies('map-projection').filter(key => widgets[key] === 'albers-usa');
  usa.forEach(key => { widgets[key] = 'mercator'; });
  const counties = copies('map-shade').filter(key => widgets[key] === 'counties');
  counties.forEach(key => { widgets[key] = 'none'; });
  const outlines = copies('map-counties-show');
  outlines.forEach(key => delete widgets[key]);
  // One setting now shows the states and the world's provinces: a map that drew either draws both
  const provinces = copies('map-admin1-show');
  provinces.forEach(key => {
    if (widgets[key] === true) widgets[key.replace('admin1', 'states')] = true;
    delete widgets[key];
  });
  const changed = usa.length + counties.length + outlines.length + provinces.length > 0;
  if (!Object.keys(widgets).some(key => RETIRED.test(key))) return changed;
  const has = view => views.includes(view);
  const unset = key => [undefined, null, '', 'None'].includes(widgets[key]);

  ['low', 'medium', 'high'].forEach(level => {
    if (widgets['choropleth-color-' + level] !== undefined) widgets['map-shade-color-' + level] = widgets['choropleth-color-' + level];
  });
  if (widgets['choropleth-transparency'] !== undefined) widgets['map-shade-transparency'] = widgets['choropleth-transparency'];
  // (A choropleth of counties gives the map its county field, to place nodes by, and no shading)
  const as = widgets['choropleth-aggregate-as'];
  const regions = as === 'counties' ? null : SHADE_FIELDS[as] ? as : 'states';
  const fieldKey = 'map-field-' + (regions ? SHADE_FIELDS[regions] : 'county');
  if (!unset('choropleth-aggregate-on') && unset(fieldKey)) widgets[fieldKey] = widgets['choropleth-aggregate-on'];
  if (has('choropleth') && regions) widgets['map-shade'] = regions;

  if (has('globe') && !has('geo_map')) {
    GLOBE_KEYS.forEach(key => {
      if (widgets['globe-' + key] !== undefined) widgets['map-' + key] = widgets['globe-' + key];
    });
    widgets['map-projection'] = 'globe';
  }

  Object.keys(widgets).filter(key => RETIRED.test(key)).forEach(key => delete widgets[key]);
  return true;
}
// A session saved before #530 has map-node-jitter, 2 to which was the degrees a node could move:
// it becomes map-node-jitter-km, about as far (a degree being about 111 km)
function upgradeJitter(widgets, copies) {
  const old = copies('map-node-jitter');
  old.forEach(key => {
    const v = Number(widgets[key]);
    if (Number.isFinite(v) && v > -2) {
      const km = Math.pow(2, v) * KM_PER_DEGREE;
      widgets[key.replace('map-node-jitter', 'map-node-jitter-km')] = Math.round(Math.max(JITTER_OFF + 0.01, Math.min(JITTER_MAX, Math.log10(km))) * 100) / 100;
    }
    delete widgets[key];
  });
  return old.length > 0;
}

/* eslint-enable no-restricted-syntax */
