// Unit tests for src/geo.js: winding polygons for d3, and upgrading the settings of
// sessions saved when the map, the globe and the choropleth were three views.
// Run with: npm test
import test from 'node:test';
import assert from 'node:assert';
import * as d3Geo from 'd3-geo';
import * as d3Shape from 'd3-shape';

// src/geo.js reads d3.geoArea from the global, as the lazy geo bundle provides it (#354)
const d3 = { ...d3Geo };
globalThis.d3 = d3;
const { rewind, layoutViews, upgradeMapSettings, fiveDigitCode, plainDistrict, ratePer100k, MIN_POPULATION, jitterKm, jitterText, moved, JITTER_OFF, JITTER_MAX, within, midway, naturalCurve } = await import('../../src/geo.js');

const square = ring => ({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } });
// A degree square, wound as d3 wants (clockwise on screen) and the other way
const right = () => square([[0, 0], [0, 1], [1, 1], [1, 0], [0, 0]]);
const wrong = () => square([[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]);

test('rewind turns polygons that cover most of the sphere, and only those, and twice changes nothing', () => {
  const collection = { type: 'FeatureCollection', features: [right(), wrong()] };
  assert.ok(d3.geoArea(collection.features[1]) > 2 * Math.PI);
  rewind(collection);
  collection.features.forEach(f => assert.ok(d3.geoArea(f) < 0.01));
  const once = JSON.stringify(collection);
  rewind(collection);
  assert.strictEqual(JSON.stringify(collection), once);
});

test('rewind turns each polygon of a multipolygon, and leaves points and odd input alone', () => {
  const multi = { type: 'Feature', properties: {}, geometry: { type: 'MultiPolygon', coordinates: [wrong().geometry.coordinates] } };
  const point = { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [1, 2] } };
  rewind({ features: [multi, point, null, { geometry: null }] });
  assert.ok(d3.geoArea(multi) < 0.01);
  assert.deepStrictEqual(point.geometry.coordinates, [1, 2]);
  assert.strictEqual(rewind(null), null);
  assert.deepStrictEqual(rewind({}), {});
});

test('layoutViews lists the views of a saved layout', () => {
  const layout = { type: 'row', content: [{ type: 'network' }, { type: 'stack', content: [{ type: 'globe' }, { type: 'table' }] }] };
  assert.deepStrictEqual(layoutViews(layout), ['network', 'globe', 'table']);
  assert.deepStrictEqual(layoutViews(null), []);
  assert.deepStrictEqual(layoutViews({ type: 'stack', content: [] }), []);
});

// The settings a session saved before the change had, with the defaults of the day
const old = extra => ({
  'map-field-lat': 'None', 'map-field-state': 'None', 'map-node-transparency': 0, 'map-collapsing-on': true,
  'map-basemap-show': false, 'map-satellite-show': true,
  'globe-field-lat': 'lat', 'globe-node-transparency': 0.4, 'globe-stars-show': true, 'globe-graticule-show': true,
  'choropleth-aggregate-as': 'states', 'choropleth-aggregate-on': 'home_state', 'choropleth-color-high': '#0000ff',
  'choropleth-color-low': '#ffffcc', 'choropleth-color-medium': '#fd8d3c', 'choropleth-transparency': 0.6,
  'link-color': '#123456',
  ...extra
});
const retired = widgets => Object.keys(widgets).filter(k => /^(globe|choropleth)-|^map-(basemap|satellite)-show$|^map-collapsing-on$/.test(k));

test('a session with the map only keeps its map settings, and gains the choropleth\'s colors and field', () => {
  const widgets = old();
  assert.strictEqual(upgradeMapSettings(widgets, ['network', 'geo_map']), true);
  assert.deepStrictEqual(retired(widgets), []);
  assert.strictEqual(widgets['map-field-lat'], 'None');
  assert.strictEqual(widgets['map-node-transparency'], 0);
  assert.strictEqual(widgets['map-projection'], undefined);
  assert.strictEqual(widgets['map-shade'], undefined, 'no choropleth was open');
  assert.strictEqual(widgets['map-shade-color-high'], '#0000ff');
  assert.strictEqual(widgets['map-shade-transparency'], 0.6);
  assert.strictEqual(widgets['map-field-state'], 'home_state');
  assert.strictEqual(widgets['link-color'], '#123456');
});

