// @ts-check
// The map's geography: its layers, bottom to top, how each is drawn, and the globe's sea and
// light (#667, moved out of components/geo_map.js). The view decides what a frame shows and in
// how many worlds (see renderGeography there); these draw it. The code is as it was; what the
// layers read from the view comes in as functions, so each frame reads it afresh.
import { ramp } from './legend.js';
import { regionColor } from './shading.js';
import { SPHERE } from './projection.js';

/**
 * The layers of geography, bottom to top (#508). Each names the GeoJSON it draws (data, which
 * returns null to draw nothing, or a list of GeoJSON objects, as the tiles of the detailed layers
 * are) and how: `fill` and `stroke` return colors, `alpha` the fill's opacity, and `width` is the
 * line's in pixels, or `widthOf` gives each feature's (each then stroked on its own); `each`
 * colors each feature by its index instead (the shading). `flag` names what the frame reports it
 * drew, for the tests.
 *
 * Each GeoJSON object is drawn as a MapLayer (src/map-layers.js), which keeps its projected
 * paths, its features' caps for culling and its simplified copies. The detailed layers (#504)
 * list their tiles for the view, so each tile is a MapLayer of its own: a flat map keeps a tile's
 * paths while it's in view, and the globe culls and simplifies it as it does the outlines. To add
 * geography, add an entry, or have an entry's data return other GeoJSON (a MapLayer can also swap
 * its data with setData); then have the view invalidate(), since the map keeps its last picture
 * of the geography until a setting, the data or the projection changes.
 * @param {{ settings: any, maps: Record<string, any>, tiles: (name: string) => any[], fine: (name: string) => boolean,
 *   fineCoasts: () => boolean, fineStates: () => boolean, regions: () => any, palette: () => any }} v
 * @returns {any[]}
 */
export function geographyLayers({ settings, maps, tiles, fine, fineCoasts, fineStates, regions, palette }) {
  const graticule = d3.geoGraticule10();
  return [
    { id: 'land', data: () => !fine('land') && maps.countries, fill: () => palette().land },
    { id: 'land tiles', data: () => tiles('land'), fill: () => palette().land },
    // Built-up areas (#526) on the land, under the lakes and every line
    { id: 'urban', data: () => tiles('urban'), fill: () => palette().urban },
    { id: 'lakes', data: () => tiles('lakes'), fill: () => palette().ocean },
    { id: 'regions', data: () => regions() && regions().data, alpha: () => 1 - settings.get('map-shade-transparency'), flag: 'regions',
      each: () => { const color = ramp(settings), shaded = regions(); return i => regionColor(shaded, color, shaded.list[i].value); } },
    { id: 'states', data: () => settings.get('map-states-show') && !fineStates() && maps.states, stroke: () => palette().outline, width: 0.5, flag: 'states' },
    { id: 'borders', data: () => settings.get('map-countries-show') && !fineCoasts() && maps.countries, stroke: () => palette().border, width: 0.8, flag: 'borders' },
    { id: 'coastline', data: () => fineCoasts() && maps.countries && tiles('coastline'), stroke: () => palette().border, width: 0.8, flag: 'borders' },
    { id: 'border tiles', data: () => fineCoasts() && maps.countries && tiles('borders'), stroke: () => palette().border, width: 0.8 },
    { id: 'admin1', data: () => fineStates() && tiles('admin1'), stroke: () => palette().outline, width: 0.5, flag: 'provinces' },
    { id: 'rivers', data: () => tiles('rivers'), stroke: () => palette().river, widthOf: f => [1.6, 1.2, 0.8][(f.properties.rank || 3) - 1] || 0.8 },
    { id: 'railways', data: () => tiles('railways'), stroke: () => palette().rail, width: 0.7 },
    { id: 'roads', data: () => tiles('roads'), stroke: () => palette().road, widthOf: f => f.properties.rank === 1 ? 1.2 : 0.7 },
    { id: 'graticule', data: () => settings.get('map-graticule-show') && graticule, stroke: () => palette().graticule, width: 0.5, flag: 'graticule' }
    // (and the user's GeoJSON files, which the view adds)
  ];
}

// Draws one layer (spec, from geographyLayers) of one GeoJSON object (its MapLayer) as the view
// (MapLayer's) projects it, with lines k times thinner for a flat map zoomed k times (whose
// paths are scaled), and records what it drew in the frame
export function drawLayer(c, spec, layer, view, k, frame) {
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
}

// The sea between a globe and a flat map: space fades out (or in) as the globe goes (or
// comes), and the sphere's outline, as the blend draws it, holds the sea (#506)
export function drawBlendedSea(c, w, h, blend, palette) {
  const space = blend.from.globe ? 1 - blend.e : blend.to.globe ? blend.e : 0;
  c.fillStyle = palette.ocean;
  c.fillRect(0, 0, w, h);
  if (!space) return;
  c.globalAlpha = space;
  c.fillStyle = palette.space;
  c.fillRect(0, 0, w, h);
  c.globalAlpha = 1;
  c.fillStyle = palette.ocean;
  c.beginPath();
  d3.geoPath(blend.projection, c)(SPHERE);
  c.fill();
}

// Space, with the globe's sea in it under a faint glow of atmosphere (a shadow would not show
// on black) (#507)
export function paintSphere(target, projection, palette, w, h) {
  const radius = projection.scale();
  target.save();
  target.fillStyle = palette.space;
  target.fillRect(0, 0, w, h);
  target.fillStyle = palette.ocean;
  target.shadowColor = 'rgba(120, 170, 255, 0.45)';
  target.shadowBlur = Math.min(40, radius / 8);
  target.beginPath();
  d3.geoPath(projection, target)(SPHERE);
  target.fill();
  target.restore();
}

// The globe's light: brighter toward the top left, darker at the rim
export function paintLight(target, projection, palette) {
  const radius = projection.scale(), [cx, cy] = projection.translate();
  target.beginPath();
  d3.geoPath(projection, target)(SPHERE);
  const light = target.createRadialGradient(cx - radius / 3, cy - radius / 3, 0, cx, cy, radius * 1.25);
  light.addColorStop(0, palette.light[0]);
  light.addColorStop(0.5, 'rgba(255, 255, 255, 0)');
  light.addColorStop(1, palette.light[1]);
  target.fillStyle = light;
  target.fill();
}

// Copies a picture the size of the screen's canvas onto it, pixel for pixel
export function blit(c, picture) {
  c.save();
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.drawImage(picture, 0, 0);
  c.restore();
}

// Pictures of what the globe draws under and over its geography, by name: each the size of
// the screen's canvas (screen), painted again when its key (what it shows) changes. Returns
// picture(name, key, c, w, h, paint), which draws the picture onto c.
export function pictureCache(screen) {
  const pictures = {};
  return function picture(name, key, c, w, h, paint) {
    let kept = pictures[name];
    if (!kept || kept.key !== key) {
      const copy = kept ? kept.canvas : document.createElement('canvas');
      copy.width = screen.width;
      copy.height = screen.height;
      const target = copy.getContext('2d', { willReadFrequently: true });
      target.setTransform(screen.width / w, 0, 0, screen.height / h, 0, 0);
      paint(target);
      kept = pictures[name] = { key, canvas: copy };
    }
    blit(c, kept.canvas);
  };
}
