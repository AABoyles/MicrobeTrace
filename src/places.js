// @ts-check
// Finding the places nodes name (#520, #521, #522): cities by name, postcodes in their country, and
// districts outside the US. MT.placeFinders (src/locations.js) imports this module only when a map
// or report needs one of them, so the page's first download doesn't carry it (#356). The values
// matched are loaded data, so hostile: they are only ever compared, never run or shown as markup.
import { plainDistrict } from './geo.js';
import { readManifest } from './geodata.js';

// A name as places are matched by it: no accents, case, spaces or punctuation (#520)
const plainPlace = name => String(name == null ? '' : name).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

// The city a node names (#520), a row of cities.csv, or undefined. Its name may carry what it is
// in after commas ("Springfield, IL", "Paris, France"), and the node's state and country fields
// narrow it too: each must be the city's country (by any name countries.json knows, or its code),
// its state or province (by name, or its code where that is letters: IL), or the city is not the
// one meant. A place none of the cities is in (a code the files don't have, a typo) narrows nothing. Of the cities left, one going by that name comes before one that only has it among
// its other names, and then the largest wins: Paris alone is the one in France.
export function cityFinder(cities, countries, field) {
  const byName = new Map();
  const add = (name, row, rank) => {
    const key = plainPlace(name);
    if (!key) return;
    if (!byName.has(key)) byName.set(key, []);
    byName.get(key).push([row, rank]);
  };
  cities.forEach(row => {
    add(row.name, row, 0);
    if (typeof row.names === 'string' && row.names) row.names.split('|').forEach(name => add(name, row, 1));
  });
  // A country's every name, and its code, to its id
  const countryIds = new Map();
  if (countries) countries.features.forEach(f => [f.id, f.properties.name, ...(Array.isArray(f.properties.aliases) ? f.properties.aliases : [])]
    .forEach(name => { const key = plainPlace(name); if (key && !countryIds.has(key)) countryIds.set(key, f.id); }));
  const states = new Set(cities.flatMap(row => [plainPlace(row.state), plainPlace(row.code)]));
  const isIn = (row, place) => {
    const key = plainPlace(place);
    if (!key || (!countryIds.has(key) && !states.has(key))) return true;
    return countryIds.get(key) === row.country || plainPlace(row.state) === key || plainPlace(row.code) === key;
  };
  return d => {
    const value = d[field('city')];
    if (value == null || value === '' || typeof value === 'object') return;
    const [name, ...within] = String(value).split(',');
    const also = ['state', 'country'].map(kind => field(kind) && d[field(kind)]).filter(v => v != null && typeof v !== 'object');
    const matches = (byName.get(plainPlace(name)) || []).filter(([row]) => [...within, ...also].every(place => isIn(row, place)));
    let best;
    for (const match of matches) {
      if (!best || match[1] < best[1] || (match[1] === best[1] && Number(match[0].population) > Number(best[0].population))) best = match;
    }
    return best && best[0];
  };
}

// The postcodes of a country (#521), by its id in countries.json: rows of { postcode, _lat, _lon }
// (or, for the US, its ZIP codes as rows of zipcodes.csv), or null if the map has none for it.
// They come with the detailed geodata (geodata/VERSION/postcodes/ID.csv, listed by its manifest),
// so where that isn't installed there are none outside the US. Each file is fetched once.
export function postcodeLoader(MT) {
  const postcodeRequests = new Map();
  let geodataManifest = null;
  return (/** @type {string} */ id) => {
  if (id === 'USA') return MT.getMapData('zipcodes.csv').then(rows => rows.map(r => ({ postcode: r.zipcode, _lat: r._lat, _lon: r._lon })));
  if (!postcodeRequests.has(id)) {
    if (!geodataManifest) geodataManifest = fetch('geodata/manifest.json').then(r => r.ok ? r.json() : null).then(json => json && readManifest(json)).catch(() => null);
    postcodeRequests.set(id, geodataManifest.then(manifest => {
      if (!manifest || !manifest.version || !manifest.postcodes.includes(id)) return null;
      return fetch('geodata/' + manifest.version + '/postcodes/' + id + '.csv')
        .then(r => r.ok ? r.text() : null)
        .then(text => text && Papa.parse(text, { header: true, skipEmptyLines: true }).data);
    }).catch(() => null));
  }
  return postcodeRequests.get(id);
  };
}

// A postcode as the files hold it: capitals, without spaces or hyphens, and without the CEDEX
// that marks a French code for one large recipient (as scripts/build-geodata.js makes them)
const plainPostcode = value => String(value).toUpperCase().replace(/\s*CEDEX.*$/, '').replace(/[\s-]/g, '');

