// Unit tests for placing nodes by city name (#520), against the real data/cities.csv: MT.placeFinders'
// find.city (src/locations.js) takes a name with ", qualifier" parts and the node's state and country
// fields, and tells cities of one name apart; MT.locateNodes puts a node at its city; and
// MT.detectLocationFields finds City and Town columns. Run with: npm test
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import Papa from 'papaparse';
import { createMT } from '../../src/common.js';

const stub = () => new Proxy(function () {}, {
  get: (t, k) => k === Symbol.toPrimitive ? () => '' : stub(),
  apply: () => stub(),
  construct: () => stub()
});
globalThis.document = stub();

const text = file => fs.readFileSync(new URL('../../data/' + file, import.meta.url), 'utf8');
const FILES = {
  'countries.json': JSON.parse(text('countries.json')),
  'states.json': JSON.parse(text('states.json')),
  // (as the app reads them)
  'cities.csv': Papa.parse(text('cities.csv'), { header: true, skipEmptyLines: true }).data,
  'counties.csv': Papa.parse(text('counties.csv'), { header: true, skipEmptyLines: true }).data,
  'zipcodes.csv': Papa.parse(text('zipcodes.csv'), { header: true, skipEmptyLines: true }).data
};

function makeMT() {
  const MT = createMT({ temp: null, session: null });
  MT.getMapData = file => Promise.resolve(FILES[file]);
  return MT;
}
const fields = names => kind => names[kind] || null;
const finder = async (names = {}) => (await makeMT().placeFinders(fields({ city: 'city', ...names }))).city;

test('a name alone finds the largest city of that name (#520)', async () => {
  const find = await finder();
  const springfield = find({ city: 'Springfield' });
  assert.strictEqual(springfield.state, 'Missouri');
  assert.strictEqual(springfield.country, 'USA');
});

test('a qualifier after a comma, or a state field, picks the city in it (#520)', async () => {
  const find = await finder({ state: 'state' });
  assert.strictEqual(find({ city: 'Springfield, IL' }).state, 'Illinois');
  assert.strictEqual(find({ city: 'Springfield, Illinois' }).state, 'Illinois');
  assert.strictEqual(find({ city: 'Springfield', state: 'Massachusetts' }).state, 'Massachusetts');
  assert.strictEqual(find({ city: 'Springfield', state: 'MA' }).code, 'MA');
  assert.strictEqual(find({ city: 'Springfield', state: 'ma' }).code, 'MA');
});

test('a country field or qualifier tells cities of one name apart (#520)', async () => {
  const find = await finder({ country: 'country' });
  assert.strictEqual(find({ city: 'Paris' }).country, 'FRA');
  const texas = find({ city: 'Paris', country: 'United States' });
  assert.strictEqual(texas.country, 'USA');
  assert.strictEqual(texas.state, 'Texas');
  assert.strictEqual(find({ city: 'Paris, USA' }).state, 'Texas');
  assert.strictEqual(find({ city: 'Paris, France' }).country, 'FRA');
});

test('other names, accents and case find the city (#520)', async () => {
  const find = await finder();
  assert.strictEqual(find({ city: 'Bombay' }).name, 'Mumbai');
  assert.strictEqual(find({ city: 'Londres' }).name, 'London');
  assert.strictEqual(find({ city: 'sao paulo' }).name, 'São Paulo');
  assert.strictEqual(find({ city: 'MÜNCHEN' }).country, 'DEU');
  assert.strictEqual(find({ city: '  new york ' }).country, 'USA');
});

test('a qualifier that names no known place narrows nothing, and an unknown city is not found (#520)', async () => {
  const find = await finder({ country: 'country' });
  const kampala = find({ city: 'Kampala' });
  assert.ok(kampala);
  assert.strictEqual(find({ city: 'Kampala', country: 'UG' }), kampala);
  assert.strictEqual(find({ city: 'Kampala, nowhere' }), kampala);
  assert.strictEqual(find({ city: 'Xyzzyville' }), undefined);
  assert.strictEqual(find({ city: '' }), undefined);
  assert.strictEqual(find({}), undefined);
});

test('hostile values do not throw (#520)', async () => {
  const find = await finder({ state: 'state', country: 'country' });
  for (const value of [{}, [], { toString: () => { throw new Error('no'); } }, 42, NaN, true, '__proto__', 'constructor', 'toString', '<img src=x>', ',,,', '\u0000']) {
    for (const extra of [undefined, value]) {
      const row = find({ city: value, state: extra, country: extra });
      assert.ok(row === undefined || typeof row.name === 'string', String(typeof value));
    }
  }
  assert.strictEqual(find({ city: '__proto__' }), undefined);
  assert.strictEqual(find({ city: 'constructor' }), undefined);
});

test('locateNodes puts a node with a county and a city at the city, and a ZIP code beats the city (#520)', async () => {
  const MT = makeMT();
  const names = { county: 'county', state: 'state', city: 'city', zipcode: 'zip' };
  const county = FILES['counties.csv'].find(c => c.state === 'MO' && /Greene/.test(c.name));
  assert.ok(county);
  const city = FILES['cities.csv'].find(c => c.name === 'Springfield' && c.code === 'MO');
  const nodes = [
    { _id: 'a', county: county.fips, state: 'MO', city: 'Springfield' },
    { _id: 'b', county: county.fips, state: 'MO' },
    { _id: 'c', state: 'MO', city: 'Springfield', zip: '02139' }
  ];
  const positions = await MT.locateNodes(nodes, fields(names));
  assert.deepStrictEqual(positions.get('a'), [parseFloat(city._lat), parseFloat(city._lon)]);
  assert.deepStrictEqual(positions.get('b'), [parseFloat(county._lat), parseFloat(county._lon)]);
  const zip = FILES['zipcodes.csv'].find(z => z.zipcode === '02139');
  assert.deepStrictEqual(positions.get('c'), [parseFloat(zip._lat), parseFloat(zip._lon)]);
});

test('detectLocationFields finds City and Town columns (#520)', () => {
  const MT = makeMT();
  const nodes = [{ City: 'Boston', Other: 'x' }, { City: 'Paris', Other: 'y' }];
  assert.strictEqual(MT.detectLocationFields(['City', 'Other'], nodes).city, 'City');
  assert.strictEqual(MT.detectLocationFields(['Town'], nodes.map(d => ({ Town: d.City }))).city, 'Town');
});
