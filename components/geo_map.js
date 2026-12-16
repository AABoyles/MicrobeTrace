// @ts-check
// The map view, loaded as an ES module by src/views.js (#339). MT, the session and temp come
// from ctx; d3 is a global.
//
// It draws with d3 on a canvas: the world flat (Mercator), or a globe that turns, shaded to
// look round. Over the land go the regions
// shaded by how many nodes they hold (a choropleth), the outlines, the user's GeoJSON, then
// the links and nodes. It replaced three views drawn with Leaflet and d3: the map, the
// choropleth and the globe. Everything it draws comes with MicrobeTrace, so it works offline
// and asks nothing of any other server.
import { MTBind } from '../src/binder.js';
import * as intl from '../src/format.js';
import { SHADE_FIELDS, MEASURED_BY_POPULATION, MIN_POPULATION, ratePer100k, rewind, jitterText, midway, naturalCurve, within } from '../src/geo.js';
import { createGeodata, viewOf, idealLevel } from '../src/geodata.js';
import { MapLayer, levelFor, globeView } from '../src/map-layers.js';
import { html } from '../src/trusted.js';

// d3-geo (and d3.now and d3.timer) are a lazy bundle, loaded before the view is set up (#354)
export const libraries = ['geo'];

// Space, behind the globe: black in the light and the dark theme alike (#507)
const SPACE = '#000000';
// A projection's change takes this long to show, in milliseconds (#506)
const TRANSITION = 750;
const OCEAN = '#c6d7e1', LAND = '#f4f2ec', BORDER = '#8f989e', OUTLINE = '#b3bbc1';
// A node's radius, and how near (in pixels) the pointer must be to a node or a link to point at it
const RADIUS = 5, NEAR = 8, NEAR_LINK = 4;
const MARGIN = 20;
// The detailed layers (#504), each shown by its setting (map-NAME-show)
const RIVER = '#7fa9c9', ROAD = '#c79a6b', RAIL = '#8a8f94', CITY = '#3d4449', URBAN = '#e6dccd';
// Airports and ports (#524): a symbol each (a cross for an airport's runways, a square for a
// port), named where there is room, an airport by its IATA code
const SPOTS = [
  { layer: 'airports', color: '#6a3d9a', shape: 'cross', label: (/** @type {any} */ p) => p.code || p.name },
  { layer: 'ports', color: '#1f5f8b', shape: 'square', label: (/** @type {any} */ p) => p.name },
];
// The names written on the map (#523), from data/labels.json, by kind: the setting that shows
// them, and how they look. Seas are in a lighter italic, so they don't read as places.
const LABELS = [
  { kind: 'countries', setting: 'map-labels-countries-show', font: 'bold 12px sans-serif', color: '#3d4449', halo: 'rgba(255, 255, 255, 0.85)' },
  { kind: 'provinces', setting: 'map-labels-states-show', font: '10px sans-serif', color: '#5d666c', halo: 'rgba(255, 255, 255, 0.85)' },
  { kind: 'seas', setting: 'map-labels-seas-show', font: 'italic 11px sans-serif', color: '#3f6f8c', halo: 'rgba(198, 215, 225, 0.9)' },
];
const DETAIL_SETTINGS = ['map-cities-show', 'map-rivers-show', 'map-roads-show', 'map-railways-show', 'map-urban-show', 'map-airports-show', 'map-ports-show'];
// While the globe moves, its outlines are drawn simplified to within this many pixels (#508)
const MOVING_DETAIL = 0.75;

// The settings each open copy of this view keeps to itself (#365)
export const settingsPrefix = 'map-';

