// @ts-check
// The legend of the map's shading (#614, moved out of components/geo_map.js): the color ramp, and
// the legend drawn in the page and into an exported image. `regions` is the view's shading
// ({ title, note, min, max, perPerson }) and `settings` the view's own, as ctx gives it. The code
// is as it was.

import * as intl from '../../src/format.js';

export const ramp = settings => d3.scaleLinear().domain([0, 0.5, 1]).range(['low', 'medium', 'high'].map(level => settings.get('map-shade-color-' + level)));
const shown = (regions, v) => regions.perPerson ? intl.number(v, { maximumFractionDigits: 1 }) : String(v);

// The legend of the shading: what's counted over the color ramp, with the
// lowest and highest counts below it
export function showLegend(legend, regions, settings) {
  legend.hidden = !regions;
  if (!regions) return;
  const color = ramp(settings);
  legend.querySelector('.legend-title').textContent = regions.title;
  legend.querySelector('.legend-ramp').style.background = `linear-gradient(to right, ${[0, 0.5, 1].map(t => d3.rgb(color(t)).formatHex()).join(', ')})`;
  const [low, high] = legend.querySelectorAll('.legend-ends span');
  low.textContent = shown(regions, regions.min);
  high.textContent = shown(regions, regions.max);
  const note = legend.querySelector('.legend-note');
  note.textContent = regions.note;
  note.hidden = !regions.note;
}
// The legend, as drawn into an exported image, at the bottom left, in the card and ink of the
// theme's palette (#558), as the page shows it
export function paintLegend(c, h, regions, settings, palette) {
  if (!regions) return;
  const color = ramp(settings), x = 10, w = 200, top = h - 64;
  c.fillStyle = palette.panel.fill;
  c.fillRect(x, top, w + 16, 56);
  c.fillStyle = palette.panel.ink;
  c.font = 'bold 13px sans-serif';
  c.textAlign = 'left';
  c.fillText(regions.title, x + 8, top + 17);
  const gradient = c.createLinearGradient(x + 8, 0, x + 8 + w, 0);
  [0, 0.5, 1].forEach(t => gradient.addColorStop(t, d3.rgb(color(t)).formatHex()));
  c.fillStyle = gradient;
  c.fillRect(x + 8, top + 24, w, 12);
  c.fillStyle = palette.panel.ink;
  c.font = '12px sans-serif';
  c.fillText(shown(regions, regions.min), x + 8, top + 50);
  c.textAlign = 'right';
  c.fillText(shown(regions, regions.max), x + 8 + w, top + 50);
}