// Where a country's files hold only part of each code, the part (#521): GeoNames has the UK's
// outward codes (SW1A of SW1A 1AA), Canada's forward sortation areas (K1A of K1A 0B1), the
// Netherlands' four digits, Ireland's Eircode routing keys and Malta's locality letters, and
// Argentina's four digits of a CPA (C1425ABC). Brazil, Chile and China have their major codes
// only, so a code is found at the nearest one that ends in zeros (01310-100 at 01310-000, or
// 01300-000).
const outward = (/** @type {string} */ code) => code.length >= 5 ? [code.slice(0, -3)] : [];
/** @type {Record<string, (code: string) => string[]>} */
const POSTCODE_PARTS = {
  GBR: outward, GGY: outward, JEY: outward, IMN: outward,
  CAN: code => [code.slice(0, 3)], IRL: code => [code.slice(0, 3)], MLT: code => [code.replace(/\d.*$/, '')],
  NLD: code => [code.slice(0, 4)],
  ARG: code => { const m = /^[A-Z]?(\d{4})/.exec(code); return m ? [m[1]] : []; },
  BRA: zeroed, CHL: zeroed, CHN: zeroed
};
function zeroed(/** @type {string} */ code) {
  if (!/^\d+$/.test(code)) return [];
  const out = [];
  for (let k = 1; k < code.length; k++) out.push(code.slice(0, code.length - k) + '0'.repeat(k));
  return out;
}
// A country's postcodes by code, and the length all of them share if they are digits of one
// length (to give back the leading zeros a spreadsheet's number cell took, as for ZIP codes, #410)
function postcodeIndex(id, rows) {
  const index = new Map(), lengths = new Set();
  let digits = true;
  rows.forEach(row => {
    if (!row || typeof row.postcode !== 'string' || !row.postcode) return;
    const code = plainPostcode(row.postcode);
    index.set(code, row);
    lengths.add(code.length);
    if (!/^\d+$/.test(code)) digits = false;
  });
  return { codes: index, digits: digits && lengths.size === 1 ? [...lengths][0] : 0 };
}
function findPostcode(id, { codes, digits }, value) {
  if (value == null || value === '' || typeof value === 'object') return;
  let code = plainPostcode(typeof value === 'number' ? Math.round(value) : value);
  if (!code) return;
  if (digits && /^\d+$/.test(code) && code.length < digits) code = code.padStart(digits, '0');
  if (codes.has(code)) return codes.get(code);
  const parts = Object.hasOwn(POSTCODE_PARTS, id) ? POSTCODE_PARTS[id](code) : [];
  for (const part of parts) if (part && codes.has(part)) return codes.get(part);
}

// The district a node names (#522), a row of data/districts/ID.csv, in the node's country (by its
// id in countries.json), or undefined. A district is found by its name, as plainDistrict makes it
// ("Nairobi County" and "Nairobi" alike), or its geoBoundaries id; the node's state field narrows
// it to the state or province it names, unless that names none of the country's (a code the
// files don't have, a typo). Where that leaves two, the one named just as the node has it wins,
// then the one whose name is the bare name ("Kota Bogor" is the city, "Bogor" or "Kabupaten
// Bogor" the regency). Names repeat within a country, so a name that still fits two districts
// finds neither, rather than the wrong one. Only the files of the countries the nodes
// are in are loaded, and only those data/districts.json lists.
export async function districtFinder(MT, list, country, field, nodes) {
  const listed = list && typeof list.countries === 'object' && list.countries ? list.countries : {};
  const ids = new Set();
  nodes.forEach(d => { const c = country(d); if (c && typeof c.id === 'string' && /^[A-Z]{3}$/.test(c.id) && Object.hasOwn(listed, c.id)) ids.add(c.id); });
  /** @type {Map<string, { byKey: Map<string, any[]>, states: Set<string> }>} */
  const byCountry = new Map();
  await Promise.all([...ids].map(id => MT.getMapData('districts/' + id + '.csv').then(rows => {
    const byKey = new Map(), states = new Set();
    const add = (key, row) => { if (!key) return; if (!byKey.has(key)) byKey.set(key, []); byKey.get(key).push(row); };
    (Array.isArray(rows) ? rows : []).forEach(row => {
      if (!row || typeof row.name !== 'string' || !row.name) return;
      add(plainDistrict(row.name), row);
      if (typeof row.id === 'string' && row.id) add('#' + row.id.toUpperCase(), row);
      states.add(plainPlace(row.admin1));
      states.add(plainPlace(row.admin1code));
    });
    states.delete('');
    byCountry.set(id, { byKey, states });
  }, () => null)));
  return d => {
    const value = d[field('district')], c = country(d), found = c && byCountry.get(c.id);
    if (!found || value == null || value === '' || typeof value === 'object') return;
    const text = String(value).trim();
    let rows = found.byKey.get(plainDistrict(text)) || found.byKey.get('#' + text.toUpperCase()) || [];
    const state = field('state') && d[field('state')], key = state != null && typeof state !== 'object' ? plainPlace(state) : '';
    if (key && found.states.has(key)) rows = rows.filter(row => plainPlace(row.admin1) === key || plainPlace(row.admin1code) === key);
    for (const name of [plainPlace(text), plainDistrict(text)]) {
      if (rows.length < 2) break;
      const named = rows.filter(row => plainPlace(row.name) === name);
      if (named.length) rows = named;
    }
    return rows.length === 1 ? rows[0] : undefined;
  };
}

// Finds a node's postcode among those of its country (#521): loads the files of the countries the
// nodes are in, each once (MT.getPostcodes), and returns the finder
export async function postcodeFinder(MT, country, field, nodes) {
  const ids = new Set();
  nodes.forEach(d => { const c = country(d); if (c && typeof c.id === 'string') ids.add(c.id); });
  /** @type {Map<string, { codes: Map<string, any>, digits: number }>} */
  const byCountry = new Map();
  await Promise.all([...ids].map(id => MT.getPostcodes(id).then(rows => { if (rows) byCountry.set(id, postcodeIndex(id, rows)); })));
  return d => {
    const c = country(d), index = c && byCountry.get(c.id);
    return index ? findPostcode(c.id, index, d[field('postcode')]) : undefined;
  };
}
