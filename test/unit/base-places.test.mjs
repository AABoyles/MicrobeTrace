// Unit tests for the map's base layer (#504): data/countries.json and data/states.json, remade
// from Natural Earth by `node scripts/build-geodata.js --base`, still place every node the files
// they replaced did. The lists below are the names (and USPS codes) those files had, so a saved
// session's countries and states are found, by MT.placeFinders (src/locations.js), as before.
// data/counties.csv and data/zipcodes.csv, made from the Census Bureau's gazetteer the same way,
// place nodes by county and ZIP code, and by the codes and names of counties since renamed.
// Run with: npm test
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import { geoArea } from 'd3-geo';
import { createMT } from '../../src/common.js';

const stub = () => new Proxy(function () {}, {
  get: (t, k) => k === Symbol.toPrimitive ? () => '' : stub(),
  apply: () => stub(),
  construct: () => stub()
});
globalThis.document = stub();

const read = file => JSON.parse(fs.readFileSync(new URL('../../data/' + file, import.meta.url), 'utf8'));
const countries = read('countries.json'), states = read('states.json');
// (As MT.getMapData gives a CSV file: an object of strings per row. No cell here is quoted.)
const readCSV = file => {
  const [header, ...lines] = fs.readFileSync(new URL('../../data/' + file, import.meta.url), 'utf8').trim().split('\n');
  const names = header.split(',');
  return lines.map(line => Object.fromEntries(line.split(',').map((v, i) => [names[i], v])));
};
const counties = readCSV('counties.csv'), zipcodes = readCSV('zipcodes.csv');

function makeMT() {
  const MT = createMT({ temp: null, session: null });
  MT.getMapData = file => Promise.resolve({ 'countries.json': countries, 'states.json': states, 'counties.csv': counties, 'zipcodes.csv': zipcodes }[file]);
  return MT;
}
const fields = names => kind => names[kind] || null;

// (Puerto Rico had no USPS code before; it has PR now)
const OLD_STATES = [
  ['Alabama', 'AL'], ['Alaska', 'AK'], ['Arizona', 'AZ'], ['Arkansas', 'AR'], ['California', 'CA'],
  ['Colorado', 'CO'], ['Connecticut', 'CT'], ['Delaware', 'DE'], ['District of Columbia', 'DC'],
  ['Florida', 'FL'], ['Georgia', 'GA'], ['Hawaii', 'HI'], ['Idaho', 'ID'], ['Illinois', 'IL'], ['Indiana', 'IN'],
  ['Iowa', 'IA'], ['Kansas', 'KS'], ['Kentucky', 'KY'], ['Louisiana', 'LA'], ['Maine', 'ME'], ['Maryland', 'MD'],
  ['Massachusetts', 'MA'], ['Michigan', 'MI'], ['Minnesota', 'MN'], ['Mississippi', 'MS'], ['Missouri', 'MO'],
  ['Montana', 'MT'], ['Nebraska', 'NE'], ['Nevada', 'NV'], ['New Hampshire', 'NH'], ['New Jersey', 'NJ'],
  ['New Mexico', 'NM'], ['New York', 'NY'], ['North Carolina', 'NC'], ['North Dakota', 'ND'], ['Ohio', 'OH'],
  ['Oklahoma', 'OK'], ['Oregon', 'OR'], ['Pennsylvania', 'PA'], ['Puerto Rico', null], ['Rhode Island', 'RI'],
  ['South Carolina', 'SC'], ['South Dakota', 'SD'], ['Tennessee', 'TN'], ['Texas', 'TX'], ['Utah', 'UT'],
  ['Vermont', 'VT'], ['Virginia', 'VA'], ['Washington', 'WA'], ['West Virginia', 'WV'], ['Wisconsin', 'WI'],
  ['Wyoming', 'WY']
];
const OLD_COUNTRIES = [
  'Afghanistan', 'Albania', 'Algeria', 'Angola', 'Antarctica', 'Argentina', 'Armenia', 'Australia',
  'Austria', 'Azerbaijan', 'Bangladesh', 'Belarus', 'Belgium', 'Belize', 'Benin', 'Bermuda', 'Bhutan',
  'Bolivia', 'Bosnia and Herzegovina', 'Botswana', 'Brazil', 'Brunei', 'Bulgaria', 'Burkina Faso', 'Burundi',
  'Cambodia', 'Cameroon', 'Canada', 'Central African Republic', 'Chad', 'Chile', 'China', 'Colombia',
  'Costa Rica', 'Croatia', 'Cuba', 'Cyprus', 'Czech Republic', 'Democratic Republic of the Congo', 'Denmark',
  'Djibouti', 'Dominican Republic', 'East Timor', 'Ecuador', 'Egypt', 'El Salvador', 'Equatorial Guinea',
  'Eritrea', 'Estonia', 'Ethiopia', 'Falkland Islands', 'Fiji', 'Finland', 'France', 'French Guiana',
  'French Southern and Antarctic Lands', 'Gabon', 'Gambia', 'Georgia', 'Germany', 'Ghana', 'Greece',
  'Greenland', 'Guatemala', 'Guinea', 'Guinea Bissau', 'Guyana', 'Haiti', 'Honduras', 'Hungary', 'Iceland',
  'India', 'Indonesia', 'Iran', 'Iraq', 'Ireland', 'Israel', 'Italy', 'Ivory Coast', 'Jamaica', 'Japan',
  'Jordan', 'Kazakhstan', 'Kenya', 'Kosovo', 'Kuwait', 'Kyrgyzstan', 'Laos', 'Latvia', 'Lebanon', 'Lesotho',
  'Liberia', 'Libya', 'Lithuania', 'Luxembourg', 'Macedonia', 'Madagascar', 'Malawi', 'Malaysia', 'Mali',
  'Malta', 'Mauritania', 'Mexico', 'Moldova', 'Mongolia', 'Montenegro', 'Morocco', 'Mozambique', 'Myanmar',
  'Namibia', 'Nepal', 'Netherlands', 'New Caledonia', 'New Zealand', 'Nicaragua', 'Niger', 'Nigeria',
  'North Korea', 'Northern Cyprus', 'Norway', 'Oman', 'Pakistan', 'Panama', 'Papua New Guinea', 'Paraguay',
  'Peru', 'Philippines', 'Poland', 'Portugal', 'Puerto Rico', 'Qatar', 'Republic of Serbia',
  'Republic of the Congo', 'Romania', 'Russia', 'Rwanda', 'Saudi Arabia', 'Senegal', 'Sierra Leone',
  'Slovakia', 'Slovenia', 'Solomon Islands', 'Somalia', 'Somaliland', 'South Africa', 'South Korea',
  'South Sudan', 'Spain', 'Sri Lanka', 'Sudan', 'Suriname', 'Swaziland', 'Sweden', 'Switzerland', 'Syria',
  'Taiwan', 'Tajikistan', 'Thailand', 'The Bahamas', 'Togo', 'Trinidad and Tobago', 'Tunisia', 'Turkey',
  'Turkmenistan', 'Uganda', 'Ukraine', 'United Arab Emirates', 'United Kingdom',
  'United Republic of Tanzania', 'United States of America', 'Uruguay', 'Uzbekistan', 'Vanuatu', 'Venezuela',
  'Vietnam', 'West Bank', 'Western Sahara', 'Yemen', 'Zambia', 'Zimbabwe'
];