test('a session with a globe and no map opens the map as a globe, with the globe\'s settings', () => {
  const widgets = old();
  upgradeMapSettings(widgets, ['network', 'globe']);
  assert.strictEqual(widgets['map-projection'], 'globe');
  assert.strictEqual(widgets['map-field-lat'], 'lat');
  assert.strictEqual(widgets['map-node-transparency'], 0.4);
  assert.strictEqual(widgets['map-graticule-show'], true);
  assert.deepStrictEqual(retired(widgets), []);
});

test('a globe beside a map leaves the map as it was', () => {
  const both = old();
  upgradeMapSettings(both, ['geo_map', 'globe']);
  assert.strictEqual(both['map-projection'], undefined);
  assert.strictEqual(both['map-field-lat'], 'None');
});

test('a session with a choropleth shades the regions it shaded', () => {
  const widgets = old({ 'choropleth-aggregate-as': 'countries', 'choropleth-aggregate-on': 'nation' });
  upgradeMapSettings(widgets, ['choropleth']);
  assert.strictEqual(widgets['map-shade'], 'countries');
  assert.strictEqual(widgets['map-field-country'], 'nation');
});

test('a choropleth of counties places nodes by its field, and shades nothing, the county outlines being gone', () => {
  const widgets = old({ 'choropleth-aggregate-as': 'counties', 'choropleth-aggregate-on': 'fips' });
  upgradeMapSettings(widgets, ['choropleth']);
  assert.strictEqual(widgets['map-shade'], undefined);
  assert.strictEqual(widgets['map-field-county'], 'fips');
  assert.strictEqual(widgets['map-field-state'], 'None', 'the county field isn\'t taken for the state field');
});

test('a map that shaded or drew counties does neither, in every copy of the view', () => {
  const widgets = { 'map-shade': 'counties', 'map-shade@2': 'states', 'map-counties-show': true, 'map-counties-show@3': false, 'link-color': '#000000' };
  assert.strictEqual(upgradeMapSettings(widgets, ['geo_map']), true);
  assert.deepStrictEqual(widgets, { 'map-shade': 'none', 'map-shade@2': 'states', 'link-color': '#000000' });
});

test('the choropleth\'s field doesn\'t replace a field the map already had', () => {
  const widgets = old({ 'map-field-state': 'state' });
  upgradeMapSettings(widgets, ['choropleth']);
  assert.strictEqual(widgets['map-field-state'], 'state');
});

test('a session saved since changes nothing', () => {
  const widgets = { 'map-projection': 'globe', 'map-shade': 'states', 'link-color': '#000000' };
  const before = JSON.stringify(widgets);
  assert.strictEqual(upgradeMapSettings(widgets, ['geo_map']), false);
  assert.strictEqual(JSON.stringify(widgets), before);
});

test('a map saved as the United States opens flat, in every copy of the view', () => {
  const widgets = { 'map-projection': 'albers-usa', 'map-projection@2': 'albers-usa', 'map-projection@3': 'globe', 'link-color': '#000000' };
  assert.strictEqual(upgradeMapSettings(widgets, ['geo_map']), true);
  assert.deepStrictEqual(widgets, { 'map-projection': 'mercator', 'map-projection@2': 'mercator', 'map-projection@3': 'globe', 'link-color': '#000000' });
});

test('a map saved showing the world\'s provinces shows the states and provinces, in every copy of the view', () => {
  const widgets = {
    'map-states-show': false, 'map-admin1-show': true,
    'map-states-show@2': false, 'map-admin1-show@2': false,
    'map-admin1-show@3': true,
    'map-states-show@4': true, 'map-admin1-show@4': false,
  };
  assert.strictEqual(upgradeMapSettings(widgets, ['geo_map']), true);
  assert.deepStrictEqual(widgets, { 'map-states-show': true, 'map-states-show@2': false, 'map-states-show@3': true, 'map-states-show@4': true });
  assert.strictEqual(upgradeMapSettings(widgets, ['geo_map']), false);
});

