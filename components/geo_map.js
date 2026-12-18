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
//
// This file keeps the view's state and wiring: what is loaded and placed, the projection and
// the zoom, the frames, pointing and the settings. Its parts by feature are in geo_map/ (#614,
// #667): projection.js (fitting, turning and blending projections), geography.js (the layers,
// the sea and the light), marks.js (the nodes and links), shading.js (the choropleth's numbers),
// labels.js, legend.js, palette.js, pointing.js and export.js.
import { MTBind } from '../src/binder.js';
import { SHADE_FIELDS, rewind, jitterText, within } from '../src/geo.js';
import { createGeodata, viewOf, idealLevel } from '../src/geodata.js';
import { MapLayer, levelFor, globeView } from '../src/map-layers.js';
import { SPOTS, LABELS, cityPoints, drawLabels, drawSpots, drawCities } from './geo_map/labels.js';
import { showLegend } from './geo_map/legend.js';
import { makeGeoJSON, image } from './geo_map/export.js';
import { paletteNow, onThemeChange } from './geo_map/palette.js';
import { distance, inBounds, regionTip } from './geo_map/pointing.js';
import { TRANSITION, newProjection, turned, facing, wrapX, fitSphere, fitGlobe, fitFlat, padded, whole, globeReach, fillsView, endOf, makeBlend, ease } from './geo_map/projection.js';
import { shadeRegions, unplacedMessage } from './geo_map/shading.js';
import { geographyLayers, drawLayer, drawBlendedSea, paintSphere, paintLight, blit, pictureCache } from './geo_map/geography.js';
import { strokeCache, drawMarks } from './geo_map/marks.js';
import { onSearchMatch } from '../src/view-search.js';

// d3-geo (and d3.now and d3.timer) are a lazy bundle, loaded before the view is set up (#354)
export const libraries = ['geo'];

// How near (in pixels) the pointer must be to a node or a link to point at it
const NEAR = 8, NEAR_LINK = 4;
const MARGIN = 20;
// The detailed layers (#504), each shown by its setting (map-NAME-show)
const DETAIL_SETTINGS = ['map-cities-show', 'map-rivers-show', 'map-roads-show', 'map-railways-show', 'map-urban-show', 'map-airports-show', 'map-ports-show'];
// While the globe moves, its outlines are drawn simplified to within this many pixels (#508)
const MOVING_DETAIL = 0.75;

// The settings each open copy of this view keeps to itself (#365)
export const settingsPrefix = 'map-';

