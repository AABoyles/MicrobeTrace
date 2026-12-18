// @ts-check
// The map's shading (a choropleth) worked out from counts (#667, moved out of
// components/geo_map.js): each region's count, population and value, the range the legend
// shows, and its title and note. It reads no page and no d3, so it runs in Node
// (test/unit/geo-map-shading.test.mjs); the view counts the nodes in each region and draws.
import * as intl from '../../src/format.js';
import { SHADE_FIELDS, MEASURED_BY_POPULATION, MIN_POPULATION, ratePer100k } from '../../src/geo.js';

/**
 * The shaded regions of a kind (countries, states, ...): each region of its data (GeoJSON) with
 * its count of visible nodes (counts, by feature), and the legend's title and range.
 * @param {string} kind
 * @param {{ features: any[] }} data
 * @param {Map<any, number>} counts
 * @param {{ measure: string, name: string | null, titleize: (s: string) => string }} options
 *   measure is the map-shade-measure setting; name the field the nodes are placed by
 */
export function shadeRegions(kind, data, counts, { measure, name, titleize }) {
  // Per 100,000 people only where regions have populations (#525)
  const perPerson = measure === 'per100k' && MEASURED_BY_POPULATION.includes(kind);
  const list = data.features.map(feature => {
    const count = counts.get(feature) || 0, population = feature.properties.population;
    return { feature, count, population: typeof population === 'number' ? population : null, year: feature.properties.populationYear || null,
      rate: ratePer100k(count, population), value: perPerson ? ratePer100k(count, population) : count };
  });
  const values = list.map(r => r.value).filter(v => v != null);
  return { kind, data, list, perPerson, min: values.length ? Math.min(...values) : 0, max: values.length ? Math.max(...values) : 0,
    title: !name ? 'Choose the ' + titleize(SHADE_FIELDS[kind]) + ' field (Data)' : perPerson ? 'Cases per 100,000 people' : 'Nodes by ' + titleize(name),
    note: perPerson ? `Each node counted as one case. Populations estimated about 2019 for countries and 2025 for US states; regions with no estimate or under ${intl.count(MIN_POPULATION)} people are not shaded.` : '' };
}

// A region's fill: its value's place in the range, on the ramp (color, from 0 to 1). Null where
// a region has no value to shade, so it gets no fill.
export const regionColor = (regions, color, value) => value == null ? null : regions.max > regions.min ? color((value - regions.min) / (regions.max - regions.min)) : color(0);

// What the note over the map says of the visible nodes it couldn't place, once a location field
// is chosen: a place the map doesn't know (or a ZIP code that lost its leading zero, #410) would
// otherwise leave a node off without a word. Empty when there's nothing to say.
export function unplacedMessage(chosen, missing, total) {
  const nodes = n => intl.count(n) + (n === 1 ? ' node' : ' nodes');
  return !chosen || missing === 0 ? '' : missing === total && total > 1 ? `None of the ${nodes(total)} could be placed on the map. Check the location fields under Data.` :
    `${intl.count(missing)} of ${nodes(total)} couldn't be placed on the map: their locations are missing or not ones the map knows.`;
}
