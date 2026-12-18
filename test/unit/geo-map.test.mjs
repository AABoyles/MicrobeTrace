// Unit tests for the map view's pure parts, split out of components/geo_map.js (#667): the
// projection arithmetic (components/geo_map/projection.js), the shading
// (components/geo_map/shading.js) and the nodes and links drawn on a fake canvas
// (components/geo_map/marks.js).
// Run with: npm test
import test from 'node:test';
import assert from 'node:assert';
import * as d3Geo from 'd3-geo';
import * as d3Array from 'd3-array';
import * as d3Color from 'd3-color';

// The modules read d3 from the page, as the lazy geo bundle provides it (#354)
globalThis.d3 = { ...d3Geo, ...d3Array, ...d3Color };
const projection = await import('../../components/geo_map/projection.js');
const { shadeRegions, regionColor, unplacedMessage } = await import('../../components/geo_map/shading.js');
const { strokeCache, drawMarks, RADIUS } = await import('../../components/geo_map/marks.js');

const near = (a, b, tolerance = 1e-6) => Math.abs(a - b) <= tolerance;

test('turning the globe moves it as far as the pointer goes over its surface, and never past a pole', () => {
  const radius = 180 / Math.PI;
  assert.deepStrictEqual(projection.turned([10, 20, 0], 5, -3, radius), [15, 23, 0]);
  assert.strictEqual(projection.turned([0, 80, 0], 0, -50, radius)[1], 90);
  assert.strictEqual(projection.turned([0, -80, 0], 0, 50, radius)[1], -90);
});

test('facing a place turns the globe the short way round', () => {
  assert.deepStrictEqual(projection.facing([0, 0, 0], [30, 10]), [-30, -10, 0]);
  // From 170 degrees, facing 179 west is 9 degrees on, not 349 back
  assert.deepStrictEqual(projection.facing([170, 0, 5], [-179, 0]), [179, -0, 5]);
  assert.deepStrictEqual(projection.facing([-170, 0, 0], [179, 0]), [-179, -0, 0]);
});

test('a place on the flat map is wrapped into the world-wide band centred on the view', () => {
  const width = 800, world = 1000;
  // The band runs from -100 to 900
  assert.strictEqual(projection.wrapX(400, width, world), 400);
  assert.strictEqual(projection.wrapX(1400, width, world), 400);
  assert.strictEqual(projection.wrapX(-150, width, world), 850);
  assert.strictEqual(projection.wrapX(-100, width, world), -100);
});

test('a flat fit across the antimeridian is fitted the short way, and no narrower than the view', () => {
  const p = projection.newProjection('mercator');
  const extent = [[20, 60], [780, 580]];
  // Fiji and Samoa
  const target = { type: 'MultiPoint', coordinates: projection.padded([[178, -18], [-172, -14]]) };
  const base = projection.fitFlat(p, extent, target, 800);
  assert.deepStrictEqual(p.rotate(), [0, 0, 0]);
  assert.strictEqual(p.scale(), base.scale);
  // Ten degrees apart, so zoomed in far: a world much wider than the view
  assert.ok(2 * Math.PI * base.scale > 10 * 800);
  // Both in the extent, Samoa a world over to the east
  const world = 2 * Math.PI * base.scale;
  const [fx] = p([178, -18]), [sx] = p([-172, -14]);
  assert.ok(fx >= 19 && fx <= 781, String(fx));
  assert.ok(sx + world >= 19 && sx + world <= 781, String(sx + world));
  // The whole world fits no narrower than the view
  const wide = projection.fitFlat(p, extent, projection.whole(), 800);
  assert.ok(wide.scale >= 800 / (2 * Math.PI) - 1e-9);
});

test('one place is padded to a degree, so a fit does not zoom to a dot', () => {
  assert.deepStrictEqual(projection.padded([[10, 20]]), [[10, 20], [9.5, 19.5], [10.5, 20.5]]);
  const spread = projection.padded([[0, 0], [10, 4]]);
  assert.deepStrictEqual(spread.slice(2), [[0, 0], [10, 4]]);
});