test('every state the old states.json had is found by its name and its USPS code (#504)', async () => {
  const find = await makeMT().placeFinders(fields({ state: 'state' }));
  assert.strictEqual(OLD_STATES.length, 52);
  for (const [name, usps] of OLD_STATES) {
    const byName = find.state({ state: name });
    assert.ok(byName, name);
    assert.strictEqual(byName.properties.name, name);
    if (usps) assert.strictEqual(find.state({ state: usps }), byName, usps);
    // (in any case, as before)
    assert.strictEqual(find.state({ state: name.toLowerCase() }), byName);
    assert.strictEqual(find.state({ state: name.toUpperCase() }), byName);
    assert.ok(isFinite(byName.properties._lat) && isFinite(byName.properties._lon), name);
  }
  assert.strictEqual(find.state({ state: 'PR' }).properties.name, 'Puerto Rico');
  assert.strictEqual(states.features.length, 52, 'no duplicate or extra states');
});

test('every country the old countries.json had is found by its old name (#504)', async () => {
  const find = await makeMT().placeFinders(fields({ country: 'country' }));
  assert.strictEqual(OLD_COUNTRIES.length, 180);
  for (const name of OLD_COUNTRIES) {
    const place = find.country({ country: name });
    assert.ok(place, name);
    assert.ok(isFinite(place.properties._lat) && isFinite(place.properties._lon), name);
  }
  // Renamed by Natural Earth, still found by the old name
  assert.strictEqual(find.country({ country: 'Swaziland' }).properties.name, 'eSwatini');
  assert.strictEqual(find.country({ country: 'Macedonia' }).properties.name, 'North Macedonia');
  // Split from France, as the map always had it
  assert.strictEqual(find.country({ country: 'French Guiana' }).properties.name, 'French Guiana');
  assert.notStrictEqual(find.country({ country: 'French Guiana' }), find.country({ country: 'France' }));
  // And by ISO code
  assert.strictEqual(find.country({ country: 'FRA' }).properties.name, 'France');
  assert.strictEqual(find.country({ country: 'USA' }).properties.name, 'United States of America');
});