export function mount(root, ctx) {
  const { MT, settings, events } = ctx;

  const $ = selector => root.querySelector(selector);
  const pane = $('.left-pane'), canvas = $('.map-canvas'), legend = $('.map-legend'), unplaced = $('.map-unplaced'), unplacedText = $('.map-unplaced-text'), detailNote = $('.map-detail-note');
  // Drawn by the CPU (which willReadFrequently asks for): drawing the outlines'
  // big paths on the GPU stalled the page's frames for seconds on an NVIDIA
  // machine, and on the CPU a frame with every county takes about 20 ms
  const context = canvas.getContext('2d', { willReadFrequently: true });
  // The nodes and links, drawn by the GPU over the map (#528; see render)
  const marks = /** @type {HTMLCanvasElement} */ ($('.map-marks'));
  const marksContext = /** @type {CanvasRenderingContext2D} */ (marks.getContext('2d'));
  let width = 0, height = 0, destroyed = false;

  const field = kind => {
    const value = settings.get('map-field-' + kind);
    return value && value !== 'None' ? value : null;
  };
  const fieldKeys = [...MT.locationKinds, 'lat', 'lon'].map(kind => 'map-field-' + kind);
  const globe = () => settings.get('map-projection') === 'globe';

  // The outlines, by name (countries, states), once loaded. The countries
  // are the land, so they always load.
  const maps = {};
  const needed = () => ['countries',
    (settings.get('map-states-show') || settings.get('map-shade') === 'states') && 'states',
    LABELS.some(l => settings.get(l.setting)) && 'labels'].filter(Boolean);
  function loadMaps() {
    needed().filter(name => !maps[name]).forEach(name => MT.getMapData(name + '.json').then(data => {
      if (destroyed) return;
      maps[name] = data;
      if (name === 'countries' && fitPending) fit();
      invalidate();
    }, error => MT.toast.error("The map's " + name + " couldn't be loaded. " + error.message)));
  }

  // The detailed geodata (#504): finer land, coasts and borders, and the layers the settings
  // ask for, in tiles for the part of the world in view (src/geodata.js). Each tile that
  // arrives draws the map's geography again.
  const geodata = createGeodata({ onLoad: () => invalidate() });
  const detailLayers = () => ['land', 'lakes', settings.get('map-countries-show') && 'coastline', settings.get('map-countries-show') && 'borders',
    settings.get('map-states-show') && 'admin1',
    ...['urban', 'rivers', 'roads', 'railways', 'cities', 'airports', 'ports'].filter(name => settings.get('map-' + name + '-show'))].filter(Boolean);
  // Says, once zoomed in far enough for detail, that there is none to show here
  function showDetailNote(view) {
    const hide = geodata.status !== 'missing' || !view || idealLevel(view.degreesPerPixel) < 2;
    if (detailNote.hidden !== hide) detailNote.hidden = hide;
  }
  // The detailed tiles the frame being drawn shows, by layer: { level, tiles, complete } (see
  // renderGeography)
  let detail = {};
  const tiles = name => detail[name] ? detail[name].tiles : [];
  // The finer land and coasts stand in for the base outlines once every tile in view is in
  const fine = name => Boolean(detail[name] && detail[name].complete);
  const fineCoasts = () => settings.get('map-countries-show') && fine('coastline') && fine('borders');
  // One setting shows states and provinces: the US states from data/states.json, until every
  // tile of the world's provinces in view is in, which has them too
  const fineStates = () => settings.get('map-states-show') && fine('admin1');

  // Where each node goes ([lat, lon], by _id), moved by the jitter setting
  let positions = new Map(), placeRequest = 0, fitted = false, framed = false, fitPending = false;
  const jitter = MT.jitterer(() => settings.get('map-node-jitter-km'));
  const at = id => jitter.at(id, positions.get(id));
  const lonLat = id => { const [lat, lon] = at(id); return [lon, lat]; };
  async function place() {
    const ticket = ++placeRequest;
    const visible = MT.getVisibleNodes();
    const located = await MT.locateNodes(visible, field);
    // A newer request, or a closed view, makes this one moot
    if (ticket !== placeRequest || destroyed) return;
    positions = located;
    showUnplaced(visible.length - visible.filter(d => located.has(d._id)).length, visible.length);
    if (!fitted && positions.size) {
      fitted = true;
      fit();
    }
    schedule();
  }

  // Says how many of the visible nodes have no place on the map, once a location
  // field is chosen: a place the map doesn't know (or a ZIP code that lost its
  // leading zero, #410) would otherwise leave a node off without a word
  // It can be dismissed, and stays so until what it says changes.
  let dismissed = '';
  function showUnplaced(missing, total) {
    const chosen = [...MT.locationKinds, 'lat'].some(kind => field(kind));
    const nodes = n => intl.count(n) + (n === 1 ? ' node' : ' nodes');
    const text = !chosen || missing === 0 ? '' : missing === total && total > 1 ? `None of the ${nodes(total)} could be placed on the map. Check the location fields under Data.` :
      `${intl.count(missing)} of ${nodes(total)} couldn't be placed on the map: their locations are missing or not ones the map knows.`;
    if (text && text !== dismissed) dismissed = '';
    unplaced.hidden = !text || text === dismissed;
    unplacedText.textContent = text;
  }
  unplaced.querySelector('.map-unplaced-close').addEventListener('click', () => {
    dismissed = unplacedText.textContent || '';
    unplaced.hidden = true;
  });

  // The shaded regions: each region of the kind chosen, with its count of
  // visible nodes, and the legend's title and range
  // A view that opens with shading already on (a saved session, or one set while it mounts)
  // frames the regions too, not only the nodes (#443)
  let regions = null, shadeRequest = 0, fitShading = settings.get('map-shade') !== 'none';
  async function shade() {
    const ticket = ++shadeRequest, kind = settings.get('map-shade');
    if (!SHADE_FIELDS[kind]) {
      regions = null;
      showLegend();
      return invalidate();
    }
    const [find, data] = await Promise.all([MT.placeFinders(field), MT.getMapData(kind + '.json')]);
    if (ticket !== shadeRequest || destroyed) return;
    const by = find[SHADE_FIELDS[kind]], counts = new Map();
    if (by) MT.getVisibleNodes().forEach(d => {
      const region = by(d);
      if (region) counts.set(region, (counts.get(region) || 0) + 1);
    });
    // Per 100,000 people only where regions have populations (#525)
    const perPerson = settings.get('map-shade-measure') === 'per100k' && MEASURED_BY_POPULATION.includes(kind);
    const list = data.features.map(feature => {
      const count = counts.get(feature) || 0, population = feature.properties.population;
      return { feature, count, population: typeof population === 'number' ? population : null, year: feature.properties.populationYear || null,
        rate: ratePer100k(count, population), value: perPerson ? ratePer100k(count, population) : count };
    });
    const values = list.map(r => r.value).filter(v => v != null);
    const name = field(SHADE_FIELDS[kind]);
    regions = { kind, data, list, perPerson, min: values.length ? Math.min(...values) : 0, max: values.length ? Math.max(...values) : 0,
      title: !name ? 'Choose the ' + MT.titleize(SHADE_FIELDS[kind]) + ' field (Data)' : perPerson ? 'Cases per 100,000 people' : 'Nodes by ' + MT.titleize(name),
      note: perPerson ? `Each node counted as one case. Populations estimated about 2019 for countries and 2025 for US states; regions with no estimate or under ${intl.count(MIN_POPULATION)} people are not shaded.` : '' };
    showLegend();
    // Waits for a shading that holds nodes: one computed before the nodes are located has
    // none, and fitting to it would leave out the regions that come next (#443)
    if (fitShading && values.some(Boolean)) {
      fitShading = false;
      fit();
    }
    invalidate();
  }
  const ramp = () => d3.scaleLinear().domain([0, 0.5, 1]).range(['low', 'medium', 'high'].map(level => settings.get('map-shade-color-' + level)));
  // (Null where a region has no value to shade, so it gets no fill)
  const regionColor = (color, value) => value == null ? null : regions.max > regions.min ? color((value - regions.min) / (regions.max - regions.min)) : color(0);
  const shown = v => regions.perPerson ? intl.number(v, { maximumFractionDigits: 1 }) : String(v);

  // The legend of the shading: what's counted over the color ramp, with the
  // lowest and highest counts below it
  function showLegend() {
    legend.hidden = !regions;
    if (!regions) return;
    const color = ramp();
    legend.querySelector('.legend-title').textContent = regions.title;
    legend.querySelector('.legend-ramp').style.background = `linear-gradient(to right, ${[0, 0.5, 1].map(t => d3.rgb(color(t)).formatHex()).join(', ')})`;
    const [low, high] = legend.querySelectorAll('.legend-ends span');
    low.textContent = shown(regions.min);
    high.textContent = shown(regions.max);
    const note = legend.querySelector('.legend-note');
    note.textContent = regions.note;
    note.hidden = !regions.note;
  }
  // The legend, as drawn into an exported image, at the bottom left
  function paintLegend(c, h) {
    if (!regions) return;
    const color = ramp(), x = 10, w = 200, top = h - 64;
    c.fillStyle = 'rgba(255, 255, 255, 0.9)';
    c.fillRect(x, top, w + 16, 56);
    c.fillStyle = '#212529';
    c.font = 'bold 13px sans-serif';
    c.textAlign = 'left';
    c.fillText(regions.title, x + 8, top + 17);
    const gradient = c.createLinearGradient(x + 8, 0, x + 8 + w, 0);
    [0, 0.5, 1].forEach(t => gradient.addColorStop(t, d3.rgb(color(t)).formatHex()));
    c.fillStyle = gradient;
    c.fillRect(x + 8, top + 24, w, 12);
    c.fillStyle = '#212529';
    c.font = '12px sans-serif';
    c.fillText(shown(regions.min), x + 8, top + 50);
    c.textAlign = 'right';
    c.fillText(shown(regions.max), x + 8 + w, top + 50);
  }

  // The projection. A flat one is fitted to the data (base), and zooming and
  // panning scale and move that fit (transform); the globe is fitted to the
  // view (baseScale), zooming scales it and dragging turns it.
  const sphere = { type: 'Sphere' }, graticule = d3.geoGraticule10();
  let projection, base = { scale: 1, translate: [0, 0] }, baseScale = 1, transform = d3.zoomIdentity;
  // Counts the projections made, so a frame knows when the one it drew under was replaced (#508)
  let projectionVersion = 0, currentKind = null;
  const newProjection = kind => kind === 'globe' ? d3.geoOrthographic().clipAngle(90).precision(0.3)
    // A flat map draws straight lines between the outlines' points, which are
    // close enough together; only the globe needs d3 to add points along its curves
    : d3.geoMercator().precision(0);
  function makeProjection() {
    const kind = currentKind = settings.get('map-projection');
    projection = newProjection(kind);
    projectionVersion++;
    $('.autorotate-toggle').hidden = kind !== 'globe';
    if (kind !== 'globe') stopSpinning();
  }
  function applyTransform() {
    if (globe()) projection.scale(baseScale * transform.k);
    else projection.scale(base.scale * transform.k).translate([base.translate[0] * transform.k + transform.x, base.translate[1] * transform.k + transform.y]);
  }

  // Dragging pans the flat map and turns the globe; the wheel, a double click
  // and the zoom buttons zoom
  // While the map moves (a drag, the wheel, a zoom's transition, autorotation), the globe
  // draws its outlines simplified to under a pixel; the frame after it stops draws them in
  // full (#508). An animation of the view (a projection's transition, say) counts as a
  // gesture too: gestures++ as it starts, and gestures-- and schedule() as it ends.
  let gestures = 0;
  const moving = () => gestures > 0 || !!spinner;
  const zoom = d3.zoom().on('start', () => { gestures++; }).on('end', () => {
    gestures = Math.max(0, gestures - 1);
    recenterWorld();
    schedule();
  }).on('zoom', e => {
    const t = e.transform, source = e.sourceEvent;
    if (globe() && source && source.type !== 'wheel' && source.type !== 'dblclick') {
      // Turning the globe as far as the pointer moves over its surface
      const r = projection.rotate(), degrees = 180 / Math.PI / projection.scale();
      projection.rotate([r[0] + (t.x - transform.x) * degrees, Math.max(-90, Math.min(90, r[1] - (t.y - transform.y) * degrees)), r[2]]);
    }
    transform = t;
    applyTransform();
    MT.tooltip(null);
    schedule();
  });
  const selection = d3.select(canvas).call(zoom);
  // (A transform set from code, as fitting does, without turning the globe)
  const setTransform = t => selection.call(zoom.transform, t);

  // The flat map loops: past 180 degrees east is 180 west again. Its world is drawn as often as
  // the view needs (twice where the antimeridian is in view), and each node, link and city
  // where its copy is in view. Zooming out stops when the world is as wide as the view, so no
  // place can be in view twice.
  const worldWidth = () => 2 * Math.PI * projection.scale();
  // The x of a place on the flat map, moved by whole worlds into the band centred on the view
  // that is one world wide
  const wrapX = x => {
    const world = worldWidth(), left = (width - world) / 2;
    return left + ((((x - left) % world) + world) % world);
  };
  // The fewest the zoom may go to: the world as wide as the view
  const flatMinimum = () => width / (2 * Math.PI * base.scale);
  // Limits zooming, and zooms in if the view (made wider, say) now shows more than one world
  function capZoom() {
    if (globe()) return;
    const least = flatMinimum();
    zoom.scaleExtent([least, Math.max(1, 1e7 / base.scale)]);
    if (transform.k >= least) return;
    // (About the middle of the view)
    const f = least / transform.k, cx = width / 2, cy = height / 2;
    setTransform(d3.zoomIdentity.translate(cx - (cx - transform.x) * f, cy - (cy - transform.y) * f).scale(least));
  }
  // Pans by whole worlds, which changes nothing in view, so the world drawn under the projection
  // is the one in the middle of the view: done when a gesture ends (not during one, whose
  // pointer is pinned to a place under the old transform) and before a projection changes.
  function recenterWorld() {
    if (globe() || blend || !width) return;
    const world = worldWidth(), west = projection.translate()[0] - world / 2;
    const n = Math.floor((width / 2 - west) / world);
    if (n) setTransform(d3.zoomIdentity.translate(transform.x + n * world, transform.y).scale(transform.k));
  }

  // Switching projections (#506): for TRANSITION ms each place is drawn between where the old
  // projection put it and where the new one does (as in Observable's "projection transitions"),
  // through a d3 projection of its own whose raw function blends the two in pixels. A globe's far side is clipped by a circle that grows from a hemisphere to the
  // whole sphere (or shrinks back) as the globe goes (or comes). The animation counts as a
  // gesture, so its frames are simplified, and the frame after it is drawn in full, under the
  // real projection, so it ends just where an instant switch does.
  let blend = null;
  const DEGREES = 180 / Math.PI;
  const dropTransition = () => {
    if (!blend) return;
    cancelAnimationFrame(blend.raf);
    blend = null;
    gestures = Math.max(0, gestures - 1);
    schedule();
  };
  // Where a projection puts a place, and what it is for the blend
  const endOf = (project, isGlobe) => ({ at: project, globe: isGlobe, scale: project.scale ? project.scale() : 1,
    rotation: isGlobe ? project.rotate() : null });
  function startTransition(from) {
    const to = endOf(projection, globe());
    const state = { rotation: [0, 0, 0] };
    const mix = t => (lambda, phi) => {
      // The blend's own rotation is the globe's, so the places the end projections need are
      // the ones before it
      const place = d3.geoRotation(state.rotation).invert([lambda * DEGREES, phi * DEGREES]);
      // (Mercator's poles are out at infinity)
      const at = end => end.at(end.globe ? place : [place[0], Math.max(-85, Math.min(85, place[1]))]);
      let a = at(from), b = at(to);
      const fine = p => p && isFinite(p[0]) && isFinite(p[1]);
      if (!fine(a)) a = b;
      if (!fine(b)) b = a;
      return fine(a) ? [a[0] + t * (b[0] - a[0]), -(a[1] + t * (b[1] - a[1]))] : [NaN, NaN];
    };
    const mutate = d3.geoProjectionMutator(mix);
    const mixed = mutate(0).scale(1).translate([0, 0]).precision(1);
    blend = { from, to, projection: mixed, e: 0, angle: Math.PI, facing: null, raf: 0,
      scale: Math.max(from.scale, to.scale) };
    gestures++;
    const set = e => {
      blend.e = e;
      state.rotation = from.globe ? from.rotation : to.globe ? projection.rotate() : [0, 0, 0];
      mutate(e);
      mixed.rotate(state.rotation);
      const round = from.globe ? 1 - e : to.globe ? e : null;
      // From a hemisphere to nearly all of the sphere
      if (round === null) {
        mixed.clipAngle(null);
        blend.angle = Math.PI;
        blend.facing = null;
      } else {
        const degrees = 90 + 89 * (1 - round);
        mixed.clipAngle(degrees);
        blend.angle = degrees / DEGREES;
        blend.facing = [-state.rotation[0], -state.rotation[1]];
      }
    };
    const begin = performance.now();
    const step = () => {
      if (!blend || destroyed) return;
      const e = Math.min(1, (performance.now() - begin) / TRANSITION);
      if (e >= 1) return dropTransition();
      set(e < 0.5 ? 4 * e * e * e : 1 - Math.pow(-2 * e + 2, 3) / 2);
      schedule();
      blend.raf = requestAnimationFrame(step);
    };
    set(0);
    schedule();
    blend.raf = requestAnimationFrame(step);
  }

  // Fits the nodes and the shaded regions holding nodes (or, with neither, the
  // whole map), clear of the toolbar and of the tables docked at the right
  function fit() {
    if (!width || !height || !maps.countries) return void (fitPending = true);
    fitPending = false;
    framed = true;
    const points = Array.from(positions.keys(), lonLat);
    const counted = regions ? regions.list.filter(r => r.count).map(r => r.feature) : [];
    const room = MT.dockRoom(root);
    if (globe()) {
      // Turns the globe to face them, and zooms until they fill most of the
      // view (no closer than the whole globe, no further than 50 times that)
      projection.rotate([0, 0, 0]).fitExtent([[50, 50], [width - 50, height - 50]], sphere);
      baseScale = projection.scale();
      zoom.scaleExtent([0.5, 50]);
      const spots = points.concat(counted.map(f => d3.geoCentroid(f)));
      let k = 1;
      if (spots.length) {
        const center = d3.geoCentroid({ type: 'MultiPoint', coordinates: spots });
        projection.rotate([-center[0], -center[1], 0]);
        // A point at angle a from the center sits sin(a) of the radius from it
        const spread = d3.max(spots, p => d3.geoDistance(center, p));
        const reach = spread < Math.PI / 2 ? Math.sin(spread) : 1;
        k = Math.max(1, Math.min(50, 0.4 * Math.min(width, height) / (baseScale * Math.max(reach, 0.001))));
      }
      setTransform(d3.zoomIdentity.scale(k));
    } else {
      const features = counted.slice();
      if (points.length) features.push({ type: 'Feature', geometry: { type: 'MultiPoint', coordinates: padded(points) } });
      const extent = [[MARGIN, MARGIN + 40], [Math.max(MARGIN + 1, width - MARGIN - room), height - MARGIN]];
      const target = features.length ? { type: 'FeatureCollection', features } : whole();
      // Fitted turned to face the middle of what it fits, so places either side of the
      // antimeridian (Fiji and Samoa) are fitted together, the short way; then the same fit
      // unturned, the map looping to show them side by side
      const [[west], [east]] = d3.geoBounds(target);
      const middle = east >= west ? (west + east) / 2 : (west + east + 360) / 2;
      projection.rotate([-middle, 0, 0]).fitExtent(extent, target);
      let scale = projection.scale(), [tx, ty] = projection.translate();
      tx -= scale * middle / DEGREES;
      // No narrower than the view, zoomed about the middle of the fit
      const least = width / (2 * Math.PI);
      if (scale < least) {
        const cx = (extent[0][0] + extent[1][0]) / 2, cy = (extent[0][1] + extent[1][1]) / 2, f = least / scale;
        [scale, tx, ty] = [least, cx + (tx - cx) * f, cy + (ty - cy) * f];
      }
      projection.rotate([0, 0, 0]).scale(scale).translate([tx, ty]);
      base = { scale, translate: [tx, ty] };
      // Out to the whole world, in to a street
      zoom.scaleExtent([flatMinimum(), Math.max(1, 1e7 / base.scale)]);
      setTransform(d3.zoomIdentity);
      recenterWorld();
    }
    schedule();
  }
  // Points spread over at least a degree, so one place doesn't fit as a dot
  function padded(points) {
    const [[x0, y0], [x1, y1]] = [[d3.min(points, p => p[0]), d3.min(points, p => p[1])], [d3.max(points, p => p[0]), d3.max(points, p => p[1])]];
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, dx = Math.max(0.5, (x1 - x0) / 2), dy = Math.max(0.5, (y1 - y0) / 2);
    return points.concat([[cx - dx, cy - dy], [cx + dx, cy + dy]]);
  }
  // What a flat projection shows with nothing to fit: the inhabited world
  const whole = () => ({ type: 'MultiPoint', coordinates: [[-170, 72], [180, -56]] });

  // Drawing --------------------------------------------------------------------

  // What the last frame drew: for pointing at things, and for the tests
  let drawn = { nodes: [], links: [] }, quadtree = null;

  // The layers of geography, bottom to top (#508). Each names the GeoJSON it draws (data,
  // which returns null to draw nothing, or a list of GeoJSON objects, as the tiles of the
  // detailed layers are) and how: `fill` and `stroke` return colors, `alpha` the fill's
  // opacity, and `width` is the line's in pixels, or `widthOf` gives each feature's (each then
  // stroked on its own); `each` colors each feature by its index instead (the shading).
  // `flag` names what the frame reports it drew, for the tests.
  //
  // Each GeoJSON object is drawn as a MapLayer (src/map-layers.js), which keeps its projected
  // paths, its features' caps for culling and its simplified copies. The detailed layers
  // (#504) list their tiles for the view, so each tile is a MapLayer of its own: a flat map
  // keeps a tile's paths while it's in view, and the globe culls and simplifies it as it does
  // the outlines. To add geography, add an entry, or have an entry's data return other GeoJSON
  // (a MapLayer can also swap its data with setData); then call invalidate(), since the map
  // keeps its last picture of the geography (see render) until a setting, the data or the
  // projection changes.
  /** @type {any[]} */
  const layers = [
    { id: 'land', data: () => !fine('land') && maps.countries, fill: () => LAND },
    { id: 'land tiles', data: () => tiles('land'), fill: () => LAND },
    // Built-up areas (#526) on the land, under the lakes and every line
    { id: 'urban', data: () => tiles('urban'), fill: () => URBAN },
    { id: 'lakes', data: () => tiles('lakes'), fill: () => OCEAN },
    { id: 'regions', data: () => regions && regions.data, alpha: () => 1 - settings.get('map-shade-transparency'), flag: 'regions',
      each: () => { const color = ramp(); return i => regionColor(color, regions.list[i].value); } },
    { id: 'states', data: () => settings.get('map-states-show') && !fineStates() && maps.states, stroke: () => OUTLINE, width: 0.5, flag: 'states' },
    { id: 'borders', data: () => settings.get('map-countries-show') && !fineCoasts() && maps.countries, stroke: () => BORDER, width: 0.8, flag: 'borders' },
    { id: 'coastline', data: () => fineCoasts() && maps.countries && tiles('coastline'), stroke: () => BORDER, width: 0.8, flag: 'borders' },
    { id: 'border tiles', data: () => fineCoasts() && maps.countries && tiles('borders'), stroke: () => BORDER, width: 0.8 },
    { id: 'admin1', data: () => fineStates() && tiles('admin1'), stroke: () => OUTLINE, width: 0.5, flag: 'provinces' },
    { id: 'rivers', data: () => tiles('rivers'), stroke: () => RIVER, widthOf: f => [1.6, 1.2, 0.8][(f.properties.rank || 3) - 1] || 0.8 },
    { id: 'railways', data: () => tiles('railways'), stroke: () => RAIL, width: 0.7 },
    { id: 'roads', data: () => tiles('roads'), stroke: () => ROAD, widthOf: f => f.properties.rank === 1 ? 1.2 : 0.7 },
    { id: 'graticule', data: () => settings.get('map-graticule-show') && graticule, stroke: () => 'rgba(60, 70, 80, 0.35)', width: 0.5, flag: 'graticule' }
    // (and the user's GeoJSON files, added below)
  ];
  // Each GeoJSON object's MapLayer. Each open copy of the view keeps its own, since their
  // paths follow its projection.
  const mapLayers = new WeakMap();
  const layerOf = data => {
    if (!mapLayers.has(data)) mapLayers.set(data, new MapLayer(data));
    return mapLayers.get(data);
  };

  // How a frame draws its layers: a flat map projects each feature once at its fitted scale
  // (base) and draws the paths moved and scaled as zoomed, so zooming and panning project
  // nothing; the globe projects each frame, leaving out what's out of sight, simplified while
  // it moves (see src/map-layers.js)
  let atFit = null, frameCount = 0;
  function layerView() {
    // Between two projections, each frame projects everything afresh under the blend (#506)
    if (blend) return { key: 'blend ' + (++frameCount), level: levelFor(MOVING_DETAIL / blend.scale), projection: blend.projection, globe: null };
    if (!globe()) {
      const key = 'flat ' + projectionVersion + ' ' + base.scale + ' ' + base.translate;
      if (!atFit || atFit.key !== key) atFit = { key, projection: newProjection(settings.get('map-projection')).scale(base.scale).translate(base.translate) };
      return { key, level: 0, projection: atFit.projection, globe: null };
    }
    // How far from the point it faces the globe shows: to the edge of the disc, or to the
    // farthest corner of the view when zoomed in past it (with a few pixels to spare, for lines)
    const [cx, cy] = projection.translate(), radius = projection.scale();
    const corner = Math.max(...[[0, 0], [width, 0], [0, height], [width, height]].map(([x, y]) => Math.hypot(x - cx, y - cy))) + 4;
    const reach = corner >= radius ? Math.PI / 2 : Math.asin(corner / radius);
    return { key: 'globe ' + (++frameCount), level: moving() ? levelFor(MOVING_DETAIL / radius) : 0,
      projection, globe: globeView(projection, reach) };
  }

  // Draws the layers, the sea under them and (on the globe) the light over them
  function renderGeography(c, w, h, frame, view, screen) {
    // The detailed tiles for this view (#504)
    // (None while the map animates between projections, whose frames project everything afresh:
    // its built-up areas, roads, rivers and cities took each frame from about 30 ms to 60, and a
    // slow machine had time for one frame of the 750 ms, #506. It's drawn as the base map until
    // the animation ends, as the names are left out while the map moves, #508.)
    const shown = viewOf(projection, w, h);
    detail = blend ? {} : geodata.want(shown, detailLayers());
    if (screen) showDetailNote(shown);
    Object.entries(detail).forEach(([name, d]) => frame.detail[name] = { level: d.level, tiles: d.tiles.length, complete: d.complete });
    // The sea, and the land on it. The globe stands off the page on its shadow;
    // a flat map is sea to its edges.
    c.fillStyle = OCEAN;
    if (blend) drawBlendedSea(c, w, h);
    else if (frame.globe) drawSphere(c, w, h, screen);
    else c.fillRect(0, 0, w, h);

    const flat = !frame.globe && !blend, k = flat ? transform.k : 1;
    const draw = (spec, layer) => {
      if (spec.flag) frame[spec.flag] = spec.flag === 'regions' ? layer.size : true;
      if (spec.alpha) c.globalAlpha = spec.alpha();
      if (spec.each) {
        // Each feature filled in its own color
        const color = spec.each();
        for (let i = 0; i < layer.size; i++) {
          const shape = layer.featurePath(i, view);
          if (!shape) continue;
          const fill = color(i);
          if (!fill) continue;
          c.fillStyle = fill;
          c.fill(shape);
        }
      } else if (spec.fill) {
        c.fillStyle = spec.fill();
        c.fill(layer.path(view));
      }
      c.globalAlpha = 1;
      if (spec.stroke && spec.widthOf) {
        c.strokeStyle = spec.stroke();
        for (let i = 0; i < layer.size; i++) {
          const shape = layer.featurePath(i, view);
          if (!shape) continue;
          c.lineWidth = spec.widthOf(layer.data.features[i]) / k;
          c.stroke(shape);
        }
      } else if (spec.stroke) {
        c.strokeStyle = spec.stroke();
        c.lineWidth = spec.width / k;
        c.stroke(layer.path(view));
      }
    };
    const drawLayers = () => layers.forEach(spec => {
      const data = spec.data();
      if (!data) return;
      if (Array.isArray(data)) {
        if (spec.flag) frame[spec.flag] = true;
        data.forEach(tile => draw(spec, layerOf(tile)));
      }
      else draw(spec, layerOf(data));
    });
    if (flat) {
      // Each world that is in view: the one under the projection, and the one beside it
      // where the antimeridian is in view
      const world = worldWidth(), west = projection.translate()[0] - world / 2;
      frame.worlds = 0;
      for (let n = Math.floor(-west / world); world > 0 && west + n * world < w && frame.worlds < 3; n++) {
        c.save();
        c.transform(k, 0, 0, k, transform.x + n * world, transform.y);
        drawLayers();
        c.restore();
        frame.worlds++;
      }
    } else drawLayers();

    // The cities, larger ones first, each named where its name has room, after the countries',
    // states' and seas' names (#523), which keep clear of the cities' dots. While the map moves
    // there are no names, only the dots: placing them is left for when it stops (#508).
    const named = !(screen && moving()), at = screenOf();
    // The airports and ports (#524) are named last, where there is room.
    const cities = cityPoints(tiles('cities'), at, w, h);
    const spots = SPOTS.map(spec => ({ spec, points: cityPoints(tiles(spec.layer), at, w, h) }));
    const taken = [...cities, ...spots.flatMap(s => s.points)].map(({ p }) => [p[0] - 4, p[1] - 4, p[0] + 4, p[1] + 4]);
    if (named) frame.labels = drawLabels(c, at, w, h, taken);
    frame.named = drawCities(c, cities, w, h, named, taken);
    frame.spots = drawSpots(c, spots, named, taken);

    // The globe's light: brighter toward the top left, darker at the rim. Its gradient takes
    // 5 ms to fill, so while the globe moves it's a picture, kept until the globe's size or
    // place changes; still, it's drawn as it always was (#508).
    if (frame.globe) {
      const radius = projection.scale(), [cx, cy] = projection.translate();
      const paint = target => {
        target.beginPath();
        d3.geoPath(projection, target)(sphere);
        const light = target.createRadialGradient(cx - radius / 3, cy - radius / 3, 0, cx, cy, radius * 1.25);
        light.addColorStop(0, 'rgba(255, 255, 255, 0.35)');
        light.addColorStop(0.5, 'rgba(255, 255, 255, 0)');
        light.addColorStop(1, 'rgba(0, 0, 0, 0.3)');
        target.fillStyle = light;
        target.fill();
      };
      if (screen && moving()) picture('light', c, w, h, paint);
      else paint(c);
    }
  }

  // The sea between a globe and a flat map: space fades out (or in) as the globe goes (or
  // comes), and the sphere's outline, as the blend draws it, holds the sea (#506)
  function drawBlendedSea(c, w, h) {
    const space = blend.from.globe ? 1 - blend.e : blend.to.globe ? blend.e : 0;
    c.fillStyle = OCEAN;
    c.fillRect(0, 0, w, h);
    if (!space) return;
    c.globalAlpha = space;
    c.fillStyle = SPACE;
    c.fillRect(0, 0, w, h);
    c.globalAlpha = 1;
    c.fillStyle = OCEAN;
    c.beginPath();
    d3.geoPath(blend.projection, c)(sphere);
    c.fill();
  }

  // The globe's sea, on its shadow. The shadow's blur is slow to draw (14 ms a frame on a
  // CPU canvas, #508) and turning the globe doesn't move it, so while the globe moves it's a
  // picture, kept until the globe's size or place changes. (The picture's blur differs from
  // the canvas's own by a shade at the view's corners, so a still globe draws it afresh.)
  // Zoomed in so far that the globe fills the view, there's no shadow to see.
  function drawSphere(c, w, h, screen) {
    const [cx, cy] = projection.translate(), radius = projection.scale();
    if ([[0, 0], [w, 0], [0, h], [w, h]].every(([x, y]) => Math.hypot(x - cx, y - cy) < radius - 1)) return void c.fillRect(0, 0, w, h);
    const paint = target => {
      target.save();
      // Space, with the globe in it under a faint glow of atmosphere (a shadow would not
      // show on black) (#507)
      target.fillStyle = SPACE;
      target.fillRect(0, 0, w, h);
      target.fillStyle = OCEAN;
      target.shadowColor = 'rgba(120, 170, 255, 0.45)';
      target.shadowBlur = Math.min(40, radius / 8);
      target.beginPath();
      d3.geoPath(projection, target)(sphere);
      target.fill();
      target.restore();
    };
    if (screen && moving()) picture('sphere', c, w, h, paint);
    else paint(c);
  }
  // Pictures of what the globe draws under and over its geography, by name: each the size of
  // the screen's canvas, painted again when the globe's size or place changes
  const pictures = {};
  function picture(name, c, w, h, paint) {
    const key = [canvas.width, canvas.height, w, h, projection.scale(), projection.translate()].join(' ');
    let kept = pictures[name];
    if (!kept || kept.key !== key) {
      const copy = kept ? kept.canvas : document.createElement('canvas');
      copy.width = canvas.width;
      copy.height = canvas.height;
      const target = copy.getContext('2d', { willReadFrequently: true });
      target.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0);
      paint(target);
      kept = pictures[name] = { key, canvas: copy };
    }
    blit(c, kept.canvas);
  }
  // Copies a picture the size of the screen's canvas onto it, pixel for pixel
  function blit(c, picture) {
    c.save();
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.drawImage(picture, 0, 0);
    c.restore();
  }

  // Where a place is on screen, or null when it's out of sight (behind the globe). On the flat
  // map, the copy of it that's in view, or (if none is) the one nearest.
  // (Whether a point is on the side in sight is worked out by within, not d3.geoDistance, which
  // is slow to ask for each node and link, #533)
  function screenOf() {
    if (blend) {
      const { projection: mixed, facing, angle } = blend;
      const seen = facing && within(facing, angle);
      return point => (seen && !seen(point)) ? null : mixed(point);
    }
    if (!globe()) return point => {
      const p = projection(point);
      return p && [wrapX(p[0]), p[1]];
    };
    const seen = within([-projection.rotate()[0], -projection.rotate()[1]], Math.PI / 2);
    return point => seen(point) ? projection(point) : null;
  }

  // The cities of the detailed layers (#504) in view, greater first ({ city, p }: the feature and
  // its point on screen). Natural Earth ranks them (rank: 0 for the greatest).
  function cityPoints(list, screenAt, w, h) {
    const cities = list.flatMap(tile => tile.features).sort((a, b) => a.properties.rank - b.properties.rank || b.properties.population - a.properties.population);
    const out = [];
    for (const city of cities) {
      const p = screenAt(city.geometry.coordinates);
      if (p && p[0] >= -50 && p[1] >= -20 && p[0] <= w + 50 && p[1] <= h + 20) out.push({ city, p });
    }
    return out;
  }
  const overlapsAny = (box, taken) => taken.some(t => box[0] < t[2] && box[2] > t[0] && box[1] < t[3] && box[3] > t[1]);

  // The names of the countries, states and provinces, and seas the settings show (#523), centred on
  // their points, from the zoom Natural Earth says to show each up to the one it says to stop,
  // countries first, then states, then seas, and within each the lower rank first; one that
  // would overlap a name (or a city's dot) already placed is left out. `taken` gets the boxes of
  // those drawn. Drawn as text on the canvas, never as markup. Returns the names drawn, by kind.
  function drawLabels(c, screenAt, w, h, taken) {
    /** @type {Record<string, string[]>} */
    const drawn = {};
    const data = maps.labels;
    if (!data) return drawn;
    // The web map zoom this is: a world 256 pixels wide at zoom 0
    const zoom = Math.log2(2 * Math.PI * projection.scale() / 256);
    c.save();
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.lineJoin = 'round';
    c.lineWidth = 3;
    for (const style of LABELS) {
      const rows = settings.get(style.setting) && Array.isArray(data[style.kind]) ? data[style.kind] : [];
      const names = drawn[style.kind] = [];
      c.font = style.font;
      for (const row of rows) {
        if (!Array.isArray(row) || !(zoom >= row[3] && zoom < row[4])) continue;
        const p = screenAt([row[1], row[2]]), name = String(row[0]);
        if (!p || p[0] < 0 || p[1] < 0 || p[0] > w || p[1] > h) continue;
        const half = c.measureText(name).width / 2 + 2;
        const box = [p[0] - half, p[1] - 8, p[0] + half, p[1] + 8];
        if (box[0] < 0 || box[2] > w || overlapsAny(box, taken)) continue;
        taken.push(box);
        names.push(name);
        c.strokeStyle = style.halo;
        c.strokeText(name, p[0], p[1]);
        c.fillStyle = style.color;
        c.fillText(name, p[0], p[1]);
      }
    }
    c.restore();
    return drawn;
  }

  // Draws the airports and ports (SPOTS, #524), each layer's points as cityPoints gives them: a
  // symbol each, and (with labels) its name to the right where that overlaps nothing in `taken`.
  // Names are drawn as text on the canvas, never as markup. Returns, by layer, how many it drew
  // and how many it named.
  function drawSpots(c, spots, labels, taken) {
    /** @type {Record<string, { drawn: number, named: number }>} */
    const out = {};
    c.save();
    c.font = '10px sans-serif';
    c.textBaseline = 'middle';
    c.lineJoin = 'round';
    for (const { spec, points } of spots) {
      const counts = out[spec.layer] = { drawn: points.length, named: 0 };
      for (const { city: spot, p } of points) {
        c.beginPath();
        if (spec.shape === 'cross') {
          c.moveTo(p[0] - 3.5, p[1]); c.lineTo(p[0] + 3.5, p[1]);
          c.moveTo(p[0], p[1] - 3.5); c.lineTo(p[0], p[1] + 3.5);
        } else c.rect(p[0] - 2.5, p[1] - 2.5, 5, 5);
        c.strokeStyle = 'rgba(255, 255, 255, 0.9)';
        c.lineWidth = 4;
        c.stroke();
        c.strokeStyle = spec.color;
        c.lineWidth = 1.8;
        c.stroke();
        const name = String(spec.label(spot.properties) || '');
        if (!labels || !name) continue;
        const box = [p[0] + 5, p[1] - 6, p[0] + 7 + c.measureText(name).width, p[1] + 6];
        if (overlapsAny(box, taken)) continue;
        taken.push(box);
        counts.named++;
        c.strokeStyle = 'rgba(255, 255, 255, 0.85)';
        c.lineWidth = 3;
        c.strokeText(name, p[0] + 6, p[1]);
        c.fillStyle = spec.color;
        c.fillText(name, p[0] + 6, p[1]);
      }
    }
    c.restore();
    return out;
  }

  // Draws the cities (see cityPoints): a dot each, and (with labels) its name beside it where that
  // overlaps no other name, nor a box in `taken`, which gets the names'. Names are drawn as text
  // on the canvas, never as markup. Returns how many it named.
  function drawCities(c, cities, w, h, labels, taken) {
    if (!cities.length) return 0;
    let named = 0;
    c.save();
    c.font = '11px sans-serif';
    c.textBaseline = 'middle';
    c.lineJoin = 'round';
    for (const { city, p } of cities) {
      c.beginPath();
      c.arc(p[0], p[1], 2.5, 0, 2 * Math.PI);
      c.fillStyle = CITY;
      c.fill();
      const name = city.properties.name || '';
      if (!labels || !name) continue;
      const box = [p[0] + 5, p[1] - 7, p[0] + 7 + c.measureText(name).width, p[1] + 7];
      if (overlapsAny(box, taken)) continue;
      taken.push(box);
      named++;
      c.strokeStyle = 'rgba(255, 255, 255, 0.85)';
      c.lineWidth = 3;
      c.strokeText(name, p[0] + 6, p[1]);
      c.fillText(name, p[0] + 6, p[1]);
    }
    c.restore();
    return named;
  }

  // The screen's last picture of the geography (see render), and what it was drawn under
  let geographyCache = null, geographyVersion = 0;

  // Draws the map into a 2D context w by h pixels. The screen's frames (screen true) reuse
  // the last picture of the geography while nothing it shows has changed: selecting or
  // recoloring nodes, and the nodes' and links' settings, redraw only those over it (#508).
  // Its key holds what moves the geography (the projection, the zoom, the size); everything
  // else that changes it calls invalidate().
  // A link's stroke: its color at the alpha it's drawn with. There are few colors and many links,
  // so each stroke is parsed once.
  const strokes = new Map();
  function strokeOf(color, alpha) {
    const key = color + '|' + alpha;
    let stroke = strokes.get(key);
    if (stroke === undefined) {
      const parsed = d3.color(color);
      if (parsed) parsed.opacity = alpha;
      stroke = parsed ? parsed.toString() : color;
      strokes.set(key, stroke);
    }
    return stroke;
  }

  function render(c, w, h, screen = false) {
    const frame = { nodes: [], links: [], borders: false, graticule: false, states: false, provinces: false, labels: {}, spots: {}, regions: 0, worlds: 0, layers: userLayers.length, globe: globe() && !blend, transition: blend ? blend.e : 0, detail: {}, lod: 0, named: 0 };
    const view = layerView();
    frame.lod = view.level;
    c.clearRect(0, 0, w, h);
    const key = screen && !moving() && [geographyVersion, projectionVersion, canvas.width, canvas.height, w, h, projection.scale(), projection.translate(),
      projection.rotate ? projection.rotate() : 0, transform.k, transform.x, transform.y, view.level].join(' ');
    if (key && geographyCache && geographyCache.key === key) {
      blit(c, geographyCache.canvas);
      Object.assign(frame, geographyCache.flags);
    } else {
      renderGeography(c, w, h, frame, view, screen);
      if (key) {
        // (Copied before the nodes and links are drawn over it)
        const copy = geographyCache ? geographyCache.canvas : document.createElement('canvas');
        copy.width = canvas.width;
        copy.height = canvas.height;
        copy.getContext('2d', { willReadFrequently: true }).drawImage(canvas, 0, 0);
        const { borders, graticule, states, provinces, labels, spots, regions, worlds, detail, named } = frame;
        geographyCache = { key, canvas: copy, flags: { borders, graticule, states, provinces, labels, spots, regions, worlds, detail, named } };
      }
    }
    // On the screen the nodes and links go on a canvas of their own over the map's, which the
    // GPU draws: the map's canvas is drawn by the CPU (see context), which took seconds a frame
    // to draw 70,000 links, and the GPU a few milliseconds (#528). (Not copied onto the map's,
    // which would read the GPU's picture back every frame. An image export draws them onto
    // its own canvas, as it does the geography.)
    if (screen) {
      c = marksContext;
      c.setTransform(marks.width / w, 0, 0, marks.height / h, 0, 0);
      c.clearRect(0, 0, w, h);
    }
    const path = d3.geoPath(blend ? blend.projection : projection, c);

    const screenAt = screenOf();
    // Each node's place and its point on the screen, worked out once a frame, not again for
    // each of its links (#528)
    /** @type {Map<string, { place: [number, number], p: [number, number] | null }>} */
    const located = new Map();
    const locate = id => {
      let found = located.get(id);
      if (!found) {
        const place = /** @type {[number, number]} */ (lonLat(id));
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
      const world = worldWidth(), flat = !frame.globe && !blend;
      MT.getVisibleLinks().forEach(d => {
        if (!positions.has(d.source) || !positions.has(d.target)) return;
        const from = locate(d.source), to = locate(d.target), s = from.place, t = to.place, a = from.p, b = to.p;
        if (frame.globe && (!a || !b)) return;
        const color = colorVariable === 'None' ? linkColor : ctx.temp.style.linkColorMap(MT.linkColorValue(d, colorVariable));
        const alpha = colorVariable === 'None' ? 1 : ctx.temp.style.linkAlphaMap(MT.linkColorValue(d, colorVariable)) ?? 1;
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
        // Each an arc over the surface, under a dark casing, so light colors stand out from
        // the sea. One path for the casing and one for each color, unlike the flat map's
        // straight links (#528): a CPU strokes a curve at a time far slower than many at once.
        // (The curve is d3.curveNatural's, drawn without d3.line, #533.)
        c.beginPath();
        frame.links.forEach(({ points: [a, m, b] }) => naturalCurve(c, a, m, b));
        c.lineWidth = 3.5;
        c.strokeStyle = 'rgba(0, 0, 0, 0.35)';
        c.stroke();
        c.lineWidth = 2;
        groups.forEach((links, color) => {
          c.beginPath();
          links.forEach(({ points: [a, m, b] }) => naturalCurve(c, a, m, b));
          c.strokeStyle = color;
          c.stroke();
        });
      } else if (blend) {
        // Between projections, each link a curve through where the blend puts its ends and the
        // middle of its great circle (#534): d3's geoPath bent each through the blend point by
        // point, which took most of a second a frame with 70,000 links. One whose ends are more
        // than half the view apart (crossing the antimeridian as the map flattens) still goes
        // through geoPath, which cuts it there.
        c.lineWidth = 1.5;
        groups.forEach((links, color) => {
          c.beginPath();
          links.forEach(l => {
            const [a, b] = l.points;
            const m = a && b && Math.abs(a[0] - b[0]) < w / 2 ? screenAt(midway(l.s, l.t)) : null;
            if (m) naturalCurve(c, a, m, b);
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
        c.lineWidth = 1.5;
        groups.forEach((links, color) => {
          c.strokeStyle = color;
          links.forEach(({ points: [a, b] }) => {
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
        const fill = colorVariable === 'None' ? nodeColor : ctx.temp.style.nodeColorMap(d[colorVariable]);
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
    return frame;
  }

  // Draws a frame on the screen, at the screen's resolution. Whatever asks for frames, there's
  // at most one an animation frame.
  let pending = 0;
  function draw() {
    pending = 0;
    if (!width || !height || destroyed) return;
    const ratio = window.devicePixelRatio || 1;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    const start = performance.now();
    drawn = render(context, width, height, true);
    // How long it took, for the tests (#508)
    drawn.ms = performance.now() - start;
    quadtree = null;
  }
  const schedule = () => { if (!pending && !destroyed) pending = requestAnimationFrame(draw); };
  // Redraws the geography too: for a change that render's key doesn't see
  const invalidate = () => { geographyVersion++; schedule(); };

  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    const ratio = window.devicePixelRatio || 1;
    width = w;
    height = h;
    canvas.width = marks.width = Math.round(w * ratio);
    canvas.height = marks.height = Math.round(h * ratio);
    if (globe()) {
      // The globe stays the same size against the view
      const rotation = projection.rotate();
      projection.rotate([0, 0, 0]).fitExtent([[50, 50], [width - 50, height - 50]], sphere);
      baseScale = projection.scale();
      projection.rotate(rotation);
      applyTransform();
    }
    // The first time it has a size, it frames what it has
    if (fitPending || !framed) fit();
    else capZoom();
    schedule();
  }

  // Pointing at things ---------------------------------------------------------

  // The node, link or region under a point of the canvas, if any
  function hit([x, y]) {
    if (!quadtree) quadtree = d3.quadtree(drawn.nodes, n => n.x, n => n.y);
    const node = quadtree.find(x, y, NEAR);
    if (node) return { node: node.d };
    const linkTooltip = settings.get('map-link-tooltip-variable');
    if (linkTooltip && linkTooltip !== 'None') {
      const link = drawn.links.find(l => {
        for (let i = 1; i < l.points.length; i++) {
          if (l.points[i - 1] && l.points[i] && distance([x, y], l.points[i - 1], l.points[i]) <= NEAR_LINK) return true;
        }
        return false;
      });
      if (link) return { link: link.d };
    }
    if (regions) {
      const place = projection.invert([x, y]);
      if (place && (!globe() || d3.geoDistance(place, [-projection.rotate()[0], -projection.rotate()[1]]) <= Math.PI / 2)) {
        const region = regions.list.find(r => inBounds(r.feature, place) && d3.geoContains(r.feature, place));
        if (region) return { region };
      }
    }
    return {};
  }
  // From point p to the segment from a to b
  function distance([px, py], [ax, ay], [bx, by]) {
    const dx = bx - ax, dy = by - ay, length = dx * dx + dy * dy;
    const t = length ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length)) : 0;
    return Math.hypot(px - ax - t * dx, py - ay - t * dy);
  }
  // Whether a place is in a region's bounding box (worked out once), to check
  // only the regions it might be in
  const bounds = new WeakMap();
  function inBounds(feature, [lon, lat]) {
    if (!bounds.has(feature)) bounds.set(feature, d3.geoBounds(feature));
    const [[x0, y0], [x1, y1]] = bounds.get(feature);
    return lat >= y0 && lat <= y1 && (x0 <= x1 ? lon >= x0 && lon <= x1 : lon >= x0 || lon <= x1);
  }

  /** @returns {[number, number]} */
  const pointer = e => { const box = canvas.getBoundingClientRect(); return [e.clientX - box.left, e.clientY - box.top]; };
  // A region's name and count; in the per-person measure also its population and rate (#525)
  function regionTip({ feature, count, population, year, rate }) {
    const name = feature.properties.name;
    if (!regions.perPerson) return html`<b>${name}</b>&nbsp;${intl.count(count)}`;
    const people = population == null ? 'population unknown' : `population ${intl.count(population)}${year ? ' (about ' + year + ')' : ''}`;
    const text = rate == null ? `${intl.count(count)} nodes, ${people}, no rate shown` : `${intl.count(count)} nodes, ${people}, ${intl.number(rate, { maximumFractionDigits: 1 })} per 100,000`;
    return html`<b>${name}</b>&nbsp;${text}`;
  }
  function showTooltip(e) {
    const found = hit(pointer(e));
    const text = (key, d) => {
      const v = settings.get(key);
      return d && v && v !== 'None' && d[v] != null && d[v] !== '' ? String(d[v]) : '';
    };
    const content = found.node ? text('map-node-tooltip-variable', found.node)
      : found.link ? text('map-link-tooltip-variable', found.link)
      : found.region ? regionTip(found.region) : '';
    MT.tooltip(content || null, e);
    canvas.style.cursor = found.node ? 'pointer' : '';
  }
  canvas.addEventListener('pointermove', e => { if (!e.buttons) showTooltip(e); });
  canvas.addEventListener('pointerleave', () => MT.tooltip(null));
  // Clicking a node selects it alone (with Ctrl, adds or removes it)
  canvas.addEventListener('click', e => {
    const { node } = hit(pointer(e));
    if (!node) return;
    select(node, e.ctrlKey || e.metaKey);
  });
  function select(d, add) {
    MT.clickSelect(d, add);
    events.emit('node-selected', 'geo_map');
  }

  // The keyboard pans (or turns the globe) with the arrows, and zooms with + and -
  canvas.addEventListener('keydown', e => {
    const step = 60, moves = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    if (moves[e.key]) {
      e.preventDefault();
      if (globe()) {
        const r = projection.rotate(), degrees = 180 / Math.PI / projection.scale();
        projection.rotate([r[0] + moves[e.key][0] * degrees, Math.max(-90, Math.min(90, r[1] - moves[e.key][1] * degrees)), r[2]]);
        schedule();
      } else {
        selection.transition().duration(150).call(zoom.translateBy, moves[e.key][0] / transform.k, moves[e.key][1] / transform.k);
      }
    } else if (e.key === '+' || e.key === '=' || e.key === '-') {
      e.preventDefault();
      zoomBy(e.key === '-' ? 0.5 : 2);
    }
  });
  const zoomBy = k => selection.transition().duration(250).call(zoom.scaleBy, k);
  $('.zoom-in-button').addEventListener('click', () => zoomBy(2));
  $('.zoom-out-button').addEventListener('click', () => zoomBy(0.5));
  $('.fit-button').addEventListener('click', fit);

  // The globe turns by itself while autorotation is on
  let spinner = null;
  function stopSpinning() {
    if (spinner) spinner.stop();
    spinner = null;
    const button = $('.autorotate-toggle');
    button.classList.remove('active');
    button.querySelector('.bi').className = 'bi bi-play-fill';
    // (Drawn again in full detail)
    schedule();
  }
  $('.autorotate-toggle').addEventListener('click', () => {
    if (spinner) return stopSpinning();
    let last = d3.now();
    spinner = d3.timer(() => {
      const now = d3.now(), r = projection.rotate();
      projection.rotate([r[0] - (now - last) * 6 / 1000, r[1], r[2]]);
      last = now;
      schedule();
    });
    const button = $('.autorotate-toggle');
    button.classList.add('active');
    // Play to turn it, pause to stop
    button.querySelector('.bi').className = 'bi bi-pause-fill';
  });

  $('.reroll-button').addEventListener('click', () => {
    jitter.reroll();
    schedule();
  });
  // The jitter's distance in words, by the slider and to a screen reader (#530)
  function showJitter() {
    const text = jitterText(settings.get('map-node-jitter-km'));
    $('.jitter-value').textContent = text;
    $('[data-setting="map-node-jitter-km"]').setAttribute('aria-valuetext', text);
  }
  showJitter();

  // The user's GeoJSON files, each a layer over the outlines, lightly filled
  const userLayers = [];
  MT.geoJSONUpload($('.geojson-input'), $('.geojson-layers'), (data, color) => {
    const layer = { data: rewind(data), color };
    const spec = { id: 'user', data: () => layer.data, alpha: () => 0.15, fill: () => layer.color, stroke: () => layer.color, width: 1.5 };
    userLayers.push(layer);
    layers.push(spec);
    invalidate();
    return {
      setColor: color => { layer.color = color; invalidate(); },
      remove: () => {
        userLayers.splice(userLayers.indexOf(layer), 1);
        layers.splice(layers.indexOf(spec), 1);
        invalidate();
      }
    };
  }, '#990000');

  // Exporting ------------------------------------------------------------------

  function makeGeoJSON() {
    const nodes = MT.getVisibleNodes(true).filter(d => positions.has(d._id));
    const links = MT.getVisibleLinks(true).filter(d => positions.has(d.source) && positions.has(d.target));
    return {
      type: 'FeatureCollection',
      features: nodes.map(d => ({ type: 'Feature', geometry: { type: 'Point', coordinates: lonLat(d._id) }, properties: d }))
        .concat(links.map(d => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: [lonLat(d.source), lonLat(d.target)] }, properties: d })))
        .concat(regions ? regions.list.map(({ feature, count }) => ({ ...feature, properties: { ...feature.properties, nodes: count } })) : [])
    };
  }
  // An image of the map at the view's size, on the view's background
  function image(type, filename) {
    const copy = document.createElement('canvas');
    copy.width = width;
    copy.height = height;
    const c = copy.getContext('2d');
    c.fillStyle = getComputedStyle(canvas).backgroundColor;
    c.fillRect(0, 0, width, height);
    const page = document.createElement('canvas');
    page.width = width;
    page.height = height;
    render(page.getContext('2d'), width, height);
    c.drawImage(page, 0, 0);
    paintLegend(c, height);
    copy.toBlob(blob => MT.saveImage(blob, filename + '.' + type), 'image/' + type);
  }
  MT.paneToggle($('.settings-toggle'), pane);
  MT.tableExport(root, {
    ...Object.fromEntries(['png', 'jpeg', 'webp'].map(type => [type, filename => image(type, filename)])),
    geojson: filename => MT.exportBlob(JSON.stringify(makeGeoJSON()), 'application/json', filename + '.geojson')
  });

  // Settings and events --------------------------------------------------------

  const redraw = () => { loadMaps(); invalidate(); };
  const replace = () => { place(); shade(); };
  MT.pickLocationFields(settings, 'map-field-');
  makeProjection();
  const stop = [
    MTBind(pane, settings),
    settings.subscribe(fieldKeys, replace),
    settings.subscribe('map-projection', () => {
      // What the old projection showed (or, mid-transition, what the blend did), for the new one to start from
      const ready = framed && width && height && maps.countries && !fitPending;
      if (currentKind !== 'globe') recenterWorld();
      const was = blend ? endOf(blend.projection, false) : endOf(projection, currentKind === 'globe');
      dropTransition();
      makeProjection();
      fit();
      if (ready && !MT.reducedMotion()) startTransition(was);
    }),
    settings.subscribe('map-shade-measure', shade),
    settings.subscribe('map-shade', () => { fitShading = true; loadMaps(); shade(); }),
    settings.subscribe(['map-shade-color-low', 'map-shade-color-medium', 'map-shade-color-high'], () => { showLegend(); invalidate(); }),
    settings.subscribe(['map-countries-show', 'map-states-show', 'map-graticule-show', 'map-shade-transparency', ...DETAIL_SETTINGS, ...LABELS.map(l => l.setting)], redraw),
    // (These change only the nodes and links, drawn over the geography)
    settings.subscribe(['map-node-show', 'map-link-show', 'map-node-transparency', 'map-link-transparency', 'map-node-jitter-km', 'link-opacity'], schedule),
    settings.subscribe('map-node-jitter-km', showJitter),
    events.on('node-visibility', replace),
    ...['node-selected', 'node-color-change', 'selected-color-change', 'link-color-change', 'link-visibility'].map(type => events.on(type, schedule))
  ];
  loadMaps();
  replace();
  resize();

  const handle = ctx.temp.geoMap = {
    get projection() { return projection; },
    get positions() { return positions; },
    get drawn() { return drawn; },
    get regions() { return regions; },
    get transform() { return transform; },
    get transition() { return blend ? blend.e : null; },
    get maps() { return maps; },
    get geodata() { return geodata; },
    at, hit, redraw: invalidate, fit, select
  };
  return {
    // The page's floating panels this view shows (see MT.placePanels)
    panels: ['link-colors', 'node-colors'],
    resize,
    hide: stopSpinning,
    destroy() {
      // Stop the transition before the view goes (#498)
      dropTransition();
      destroyed = true;
      stop.forEach(fn => fn());
      stopSpinning();
      selection.interrupt().on('.zoom', null);
      if (pending) cancelAnimationFrame(pending);
      MT.tooltip(null);
      if (ctx.temp.geoMap === handle) delete ctx.temp.geoMap;
    }
  };
}