// ZIP codes and county FIPS codes that lost their leading zeros (#410)
test('fiveDigitCode gives a five-digit code its leading zeros back', () => {
  assert.strictEqual(fiveDigitCode(2139), '02139');
  assert.strictEqual(fiveDigitCode('2139'), '02139');
  assert.strictEqual(fiveDigitCode(501), '00501');
  assert.strictEqual(fiveDigitCode(6037), '06037');
  assert.strictEqual(fiveDigitCode('02139'), '02139');
  assert.strictEqual(fiveDigitCode(90210), '90210');
  assert.strictEqual(fiveDigitCode('2139.0'), '02139');
  assert.strictEqual(fiveDigitCode('02139-4307'), '02139');
  for (const v of [null, undefined, '', 'Boston', 12, 123456, -2139, 2139.5]) assert.strictEqual(fiveDigitCode(v), null);
});

test("the matching key drops accents, case, punctuation and a generic word at either end", () => {
  assert.strictEqual(plainDistrict("Nairobi County"), "nairobi");
  assert.strictEqual(plainDistrict("Municipio de São Paulo"), "saopaulo");
  assert.strictEqual(plainDistrict("São Paulo Municipality"), "saopaulo");
  assert.strictEqual(plainDistrict("Kabupaten Aceh Barat"), "acehbarat");
  assert.strictEqual(plainDistrict("Kota Kinabalu"), "kinabalu");
  assert.strictEqual(plainDistrict("Kiambu Sub-County"), "kiambu");
  assert.strictEqual(plainDistrict("Département du Nord"), "nord");
  assert.strictEqual(plainDistrict("Alta Floresta D'Oeste"), "altafloresta" + "doeste");
  // A word that makes the name stays, and so does a name of a generic word alone
  assert.strictEqual(plainDistrict("Distrito Federal"), "distritofederal");
  assert.strictEqual(plainDistrict("District"), "district");
  assert.strictEqual(plainDistrict("City District"), "district");
  assert.strictEqual(plainDistrict("Cityview"), "cityview");
  assert.strictEqual(plainDistrict(""), "");
  assert.strictEqual(plainDistrict(null), "");
});

test('ratePer100k is nodes per 100,000 people, and null where the population is unknown or under the minimum (#525)', () => {
  assert.strictEqual(MIN_POPULATION, 100000);
  assert.strictEqual(ratePer100k(50, 1000000), 5);
  assert.strictEqual(ratePer100k(0, 1000000), 0);
  assert.strictEqual(ratePer100k(1, 100000), 1);
  assert.strictEqual(ratePer100k(1, 99999), null);
  [null, undefined, 0, -1, NaN, Infinity, '1000000'].forEach(p => assert.strictEqual(ratePer100k(5, p), null, String(p)));
  assert.strictEqual(ratePer100k(NaN, 1000000), null);
});

test('the jitter is a distance: 10 m to 1,000 km on a scale of powers of ten, off at the far left (#530)', () => {
  assert.strictEqual(JITTER_OFF, -2);
  assert.strictEqual(JITTER_MAX, 3);
  assert.strictEqual(jitterKm(-2), 0);
  [undefined, null, '', NaN, 'x', -5].forEach(v => assert.strictEqual(jitterKm(v), 0, String(v)));
  // The slider's first step moves nodes about 10 m, not the 28 km it did
  assert.ok(Math.abs(jitterKm(-1.99) - 0.0102) < 0.0001);
  assert.ok(Math.abs(jitterKm(0) - 1) < 1e-12);
  assert.ok(Math.abs(jitterKm(2) - 100) < 1e-9);
  assert.strictEqual(jitterKm(9), 1000, 'no farther than 1,000 km');
  assert.strictEqual(jitterText(-2), 'Off');
  assert.strictEqual(jitterText(-1.99), 'Up to 10 m');
  assert.strictEqual(jitterText(-1), 'Up to 100 m');
  assert.strictEqual(jitterText(Math.log10(0.25)), 'Up to 250 m');
  assert.strictEqual(jitterText(0), 'Up to 1 km');
  assert.strictEqual(jitterText(Math.log10(1.5)), 'Up to 1.5 km');
  assert.strictEqual(jitterText(Math.log10(123)), 'Up to 120 km');
  assert.strictEqual(jitterText(3), 'Up to 1,000 km');
});