test('the globe fits the view, faces what it fits and zooms to it', () => {
  const p = projection.newProjection('globe');
  assert.strictEqual(projection.fitSphere(p, 600, 400), 150);
  assert.deepStrictEqual(p.translate(), [300, 200]);
  const none = projection.fitGlobe(p, 600, 400, []);
  assert.deepStrictEqual(none, { baseScale: 150, k: 1 });
  const { baseScale, k } = projection.fitGlobe(p, 600, 400, [[10, 0], [12, 0]]);
  assert.strictEqual(baseScale, 150);
  assert.ok(near(p.rotate()[0], -11, 1e-6) && near(p.rotate()[1], 0, 1e-6));
  assert.ok(k > 1 && k <= 50);
  // Places on opposite sides fit the whole globe to 0.4 of the view
  assert.ok(near(projection.fitGlobe(p, 600, 400, [[0, 0], [180, 0]]).k, 0.4 * 400 / 150));
});

test('the globe reaches to the edge of its disc, or to the view\'s corners zoomed in past it', () => {
  const p = projection.newProjection('globe').scale(100).translate([300, 200]);
  assert.strictEqual(projection.globeReach(p, 600, 400), Math.PI / 2);
  assert.strictEqual(projection.fillsView(p, 600, 400), false);
  p.scale(1000);
  const corner = Math.hypot(300, 200) + 4;
  assert.ok(near(projection.globeReach(p, 600, 400), Math.asin(corner / 1000)));
  assert.strictEqual(projection.fillsView(p, 600, 400), true);
});

test('a blend runs from where the old projection puts a place to where the new one does', () => {
  const flat = projection.newProjection('mercator').scale(100).translate([300, 200]);
  const globe = projection.newProjection('globe').scale(150).translate([300, 200]).rotate([-20, -10, 0]);
  const from = projection.endOf(flat, false), to = projection.endOf(globe, true);
  assert.strictEqual(from.rotation, null);
  assert.deepStrictEqual(to.rotation, [-20, -10, 0]);
  const blend = projection.makeBlend(from, to);
  assert.strictEqual(blend.scale, 150);
  assert.strictEqual(blend.e, 0);
  // (Compared as the offset between two places: d3 recentres a projection on the place it
  // faces, so the blend's own origin isn't the ends')
  const place = [25, 12], other = [5, -8];
  const offset = (project, a, b) => { const p = project(a), q = project(b); return [p[0] - q[0], p[1] - q[1]]; };
  const close = (a, b) => near(a[0], b[0], 1e-3) && near(a[1], b[1], 1e-3);
  assert.ok(close(offset(blend.projection, place, other), offset(flat, place, other)), 'at 0, the flat map');
  // (The globe's far side is still in sight at the start, to the whole sphere)
  assert.ok(blend.facing && near(blend.angle, 179 * Math.PI / 180));
  blend.set(1);
  assert.strictEqual(blend.e, 1);
  assert.ok(close(offset(blend.projection, place, other), offset(globe, place, other)), 'at 1, the globe');
  assert.ok(near(blend.angle, Math.PI / 2));
  // Between flat maps, nothing is clipped
  const both = projection.makeBlend(from, projection.endOf(projection.newProjection('mercator').scale(200), false));
  assert.strictEqual(both.facing, null);
  assert.strictEqual(both.angle, Math.PI);
});

test('a blend draws each place where the end projections do, in absolute positions (#684)', () => {
  const flat = projection.newProjection('mercator').scale(100).translate([300, 200]);
  const globe = projection.newProjection('globe').scale(150).translate([300, 200]).rotate([-20, -10, 0]);
  const blend = projection.makeBlend(projection.endOf(flat, false), projection.endOf(globe, true));
  for (const place of [[25, 12], [-20, 10], [5, -8], [0, 0]]) {
    blend.set(0);
    const a = blend.projection(place), f = flat(place);
    assert.ok(near(a[0], f[0], 1e-3) && near(a[1], f[1], 1e-3), 'at 0 ' + place + ': ' + a + ' vs ' + f);
    blend.set(1);
    const b = blend.projection(place), g = globe(place);
    if (g) assert.ok(near(b[0], g[0], 1e-3) && near(b[1], g[1], 1e-3), 'at 1 ' + place + ': ' + b + ' vs ' + g);
  }
});

