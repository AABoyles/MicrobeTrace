// @ts-check
// The map's colors, one set for each interface theme (#558). In the dark theme the map is drawn
// dark too (land, sea, outlines, names and their halos, the globe's light), so it doesn't glare
// beside the rest of the page; it follows the theme as it changes (see paletteNow). Space behind
// the globe is black in both (#507). Each name says what it colors:
//   space, ocean, land, urban: fills; border, outline, river, road, rail, graticule: lines;
//   city: cities' dots and names; spotHalo, labelHalo: the light (or dark) edge round a symbol or
//   a name that keeps it readable over lines; labels: the countries', states' and seas' names;
//   airport, port: those symbols and names; casing: under the globe's links, so they stand out
//   from the sea; light: the globe's highlight and rim; panel: the exported legend's card and ink.

/** @typedef {{ name: string, space: string, ocean: string, land: string, urban: string, border: string, outline: string, river: string, road: string, rail: string, graticule: string, city: string, spotHalo: string, labelHalo: string, labels: Record<string, { color: string, halo: string }>, airport: string, port: string, casing: string, light: [string, string], panel: { fill: string, ink: string } }} Palette */

/** @type {Palette} */
export const LIGHT = {
  name: 'light',
  space: '#000000',
  ocean: '#c6d7e1', land: '#f4f2ec', urban: '#e6dccd',
  border: '#8f989e', outline: '#b3bbc1',
  river: '#7fa9c9', road: '#c79a6b', rail: '#8a8f94',
  graticule: 'rgba(60, 70, 80, 0.35)',
  city: '#3d4449',
  spotHalo: 'rgba(255, 255, 255, 0.9)', labelHalo: 'rgba(255, 255, 255, 0.85)',
  labels: {
    countries: { color: '#3d4449', halo: 'rgba(255, 255, 255, 0.85)' },
    provinces: { color: '#5d666c', halo: 'rgba(255, 255, 255, 0.85)' },
    seas: { color: '#3f6f8c', halo: 'rgba(198, 215, 225, 0.9)' }
  },
  airport: '#6a3d9a', port: '#1f5f8b',
  casing: 'rgba(0, 0, 0, 0.35)',
  light: ['rgba(255, 255, 255, 0.35)', 'rgba(0, 0, 0, 0.3)'],
  panel: { fill: 'rgba(255, 255, 255, 0.9)', ink: '#212529' }
};

// Dark land on a darker sea, as dark basemaps are drawn: the sea is the darkest thing on the
// map after space, so the land reads as land; the lines are lighter than both, and the names
// light on dark halos (each at least 4.5:1 against the land it's written on). The links' casing
// is light, so a dark link still shows on the dark sea.
/** @type {Palette} */
export const DARK = {
  name: 'dark',
  space: '#000000',
  ocean: '#14212d', land: '#2a2f35', urban: '#3a3732',
  border: '#7b868f', outline: '#535d66',
  river: '#3e6a8c', road: '#94714c', rail: '#6f767c',
  graticule: 'rgba(200, 215, 230, 0.18)',
  city: '#cfd6dc',
  spotHalo: 'rgba(20, 24, 28, 0.9)', labelHalo: 'rgba(20, 24, 28, 0.85)',
  labels: {
    countries: { color: '#dde3e8', halo: 'rgba(20, 24, 28, 0.85)' },
    provinces: { color: '#b3bcc4', halo: 'rgba(20, 24, 28, 0.85)' },
    seas: { color: '#8db4d2', halo: 'rgba(20, 33, 45, 0.9)' }
  },
  airport: '#c7a8f5', port: '#7ec3ee',
  casing: 'rgba(255, 255, 255, 0.3)',
  light: ['rgba(255, 255, 255, 0.12)', 'rgba(0, 0, 0, 0.45)'],
  panel: { fill: 'rgba(33, 37, 41, 0.92)', ink: '#dee2e6' }
};

// The palette for the theme the page shows now (src/theme.js sets it on the root element)
/** @returns {Palette} */
export const paletteNow = () => document.documentElement.getAttribute('data-bs-theme') === 'dark' ? DARK : LIGHT;

// Calls fn when the theme changes; returns a function that stops listening
/** @param {() => void} fn */
export function onThemeChange(fn) {
  const observer = new MutationObserver(fn);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-bs-theme'] });
  return () => observer.disconnect();
}
