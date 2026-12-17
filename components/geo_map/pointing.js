// @ts-check
// What the map's pointer is over, apart from the view's own state (#614, moved out of
// components/geo_map.js): the distance from a point to a link, whether a place is in a region's
// bounding box, and a region's tooltip. The code is as it was; `regions` (the view's shading) is
// now an argument of regionTip.
import * as intl from '../../src/format.js';
import { html } from '../../src/trusted.js';

// From point p to the segment from a to b
export function distance([px, py], [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay, length = dx * dx + dy * dy;
  const t = length ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length)) : 0;
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}
// Whether a place is in a region's bounding box (worked out once), to check
// only the regions it might be in
const bounds = new WeakMap();
export function inBounds(feature, [lon, lat]) {
  if (!bounds.has(feature)) bounds.set(feature, d3.geoBounds(feature));
  const [[x0, y0], [x1, y1]] = bounds.get(feature);
  return lat >= y0 && lat <= y1 && (x0 <= x1 ? lon >= x0 && lon <= x1 : lon >= x0 || lon <= x1);
}

// A region's name and count; in the per-person measure also its population and rate (#525)
export function regionTip(regions, { feature, count, population, year, rate }) {
  const name = feature.properties.name;
  if (!regions.perPerson) return html`<b>${name}</b>&nbsp;${intl.count(count)}`;
  const people = population == null ? 'population unknown' : `population ${intl.count(population)}${year ? ' (about ' + year + ')' : ''}`;
  const text = rate == null ? `${intl.count(count)} nodes, ${people}, no rate shown` : `${intl.count(count)} nodes, ${people}, ${intl.number(rate, { maximumFractionDigits: 1 })} per 100,000`;
  return html`<b>${name}</b>&nbsp;${text}`;
}