test('jitter moves a place that far on the ground, at any latitude (#530)', () => {
  const km = ([lat1, lon1], [lat2, lon2]) => 6371 * d3Geo.geoDistance([lon1, lat1], [lon2, lat2]);
  for (const lat of [0, 45, 70]) {
    for (const angle of [0, Math.PI / 4, Math.PI / 2, 2]) {
      const d = km([lat, 10], moved([lat, 10], 5, angle));
      assert.ok(Math.abs(d - 5) < 0.05, lat + ' ' + angle + ': ' + d);
    }
  }
  // Not past a pole
  assert.strictEqual(moved([89.9, 0], 1000, Math.PI / 2)[0], 90);
});

test('a session\'s jitter in degrees (before #530) becomes about the same distance', () => {
  // 2 to the setting was the degrees: 1 was 2 degrees, about 223 km
  const widgets = { 'map-node-jitter': 1, 'map-node-jitter@2': -2, 'map-node-jitter@3': 4, 'map-node-jitter@4': -1.99 };
  assert.strictEqual(upgradeMapSettings(widgets, ['geo_map']), true);
  assert.strictEqual(widgets['map-node-jitter-km'], 2.35);
  assert.ok(Math.abs(jitterKm(widgets['map-node-jitter-km']) - 2 * 111.32) < 2);
  // Off stays off (the default), and 16 degrees is as far as the slider goes now
  assert.strictEqual(widgets['map-node-jitter-km@2'], undefined);
  assert.strictEqual(widgets['map-node-jitter-km@3'], 3);
  assert.strictEqual(widgets['map-node-jitter-km@4'], 1.45);
  assert.deepStrictEqual(Object.keys(widgets).filter(k => /^map-node-jitter(@|$)/.test(k)), []);
  // The globe's jitter, given to the map, too
  const globe = old({ 'globe-node-jitter': 0 });
  upgradeMapSettings(globe, ['globe']);
  assert.strictEqual(globe['map-node-jitter-km'], 2.05);
  assert.strictEqual(globe['map-node-jitter'], undefined);
  // Nothing to upgrade
  assert.strictEqual(upgradeMapSettings({ 'map-node-jitter-km': 1 }, ['geo_map']), false);
});

// Points spread over the sphere, the same each run
const places = (() => {
  let seed = 11;
  const random = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  return Array.from({ length: 400 }, () => [random() * 360 - 180, random() * 178 - 89]);
})();

test('within says what d3.geoDistance does, for the globe\'s side in sight (#533)', () => {
  for (const angle of [0.3, Math.PI / 2, 2.5]) {
    places.slice(0, 20).forEach(center => {
      const seen = within(center, angle);
      places.forEach(p => {
        const d = d3Geo.geoDistance(p, center);
        // (Not right at the edge, where rounding may go either way)
        if (Math.abs(d - angle) > 1e-9) assert.strictEqual(seen(p), d <= angle, center + ' ' + p);
      });
    });
  }
});

test('midway is the middle of the great circle, as d3.geoInterpolate gives it (#533)', () => {
  for (let i = 0; i + 1 < places.length; i += 2) {
    const [s, t] = [places[i], places[i + 1]];
    assert.ok(d3Geo.geoDistance(midway(s, t), d3Geo.geoInterpolate(s, t)(0.5)) < 1e-12, s + ' ' + t);
  }
});

test('naturalCurve draws what d3.line with d3.curveNatural does through three points (#533)', () => {
  const recorder = () => {
    const out = [];
    return { out, moveTo: (...a) => out.push(['M', ...a]), lineTo: (...a) => out.push(['L', ...a]), bezierCurveTo: (...a) => out.push(['C', ...a]), closePath() {} };
  };
  for (let i = 0; i + 2 < places.length; i += 3) {
    const points = places.slice(i, i + 3).map(([x, y]) => [x * 7, y * 5]);
    const theirs = recorder(), ours = recorder();
    d3Shape.line().curve(d3Shape.curveNatural).context(theirs)(points);
    naturalCurve(ours, ...points);
    assert.deepStrictEqual(ours.out.map(c => c[0]), theirs.out.map(c => c[0]));
    theirs.out.forEach((c, k) => c.slice(1).forEach((v, j) => assert.ok(Math.abs(v - ours.out[k][j + 1]) < 1e-9, i + ': ' + v + ' ' + ours.out[k][j + 1])));
  }
});
