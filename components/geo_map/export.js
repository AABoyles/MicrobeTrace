// @ts-check
// The map's exports (#614, moved out of components/geo_map.js): the GeoJSON of the visible nodes,
// links and shaded regions, and an image of the map. The code is as it was; what it read from the
// view (the positions, the regions, the canvas and its size, the settings) is now given to it.
import { paintLegend } from './legend.js';
import { paletteNow } from './palette.js';

export function makeGeoJSON(MT, positions, lonLat, regions) {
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
export function image(MT, type, filename, { canvas, width, height, render, regions, settings }) {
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
  paintLegend(c, height, regions, settings, paletteNow());
  copy.toBlob(blob => MT.saveImage(blob, filename + '.' + type), 'image/' + type);
}