test('the blend eases in and out', () => {
  assert.strictEqual(projection.ease(0), 0);
  assert.strictEqual(projection.ease(0.5), 0.5);
  assert.strictEqual(projection.ease(1), 1);
  assert.ok(projection.ease(0.1) < 0.1 && projection.ease(0.9) > 0.9);
});

const features = [
  { type: 'Feature', properties: { name: 'A', population: 1e6, populationYear: 2019 }, geometry: null },
  { type: 'Feature', properties: { name: 'B', population: 2e6 }, geometry: null },
  { type: 'Feature', properties: { name: 'C' }, geometry: null }
];
const titleize = s => s[0].toUpperCase() + s.slice(1);

test('shading counts the nodes in each region, with the legend\'s range and title', () => {
  const counts = new Map([[features[0], 3], [features[2], 7]]);
  const regions = shadeRegions('countries', { features }, counts, { measure: 'count', name: 'country', titleize });
  assert.strictEqual(regions.kind, 'countries');
  assert.strictEqual(regions.perPerson, false);
  assert.deepStrictEqual(regions.list.map(r => r.value), [3, 0, 7]);
  assert.deepStrictEqual(regions.list.map(r => r.population), [1e6, 2e6, null]);
  assert.deepStrictEqual(regions.list.map(r => r.year), [2019, null, null]);
  assert.deepStrictEqual([regions.min, regions.max], [0, 7]);
  assert.strictEqual(regions.title, 'Nodes by Country');
  assert.strictEqual(regions.note, '');
  assert.strictEqual(shadeRegions('countries', { features }, counts, { measure: 'count', name: null, titleize }).title, 'Choose the Country field (Data)');
});

test('shading per 100,000 people leaves regions with no population unshaded', () => {
  const counts = new Map([[features[0], 5], [features[1], 5], [features[2], 7]]);
  const regions = shadeRegions('countries', { features }, counts, { measure: 'per100k', name: 'country', titleize });
  assert.strictEqual(regions.perPerson, true);
  assert.deepStrictEqual(regions.list.map(r => r.value), [0.5, 0.25, null]);
  assert.deepStrictEqual([regions.min, regions.max], [0.25, 0.5]);
  assert.strictEqual(regions.title, 'Cases per 100,000 people');
  assert.match(regions.note, /Each node counted as one case/);
  const color = t => t;
  assert.strictEqual(regionColor(regions, color, null), null);
  assert.strictEqual(regionColor(regions, color, 0.5), 1);
  assert.strictEqual(regionColor(regions, color, 0.25), 0);
  // One value throughout: the low end of the ramp
  assert.strictEqual(regionColor({ min: 2, max: 2 }, color, 2), 0);
});

test('the note on unplaced nodes says how many, or none when there is nothing to say', () => {
  assert.strictEqual(unplacedMessage(false, 3, 5), '');
  assert.strictEqual(unplacedMessage(true, 0, 5), '');
  assert.strictEqual(unplacedMessage(true, 5, 5), 'None of the 5 nodes could be placed on the map. Check the location fields under Data.');
  assert.strictEqual(unplacedMessage(true, 1, 1), '1 of 1 node couldn\'t be placed on the map: their locations are missing or not ones the map knows.');
  assert.strictEqual(unplacedMessage(true, 2, 1500), '2 of 1,500 nodes couldn\'t be placed on the map: their locations are missing or not ones the map knows.');
});

test('a link\'s stroke is parsed once for each color and alpha', () => {
  const strokeOf = strokeCache();
  assert.strictEqual(strokeOf('#ff0000', 0.5), 'rgba(255, 0, 0, 0.5)');
  assert.strictEqual(strokeOf('#ff0000', 1), 'rgb(255, 0, 0)');
  assert.strictEqual(strokeOf('not a color', 0.5), 'not a color');
});

// A canvas context that records what is drawn
function fakeContext() {
  const calls = [];
  const c = { calls, globalAlpha: 1, lineWidth: 1, strokeStyle: '', fillStyle: '' };
  for (const name of ['beginPath', 'moveTo', 'lineTo', 'bezierCurveTo', 'arc', 'fill', 'stroke', 'closePath']) {
    c[name] = (...args) => calls.push([name, ...args]);
  }
  return c;
}