test('the base outlines are wound as d3 fills them, so none covers the world (#504)', () => {
  // The outer ring of each polygon runs clockwise (longitude across, latitude up)
  const area = ring => ring.reduce((sum, p, i) => { const q = ring[(i + 1) % ring.length]; return sum + (q[0] - p[0]) * (q[1] + p[1]); }, 0);
  for (const f of [...countries.features, ...states.features]) {
    const polygons = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    assert.ok(polygons.length, f.properties.name);
    for (const polygon of polygons) assert.ok(area(polygon[0]) > 0, f.properties.name + ' is wound clockwise');
    assert.ok(geoArea(f) < 2 * Math.PI, f.properties.name + ' covers less than half the sphere');
  }
});

test('counties are found by FIPS code, by name in their state, and by the code or name they had before a rename', async () => {
  const find = await makeMT().placeFinders(fields({ county: 'county', state: 'state' }));
  const county = (value, state) => { const c = find.county({ county: value, state }); return c && c.fips; };
  const at = value => { const c = find.county({ county: value }); return c && [c._lat, c._lon].join(); };
  assert.strictEqual(county('01001'), '01001');
  assert.strictEqual(county(1001), '01001', 'a code that lost its leading zero (#410)');
  assert.strictEqual(county('Autauga County', 'AL'), '01001');
  assert.strictEqual(county('autauga', 'Alabama'), '01001');
  // Missing from the file before
  assert.strictEqual(county('24510'), '24510');
  assert.strictEqual(county('Fairfax County', 'VA'), '51059');
  // Renamed: the old code and name are where the county is
  assert.strictEqual(at('46113'), at('46102'));
  assert.strictEqual(county('Shannon', 'SD'), '46113');
  assert.strictEqual(at('02270'), at('02158'));
  assert.strictEqual(county('Wade Hampton', 'AK'), '02270');
  // Connecticut's counties are planning regions now, and Valdez-Cordova is two census areas
  assert.strictEqual(county('09003'), undefined);
  assert.strictEqual(county('09110'), '09110');
  assert.strictEqual(county('02261'), undefined);
});

test('the counties are every state\'s, DC\'s and Puerto Rico\'s, each once, at a point', () => {
  const fips = counties.map(c => c.fips);
  assert.strictEqual(new Set(fips).size, fips.length);
  assert.ok(fips.every(code => /^\d{5}$/.test(code)));
  const usps = new Set(states.features.map(f => f.properties.usps));
  assert.deepStrictEqual(new Set(counties.map(c => c.state)), usps);
  assert.ok(counties.length > 3200);
  for (const c of counties) assert.ok(isFinite(Number(c._lat)) && isFinite(Number(c._lon)) && c.name, c.fips);
});

test('ZIP codes are found, with their leading zeros or without, and PO-box-only codes are not', async () => {
  const find = await makeMT().placeFinders(fields({ zipcode: 'zip' }));
  const cambridge = find.zipcode({ zip: '02139' });
  assert.ok(cambridge);
  assert.ok(Math.abs(Number(cambridge._lat) - 42.36) < 0.05 && Math.abs(Number(cambridge._lon) + 71.10) < 0.05);
  assert.strictEqual(find.zipcode({ zip: 2139 }), cambridge);
  assert.strictEqual(find.zipcode({ zip: '02139-4307' }), cambridge);
  // Holtsville, NY's IRS code has no ZIP Code Tabulation Area
  assert.strictEqual(find.zipcode({ zip: '00501' }), undefined);
  assert.ok(zipcodes.length > 33000);
});

test('every US state has a Census population, and the countries have Natural Earth\'s (#525)', () => {
  states.features.forEach(f => {
    assert.ok(Number.isInteger(f.properties.population) && f.properties.population > 100000, f.properties.name);
    assert.strictEqual(f.properties.populationYear, 2025);
  });
  const state = n => states.features.find(f => f.properties.name === n).properties.population;
  assert.ok(state('California') > 38e6 && state('California') < 41e6);
  assert.ok(state('Wyoming') < 700000);
  assert.ok(state('Puerto Rico') > 3e6 && state('District of Columbia') > 600000);
  const country = n => countries.features.find(f => f.properties.name === n).properties;
  assert.ok(country('United States of America').population > 300e6);
  assert.ok(country('Monaco').population < 100000);
  assert.ok(country('India').population > 1.3e9);
  // Unknown stays null (French Guiana is split from France with no figure of its own), never a made-up number
  assert.strictEqual(country('French Guiana').population, null);
  assert.strictEqual(country('French Guiana').populationYear, null);
  countries.features.forEach(f => {
    const { population, populationYear } = f.properties;
    assert.ok(population === null || (Number.isFinite(population) && population > 0), f.properties.name);
    assert.ok(population === null ? populationYear === null : populationYear >= 2010 && populationYear <= 2025, f.properties.name);
  });
  assert.ok(countries.features.filter(f => f.properties.population).length > 235);
});