// Whether the page has a hardware GPU: a WebGL renderer that names a software one (SwiftShader,
// llvmpipe, a basic renderer) or none says no. Read once.
let gpu = null;
function hasGPU() {
  if (gpu === null) {
    try {
      const gl = document.createElement('canvas').getContext('webgl');
      const info = gl && gl.getExtension('WEBGL_debug_renderer_info');
      const name = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
      gpu = !!gl && !/swiftshader|llvmpipe|software|softpipe|basic render/i.test(name);
      if (gl) gl.getExtension('WEBGL_lose_context')?.loseContext();
    } catch { gpu = false; }
  }
  return gpu;
}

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
  // (Not by the GPU where there is none: Chromium's software GPU stalled a drag for 14 to 22
  // seconds on about the eighth move of a map of 10,000 nodes and 70,000 links, #661)
  const marksContext = /** @type {CanvasRenderingContext2D} */ (marks.getContext('2d', { willReadFrequently: !hasGPU() }));
  let width = 0, height = 0, destroyed = false;
  // The colors of the theme the page shows (#558): land, sea, lines, names. Space behind the
  // globe is black in either (#507). Read afresh each frame, so a frame drawn after the theme
  // changes (onThemeChange, below, asks for one) is in the new colors.
  let palette = paletteNow();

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
    // (A match found before its place was known is brought into view now)
    if (revealPending) reveal();
  }

  // Says how many of the visible nodes have no place on the map, once a location
  // field is chosen: a place the map doesn't know (or a ZIP code that lost its
  // leading zero, #410) would otherwise leave a node off without a word
  // It can be dismissed, and stays so until what it says changes.
  let dismissed = '';
  function showUnplaced(missing, total) {
    const text = unplacedMessage([...MT.locationKinds, 'lat'].some(kind => field(kind)), missing, total);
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
      showLegend(legend, regions, settings);
      return invalidate();
    }
    const [find, data] = await Promise.all([MT.placeFinders(field), MT.getMapData(kind + '.json')]);
    if (ticket !== shadeRequest || destroyed) return;
    const by = find[SHADE_FIELDS[kind]], counts = new Map();
    if (by) MT.getVisibleNodes().forEach(d => {
      const region = by(d);
      if (region) counts.set(region, (counts.get(region) || 0) + 1);
    });
    regions = shadeRegions(kind, data, counts, { measure: settings.get('map-shade-measure'), name: field(SHADE_FIELDS[kind]), titleize: MT.titleize });
    showLegend(legend, regions, settings);
    // Waits for a shading that holds nodes: one computed before the nodes are located has
    // none, and fitting to it would leave out the regions that come next (#443)
    if (fitShading && regions.list.some(r => r.value)) {
      fitShading = false;
      fit();
    }
    invalidate();
  }
  // The projection. A flat one is fitted to the data (base), and zooming and
  // panning scale and move that fit (transform); the globe is fitted to the
  // view (baseScale), zooming scales it and dragging turns it.
  let projection, base = { scale: 1, translate: [0, 0] }, baseScale = 1, transform = d3.zoomIdentity;
  // Counts the projections made, so a frame knows when the one it drew under was replaced (#508)
  let projectionVersion = 0, currentKind = null;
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
  // full (#508). A projection's transition (blend) counts as moving too.
  // Whether a zoom gesture is under way is d3's own record of it (canvas.__zooming), read as each
  // ends, not a count of starts and ends: d3-zoom loses an end when gestures overlap (a wheel's
  // end, which comes 150 ms after it turns, clears the record of a zoom button's transition begun
  // after a click in the meantime, whose own end is then never sent), and a count stayed above
  // zero, so the map drew at low detail ever after (#657).
  let zooming = false;
  const moving = () => zooming || !!blend || !!spinner || turning;
  const zoom = d3.zoom().on('start', () => { zooming = true; }).on('end', () => {
    zooming = !!(/** @type {any} */ (canvas).__zooming);
    recenterWorld();
    schedule();
  }).on('zoom', e => {
    const t = e.transform, source = e.sourceEvent;
    if (globe() && source && source.type !== 'wheel' && source.type !== 'dblclick') {
      // Turning the globe as far as the pointer moves over its surface
      projection.rotate(turned(projection.rotate(), t.x - transform.x, t.y - transform.y, projection.scale()));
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

  // Switching projections (#506, see geo_map/projection.js): the animation counts as a gesture, so
  // its frames are simplified, and the frame after it is drawn in full, under the real
  // projection, so it ends just where an instant switch does.
  let blend = null;
  const dropTransition = () => {
    if (!blend) return;
    cancelAnimationFrame(blend.raf);
    blend = null;
    schedule();
  };
  function startTransition(from) {
    blend = makeBlend(from, endOf(projection, globe()));
    const begin = performance.now();
    const step = () => {
      if (!blend || destroyed) return;
      const e = Math.min(1, (performance.now() - begin) / TRANSITION);
      if (e >= 1) return dropTransition();
      blend.set(ease(e));
      schedule();
      blend.raf = requestAnimationFrame(step);
    };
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
      // Turns the globe to face them, and zooms until they fill most of the view
      const fitted = fitGlobe(projection, width, height, points.concat(counted.map(f => d3.geoCentroid(f))));
      baseScale = fitted.baseScale;
      zoom.scaleExtent([0.5, 50]);
      setTransform(d3.zoomIdentity.scale(fitted.k));
    } else {
      const features = counted.slice();
      if (points.length) features.push({ type: 'Feature', geometry: { type: 'MultiPoint', coordinates: padded(points) } });
      const extent = [[MARGIN, MARGIN + 40], [Math.max(MARGIN + 1, width - MARGIN - room), height - MARGIN]];
      const target = features.length ? { type: 'FeatureCollection', features } : whole();
      base = fitFlat(projection, extent, target, width);
      // Out to the whole world, in to a street
      zoom.scaleExtent([flatMinimum(), Math.max(1, 1e7 / base.scale)]);
      setTransform(d3.zoomIdentity);
      recenterWorld();
    }
    schedule();
  }

  // Drawing --------------------------------------------------------------------

  // What the last frame drew: for pointing at things, and for the tests
  let drawn = { nodes: [], links: [] }, quadtree = null;

  // The layers of geography, bottom to top (#508; see geo_map/geography.js). To add geography,
  // add an entry there, then call invalidate(), since the map keeps its last picture of the
  // geography (see render) until a setting, the data or the projection changes.
  /** @type {any[]} */
  const layers = geographyLayers({ settings, maps, tiles, fine, fineCoasts, fineStates, regions: () => regions, palette: () => palette });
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
    // (As far from the point it faces as the view shows)
    return { key: 'globe ' + (++frameCount), level: moving() ? levelFor(MOVING_DETAIL / projection.scale()) : 0,
      projection, globe: globeView(projection, globeReach(projection, width, height)) };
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
    c.fillStyle = palette.ocean;
    if (blend) drawBlendedSea(c, w, h, blend, palette);
    else if (frame.globe) drawSphere(c, w, h, screen);
    else c.fillRect(0, 0, w, h);

    const flat = !frame.globe && !blend, k = flat ? transform.k : 1;
    const drawLayers = () => layers.forEach(spec => {
      const data = spec.data();
      if (!data) return;
      if (Array.isArray(data)) {
        if (spec.flag) frame[spec.flag] = true;
        data.forEach(tile => drawLayer(c, spec, layerOf(tile), view, k, frame));
      }
      else drawLayer(c, spec, layerOf(data), view, k, frame);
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
    if (named) frame.labels = drawLabels(c, at, w, h, taken, maps.labels, projection.scale(), settings, palette);
    frame.named = drawCities(c, cities, w, h, named, taken, palette);
    frame.spots = drawSpots(c, spots, named, taken, palette);

    // The globe's light: brighter toward the top left, darker at the rim. Its gradient takes
    // 5 ms to fill, so while the globe moves it's a picture, kept until the globe's size or
    // place changes; still, it's drawn as it always was (#508).
    if (frame.globe) {
      const paint = target => paintLight(target, projection, palette);
      if (screen && moving()) picture('light', pictureKey(w, h), c, w, h, paint);
      else paint(c);
    }
  }

  // The globe's sea, on its shadow. The shadow's blur is slow to draw (14 ms a frame on a
  // CPU canvas, #508) and turning the globe doesn't move it, so while the globe moves it's a
  // picture, kept until the globe's size or place changes. (The picture's blur differs from
  // the canvas's own by a shade at the view's corners, so a still globe draws it afresh.)
  // Zoomed in so far that the globe fills the view, there's no shadow to see.
  function drawSphere(c, w, h, screen) {
    if (fillsView(projection, w, h)) return void c.fillRect(0, 0, w, h);
    const paint = target => paintSphere(target, projection, palette, w, h);
    if (screen && moving()) picture('sphere', pictureKey(w, h), c, w, h, paint);
    else paint(c);
  }
  // The pictures of the globe's sea and light (see geo_map/geography.js), painted again when the
  // globe's size or place changes
  const picture = pictureCache(canvas);
  const pictureKey = (w, h) => [palette.name, canvas.width, canvas.height, w, h, projection.scale(), projection.translate()].join(' ');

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
    if (!globe()) {
      const world = worldWidth();
      return point => {
        const p = projection(point);
        return p && [wrapX(p[0], width, world), p[1]];
      };
    }
    const seen = within([-projection.rotate()[0], -projection.rotate()[1]], Math.PI / 2);
    return point => seen(point) ? projection(point) : null;
  }

  // The screen's last picture of the geography (see render), and what it was drawn under
  let geographyCache = null, geographyVersion = 0;

  // A link's stroke, parsed once for each color and alpha (see geo_map/marks.js)
  const strokeOf = strokeCache();

  // Draws the map into a 2D context w by h pixels. The screen's frames (screen true) reuse
  // the last picture of the geography while nothing it shows has changed: selecting or
  // recoloring nodes, and the nodes' and links' settings, redraw only those over it (#508).
  // Its key holds what moves the geography (the projection, the zoom, the size); everything
  // else that changes it calls invalidate().
  function render(c, w, h, screen = false) {
    palette = paletteNow();
    const frame = { theme: palette.name,  nodes: [], links: [], borders: false, graticule: false, states: false, provinces: false, labels: {}, spots: {}, regions: 0, worlds: 0, layers: userLayers.length, globe: globe() && !blend, transition: blend ? blend.e : 0, detail: {}, lod: 0, named: 0 };
    const view = layerView();
    frame.lod = view.level;
    c.clearRect(0, 0, w, h);
    const key = screen && !moving() && [palette.name, geographyVersion, projectionVersion, canvas.width, canvas.height, w, h, projection.scale(), projection.translate(),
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
    // The search's current match is ringed on the screen (not in an exported image)
    drawMarks(c, w, frame, { MT, temp: ctx.temp, settings, positions, lonLat, screenAt: screenOf(), projection: blend ? blend.projection : projection,
      blending: !!blend, moving: screen && moving(), world: worldWidth(), palette, strokeOf, matchId: screen ? matchId : null });
    return frame;
  }

  // Draws a frame on the screen, at the screen's resolution. Whatever asks for frames, there's
  // at most one an animation frame.
  let pending = 0;

  // The search's current match (#654): the map pans to the node's place (the globe turns to face
  // it), gliding unless reduced motion is preferred (#191), and rings it. A node with no place
  // isn't drawn, and nothing moves; a map not shown yet, or still placing its nodes, moves once
  // it can.
  let matchId = null, revealPending = false, turning = false;
  function reveal() {
    revealPending = false;
    if (matchId === null) return;
    if (!width || !height || !framed || !positions.has(matchId)) return void (revealPending = true);
    const place = lonLat(matchId);
    if (globe()) return turnTo(place);
    const p = screenOf()(place);
    if (!p) return;
    // (The middle of the room clear of the tables docked at the right)
    const dx = (width - MT.dockRoom(root)) / 2 - p[0], dy = height / 2 - p[1];
    if (Math.hypot(dx, dy) < 1) return;
    // (Where to, from where the map is now: a glide to the match before, still under way, ends
    // wherever it is when this one starts)
    const to = d3.zoomIdentity.translate(transform.x + dx, transform.y + dy).scale(transform.k);
    if (MT.reducedMotion()) selection.interrupt().call(zoom.transform, to);
    else selection.transition().duration(500).call(zoom.transform, to);
  }
  // Turns the globe to face a place, the short way round
  function turnTo(place) {
    stopSpinning();
    const from = projection.rotate(), target = projection;
    const to = facing(from, place);
    selection.interrupt('search');
    if (MT.reducedMotion()) {
      projection.rotate(to);
      return schedule();
    }
    const turn = t => from.map((r, i) => r + (to[i] - r) * t);
    turning = true;
    selection.transition('search').duration(600)
      // (Not once the projection has been replaced, by a switch to the flat map)
      .tween('turn', () => t => { if (projection === target) projection.rotate(turn(t)); schedule(); })
      .on('end interrupt', () => { turning = false; schedule(); });
  }
  // The user's hand on the map stops a turn under way
  for (const type of ['pointerdown', 'wheel']) canvas.addEventListener(type, () => selection.interrupt('search'), { passive: true });
  function showMatch(id) {
    matchId = id;
    schedule();
    reveal();
  }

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
      baseScale = fitSphere(projection, width, height);
      projection.rotate(rotation);
      applyTransform();
    }
    // The first time it has a size, it frames what it has
    if (fitPending || !framed) fit();
    else capZoom();
    schedule();
    if (revealPending) reveal();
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
  /** @returns {[number, number]} */
  const pointer = e => { const box = canvas.getBoundingClientRect(); return [e.clientX - box.left, e.clientY - box.top]; };
  function showTooltip(e) {
    const found = hit(pointer(e));
    const text = (key, d) => {
      const v = settings.get(key);
      return d && v && v !== 'None' && d[v] != null && d[v] !== '' ? String(d[v]) : '';
    };
    const content = found.node ? text('map-node-tooltip-variable', found.node)
      : found.link ? text('map-link-tooltip-variable', found.link)
      : found.region ? regionTip(regions, found.region) : '';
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
    events.emit('node-selection-change', 'geo_map');
  }

  // The keyboard pans (or turns the globe) with the arrows, and zooms with + and -
  canvas.addEventListener('keydown', e => {
    const step = 60, moves = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    if (moves[e.key]) {
      e.preventDefault();
      if (globe()) {
        projection.rotate(turned(projection.rotate(), moves[e.key][0], moves[e.key][1], projection.scale()));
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

  MT.paneToggle($('.settings-toggle'), pane);
  MT.tableExport(root, {
    ...Object.fromEntries(['png', 'jpeg', 'webp'].map(type => [type, filename => image(MT, type, filename, { canvas, width, height, render, regions, settings })])),
    geojson: filename => MT.exportBlob(JSON.stringify(makeGeoJSON(MT, positions, lonLat, regions)), 'application/json', filename + '.geojson')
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
    settings.subscribe(['map-shade-color-low', 'map-shade-color-medium', 'map-shade-color-high'], () => { showLegend(legend, regions, settings); invalidate(); }),
    settings.subscribe(['map-countries-show', 'map-states-show', 'map-graticule-show', 'map-shade-transparency', ...DETAIL_SETTINGS, ...LABELS.map(l => l.setting)], redraw),
    // (These change only the nodes and links, drawn over the geography)
    settings.subscribe(['map-node-show', 'map-link-show', 'map-node-transparency', 'map-link-transparency', 'map-node-jitter-km', 'link-opacity'], schedule),
    settings.subscribe('map-node-jitter-km', showJitter),
    events.on('node-visibility-change', replace),
    // The map takes the theme's colors as it changes (#558)
    onThemeChange(invalidate),
    ...['node-selection-change', 'node-color-change', 'selected-color-change', 'link-color-change', 'link-visibility-change'].map(type => events.on(type, schedule)),
    onSearchMatch(events, showMatch)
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
      selection.interrupt().interrupt('search').on('.zoom', null);
      if (pending) cancelAnimationFrame(pending);
      MT.tooltip(null);
      if (ctx.temp.geoMap === handle) delete ctx.temp.geoMap;
    }
  };
}