function marksSetup({ globe = false, selected = false } = {}) {
  const nodes = [{ _id: 'a', selected }, { _id: 'b', selected: false }, { _id: 'off', selected: false }];
  const links = [{ source: 'a', target: 'b' }, { source: 'a', target: 'nowhere' }];
  const values = { 'map-link-show': true, 'map-node-show': true, 'link-color-variable': 'None', 'link-color': '#0000ff', 'link-opacity': 0,
    'map-link-transparency': 0.25, 'node-color-variable': 'None', 'node-color': '#00ff00', 'selected-color': '#ff8300', 'map-node-transparency': 0 };
  const places = { a: [0, 0], b: [10, 0], off: [100, 0] };
  const p = projection.newProjection(globe ? 'globe' : 'mercator').scale(100).translate([200, 100]);
  const m = {
    MT: { getVisibleLinks: () => links, getVisibleNodes: () => nodes, linkColorValue: () => null },
    temp: { style: {} },
    settings: { get: key => values[key] },
    positions: new Map(Object.entries(places)),
    lonLat: id => places[id],
    // ('off' is out of sight)
    screenAt: place => place[0] === 100 ? null : p(place),
    projection: p, blending: false, world: 2 * Math.PI * 100,
    palette: { casing: 'casing' }, strokeOf: strokeCache(), matchId: null
  };
  return { m, frame: { globe, nodes: [], links: [] } };
}

test('the flat map strokes fewer links while it moves, and all once it stops (#661)', () => {
  const count = moving => {
    const c = fakeContext(), { m, frame } = marksSetup();
    const link = m.MT.getVisibleLinks()[0];
    m.MT.getVisibleLinks = () => Array.from({ length: 20000 }, () => link);
    m.moving = moving;
    drawMarks(/** @type {any} */ (c), 400, frame, /** @type {any} */ (m));
    return { drawn: c.calls.filter(x => x[0] === 'lineTo').length, frame: frame.links.length };
  };
  const still = count(false), moving = count(true);
  assert.strictEqual(moving.frame, 20000, 'the frame still lists every link');
  assert.strictEqual(still.drawn, 20000);
  assert.ok(moving.drawn > 0 && moving.drawn <= 6000, 'drawn ' + moving.drawn);
});

test('the flat map draws each placed link straight and each node in sight as a dot', () => {
  const c = fakeContext(), { m, frame } = marksSetup();
  drawMarks(/** @type {any} */ (c), 400, frame, /** @type {any} */ (m));
  assert.strictEqual(frame.links.length, 1, 'a link to a node with no place is left out');
  assert.strictEqual(frame.links[0].stroke, 'rgb(0, 0, 255)');
  assert.strictEqual(frame.linkAlpha, 0.75);
  assert.strictEqual(frame.nodeAlpha, 1);
  assert.deepStrictEqual(frame.nodes.map(n => n.d._id), ['a', 'b']);
  assert.deepStrictEqual(frame.nodes.map(n => n.fill), ['#00ff00', '#00ff00']);
  assert.strictEqual(c.calls.filter(([name]) => name === 'lineTo').length, 1);
  assert.strictEqual(c.calls.filter(([name]) => name === 'arc').length, 2);
  assert.strictEqual(frame.halo, undefined);
  assert.strictEqual(c.globalAlpha, 1);
});

test('the globe draws its links as curves under a casing, and rings the selected match', () => {
  const c = fakeContext(), { m, frame } = marksSetup({ globe: true, selected: true });
  m.matchId = 'a';
  drawMarks(/** @type {any} */ (c), 400, frame, /** @type {any} */ (m));
  assert.strictEqual(frame.links.length, 1);
  assert.strictEqual(frame.links[0].points.length, 3);
  // The casing, then the link's color: one curve each
  assert.strictEqual(c.calls.filter(([name]) => name === 'bezierCurveTo').length, 4);
  assert.strictEqual(frame.nodes[0].stroke, '#ff8300');
  assert.deepStrictEqual(frame.halo, { id: 'a', x: frame.nodes[0].x, y: frame.nodes[0].y });
  assert.ok(c.calls.some(([name, , , r]) => name === 'arc' && r === RADIUS + 4));
});
