// @ts-check
// The names and symbols the map view draws over the geography (#523, #524): cities, airports and
// ports, and the labels of countries, states and seas. Plain functions that draw into a canvas
// context; moved out of components/geo_map.js, which had grown too long (#614). The code is as it
// was, with what it read from the view (the labels' data, the projection's scale and the settings)
// given as arguments. Their colors come from the theme's palette (./palette.js, #558), given to
// each function as its last argument.
// Airports and ports (#524): a symbol each (a cross for an airport's runways, a square for a
// port), named where there is room, an airport by its IATA code
export const SPOTS = [
  { layer: 'airports', color: 'airport', shape: 'cross', label: (/** @type {any} */ p) => p.code || p.name },
  { layer: 'ports', color: 'port', shape: 'square', label: (/** @type {any} */ p) => p.name },
];
// The names written on the map (#523), from data/labels.json, by kind: the setting that shows
// them, and how they look (their colors by kind in the palette). Seas are in a lighter italic, so
// they don't read as places.
export const LABELS = [
  { kind: 'countries', setting: 'map-labels-countries-show', font: 'bold 12px sans-serif' },
  { kind: 'provinces', setting: 'map-labels-states-show', font: '10px sans-serif' },
  { kind: 'seas', setting: 'map-labels-seas-show', font: 'italic 11px sans-serif' },
];
// The cities of the detailed layers (#504) in view, greater first ({ city, p }: the feature and
// its point on screen). Natural Earth ranks them (rank: 0 for the greatest).
export function cityPoints(list, screenAt, w, h) {
  const cities = list.flatMap(tile => tile.features).sort((a, b) => a.properties.rank - b.properties.rank || b.properties.population - a.properties.population);
  const out = [];
  for (const city of cities) {
    const p = screenAt(city.geometry.coordinates);
    if (p && p[0] >= -50 && p[1] >= -20 && p[0] <= w + 50 && p[1] <= h + 20) out.push({ city, p });
  }
  return out;
}
export const overlapsAny = (box, taken) => taken.some(t => box[0] < t[2] && box[2] > t[0] && box[1] < t[3] && box[3] > t[1]);

// The names of the countries, states and provinces, and seas the settings show (#523), centred on
// their points, from the zoom Natural Earth says to show each up to the one it says to stop,
// countries first, then states, then seas, and within each the lower rank first; one that
// would overlap a name (or a city's dot) already placed is left out. `taken` gets the boxes of
// those drawn. Drawn as text on the canvas, never as markup. Returns the names drawn, by kind.
// `data` is the labels' file, `scale` the projection's, and `settings` the view's.
export function drawLabels(c, screenAt, w, h, taken, data, scale, settings, palette) {
  /** @type {Record<string, string[]>} */
  const drawn = {};
  if (!data) return drawn;
  // The web map zoom this is: a world 256 pixels wide at zoom 0
  const zoom = Math.log2(2 * Math.PI * scale / 256);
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
      c.strokeStyle = palette.labels[style.kind].halo;
      c.strokeText(name, p[0], p[1]);
      c.fillStyle = palette.labels[style.kind].color;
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
export function drawSpots(c, spots, labels, taken, palette) {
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
      c.strokeStyle = palette.spotHalo;
      c.lineWidth = 4;
      c.stroke();
      c.strokeStyle = palette[spec.color];
      c.lineWidth = 1.8;
      c.stroke();
      const name = String(spec.label(spot.properties) || '');
      if (!labels || !name) continue;
      const box = [p[0] + 5, p[1] - 6, p[0] + 7 + c.measureText(name).width, p[1] + 6];
      if (overlapsAny(box, taken)) continue;
      taken.push(box);
      counts.named++;
      c.strokeStyle = palette.labelHalo;
      c.lineWidth = 3;
      c.strokeText(name, p[0] + 6, p[1]);
      c.fillStyle = palette[spec.color];
      c.fillText(name, p[0] + 6, p[1]);
    }
  }
  c.restore();
  return out;
}

// Draws the cities (see cityPoints): a dot each, and (with labels) its name beside it where that
// overlaps no other name, nor a box in `taken`, which gets the names'. Names are drawn as text
// on the canvas, never as markup. Returns how many it named.
export function drawCities(c, cities, w, h, labels, taken, palette) {
  if (!cities.length) return 0;
  let named = 0;
  c.save();
  c.font = '11px sans-serif';
  c.textBaseline = 'middle';
  c.lineJoin = 'round';
  for (const { city, p } of cities) {
    c.beginPath();
    c.arc(p[0], p[1], 2.5, 0, 2 * Math.PI);
    c.fillStyle = palette.city;
    c.fill();
    const name = city.properties.name || '';
    if (!labels || !name) continue;
    const box = [p[0] + 5, p[1] - 7, p[0] + 7 + c.measureText(name).width, p[1] + 7];
    if (overlapsAny(box, taken)) continue;
    taken.push(box);
    named++;
    c.strokeStyle = palette.labelHalo;
    c.lineWidth = 3;
    c.strokeText(name, p[0] + 6, p[1]);
    c.fillText(name, p[0] + 6, p[1]);
  }
  c.restore();
  return named;
}
