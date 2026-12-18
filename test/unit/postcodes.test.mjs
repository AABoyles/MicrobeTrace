// Unit tests for placing nodes by postcode outside the US (#521): MT.getPostcodes and
// MT.placeFinders' find.postcode (src/locations.js) against handmade manifest and postcode files,
// the country-specific fallbacks for codes the files hold only part of, MT.locateNodes' choice of
// the most precise place, MT.detectLocationFields, and readManifest's list of postcodes
// (src/geodata.js). No network: fetch is a stub. Run with: npm test
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import Papa from 'papaparse';
import { createMT } from '../../src/common.js';
import { readManifest } from '../../src/geodata.js';

const stub = () => new Proxy(function () {}, {
  get: (t, k) => k === Symbol.toPrimitive ? () => '' : stub(),
  apply: () => stub(),
  construct: () => stub()
});
globalThis.document = stub();
globalThis.Papa = Papa;

const text = file => fs.readFileSync(new URL('../../data/' + file, import.meta.url), 'utf8');
const MAP_FILES = {
  'countries.json': JSON.parse(text('countries.json')),
  'zipcodes.csv': Papa.parse(text('zipcodes.csv'), { header: true, skipEmptyLines: true }).data,
  'cities.csv': Papa.parse(text('cities.csv'), { header: true, skipEmptyLines: true }).data
};

const CSV = {
  GBR: 'postcode,_lat,_lon\nB1,52.1,-1.1\nB11,52.2,-1.2\nSW1A,51.5,-0.1\nGY1,49.4,-2.5\n',
  CAN: 'postcode,_lat,_lon\nK1A,45.4,-75.7\n',
  NLD: 'postcode,_lat,_lon\n1011,52.37,4.9\n',
  DEU: 'postcode,_lat,_lon\n01067,51.05,13.7\n10115,52.5,13.4\n',
  BRA: 'postcode,_lat,_lon\n01310000,-23.56,-46.65\n01300000,-23.5,-46.6\n',
  ARG: 'postcode,_lat,_lon\n1425,-34.58,-58.42\n',
  IRL: 'postcode,_lat,_lon\nD02,53.34,-6.26\n',
  MLT: 'postcode,_lat,_lon\nVLT,35.9,14.5\n'
};
const MANIFEST = { format: 1, version: 'v1', source: 's', attribution: 'a', layers: {}, postcodes: ['GBR', 'CAN', 'NLD', 'DEU', 'BRA', 'ARG', 'IRL', 'MLT', 'FRA'] };

// A fetch that serves the manifest and the files, and counts what it was asked for
function fakeFetch(manifest = MANIFEST) {
  const calls = [];
  globalThis.fetch = async url => {
    calls.push(String(url));
    const m = /^geodata\/v1\/postcodes\/([A-Z]{3})\.csv$/.exec(url);
    if (url === 'geodata/manifest.json') return { ok: true, json: async () => manifest };
    if (m && CSV[m[1]]) return { ok: true, text: async () => CSV[m[1]] };
    return { ok: false };
  };
  return calls;
}

function makeMT() {
  const MT = createMT({ temp: null, session: null });
  MT.getMapData = file => Promise.resolve(MAP_FILES[file]);
  return MT;
}
const fields = names => kind => names[kind] || null;
const finder = async (nodes, names = {}) => (await makeMT().placeFinders(fields({ country: 'country', postcode: 'pc', ...names }), nodes)).postcode;
// Finds each of the postcodes (of the country) with one finder
async function lookup(country, ...codes) {
  const nodes = codes.map(pc => ({ country, pc }));
  const find = await finder(nodes);
  return nodes.map(find).map(row => row && row.postcode);
}

test('a UK code is found at its outward code, and "B1 1AA" is B1, not B11 (#521)', async () => {
  fakeFetch();
  assert.deepStrictEqual(await lookup('GBR', 'B1 1AA', 'b11aa', 'SW1A 1AA', 'SW1A', 'B1', 'B11 2XX'), ['B1', 'B1', 'SW1A', 'SW1A', 'B1', 'B11']);
  // No outward code to find, or a code too short to have a part to cut
  assert.deepStrictEqual(await lookup('GBR', 'ZZ9 9ZZ', 'Q'), [undefined, undefined]);
  // Crown dependencies too
  assert.deepStrictEqual(await lookup('GBR', 'GY1 1AA'), ['GY1']);
});

test('a Canadian code is found at its first three characters, and an Irish one too (#521)', async () => {
  fakeFetch();
  assert.deepStrictEqual(await lookup('CAN', 'K1A 0B1', 'k1a0b1', 'K1A', 'M5V 3L9'), ['K1A', 'K1A', 'K1A', undefined]);
  assert.deepStrictEqual(await lookup('IRL', 'D02 X285', 'D03 X285'), ['D02', undefined]);
});

test('a Dutch code is found at its four digits, and a Maltese one at its letters (#521)', async () => {
  fakeFetch();
  assert.deepStrictEqual(await lookup('NLD', '1011 AB', '1011AB', '1012 AB'), ['1011', '1011', undefined]);
  assert.deepStrictEqual(await lookup('MLT', 'VLT 1117', 'SLM 1117'), ['VLT', undefined]);
});

test('an Argentine CPA is found at its four digits (#521)', async () => {
  fakeFetch();
  assert.deepStrictEqual(await lookup('ARG', 'C1425ABC', '1425', 'C1426ABC', 'CABC'), ['1425', '1425', undefined, undefined]);
});

test('a Brazilian code is found at the nearest major code that ends in zeros, nearest first (#521)', async () => {
  fakeFetch();
  // 01310-100 has 01310-000 first, then 01300-000; 01320-000 and 01300-001 have only 01300-000
  assert.deepStrictEqual(await lookup('BRA', '01310-100', '01310000', '01320-000', '01300-001'), ['01310000', '01310000', '01300000', '01300000']);
  // Letters take no part, and nothing is near
  assert.deepStrictEqual(await lookup('BRA', '01A10-100', '99999-999'), [undefined, undefined]);
});

test('German codes get their leading zero back, and the fallbacks do not apply to them (#521)', async () => {
  fakeFetch();
  assert.deepStrictEqual(await lookup('DEU', 1067, '1067', '01067', '10115', 10115, '10116'), ['01067', '01067', '01067', '10115', '10115', undefined]);
});

test('a US ZIP code is found in zipcodes.csv, with or without its leading zero (#521)', async () => {
  const calls = fakeFetch();
  const nodes = [{ country: 'USA', pc: '02139' }, { country: 'United States', pc: 2139 }, { country: 'USA', pc: '2139' }, { country: 'USA', pc: '00000' }];
  const find = await finder(nodes);
  const found = nodes.map(find);
  assert.strictEqual(found[0].postcode, '02139');
  assert.ok(found[1] && found[1].postcode === '02139');
  assert.ok(found[2] && found[2].postcode === '02139');
  assert.strictEqual(found[3], undefined);
  assert.deepStrictEqual(calls, [], 'the US needs no fetch');
});

test('a node with no country, or a country with no file, has no place and fetches nothing for it (#521)', async () => {
  const calls = fakeFetch();
  const nodes = [{ pc: 'B1 1AA' }, { country: '', pc: 'B1 1AA' }, { country: 'Atlantis', pc: 'B1' }, { country: 'JPN', pc: '100-0001' }, { country: 'FRA', pc: '75001' }];
  const find = await finder(nodes);
  assert.deepStrictEqual(nodes.map(find), [undefined, undefined, undefined, undefined, undefined]);
  assert.ok(!calls.some(c => /JPN/.test(c)), 'JPN is not in the manifest, so its file is never fetched');
  // France is listed but the server has no file: that is no place, and no error
  assert.ok(calls.some(c => /FRA\.csv/.test(c)));
});

test('the manifest is fetched once and each country\'s file once, across nodes and locateNodes calls (#521)', async () => {
  const calls = fakeFetch();
  const MT = makeMT();
  const nodes = [
    { _id: 'a', country: 'GBR', pc: 'B1 1AA' }, { _id: 'b', country: 'GBR', pc: 'SW1A 1AA' },
    { _id: 'c', country: 'CAN', pc: 'K1A 0B1' }, { _id: 'd', country: 'GBR', pc: 'B11 1AA' }
  ];
  const field = fields({ country: 'country', postcode: 'pc' });
  const first = await MT.locateNodes(nodes, field);
  const second = await MT.locateNodes(nodes, field);
  assert.deepStrictEqual([...first], [...second]);
  assert.strictEqual(first.size, 4);
  assert.strictEqual(calls.filter(c => c === 'geodata/manifest.json').length, 1);
  assert.strictEqual(calls.filter(c => /GBR\.csv$/.test(c)).length, 1);
  assert.strictEqual(calls.filter(c => /CAN\.csv$/.test(c)).length, 1);
  assert.strictEqual(calls.length, 3);
});

test('a manifest that readManifest refuses places no nodes and throws nothing (#521)', async () => {
  const calls = fakeFetch({ ...MANIFEST, postcodes: ['../x'] });
  const nodes = [{ country: 'GBR', pc: 'B1 1AA' }];
  const find = await finder(nodes);
  assert.strictEqual(find(nodes[0]), undefined);
  assert.deepStrictEqual(calls, ['geodata/manifest.json']);
  // And a manifest that is not there, or not JSON
  globalThis.fetch = async () => ({ ok: false });
  assert.strictEqual((await finder(nodes))(nodes[0]), undefined);
  globalThis.fetch = async () => { throw new Error('offline'); };
  assert.strictEqual((await finder(nodes))(nodes[0]), undefined);
});

test('hostile values find nothing and throw nothing (#521)', async () => {
  fakeFetch();
  const values = [{}, [], [1], NaN, Infinity, null, undefined, '', '   ', '__proto__', 'constructor', 'toString', '<img src=x onerror=alert(1)>', '../../etc/passwd', true, 1e300, -1];
  for (const country of ['GBR', 'DEU', 'BRA', '__proto__', 'constructor', { id: 'GBR' }, 42, NaN]) {
    const nodes = values.map(pc => ({ country, pc }));
    const find = await finder(nodes);
    for (const d of nodes) assert.strictEqual(find(d), undefined, String(country) + ' ' + String(d.pc));
  }
});

test('MT.locateNodes prefers a postcode to a city, and a city to a county (#521)', async () => {
  fakeFetch();
  const MT = makeMT();
  const field = fields({ country: 'country', city: 'city', postcode: 'pc' });
  const where = async d => (await MT.locateNodes([{ _id: 'n', ...d }], field)).get('n');
  assert.deepStrictEqual(await where({ country: 'GBR', city: 'London', pc: 'SW1A 1AA' }), [51.5, -0.1]);
  // A postcode the files don't have falls back to the city
  const london = await where({ country: 'GBR', city: 'London', pc: 'ZZ9 9ZZ' });
  assert.ok(london && london[0] > 51 && london[0] < 52 && london[1] > -1 && london[1] < 1);
  // With no postcode, the city
  assert.deepStrictEqual(await where({ country: 'GBR', city: 'London' }), london);
  // With neither, the country, not the city's place
  const country = await where({ country: 'GBR' });
  assert.ok(country && country.every(Number.isFinite));
  assert.notDeepStrictEqual(country, london);
});

test('detectLocationFields reads a postal column by what it holds and whether there is a country (#521)', () => {
  const MT = makeMT();
  const us = [{ 'Postal Code': '02139' }, { 'Postal Code': '10001' }, { 'Postal Code': '90210-1234' }];
  assert.deepStrictEqual(MT.detectLocationFields(['Postal Code'], us), { zipcode: 'Postal Code' });
  const uk = [{ Postcode: 'SW1A 1AA', Country: 'GBR' }, { Postcode: 'B1 1AA', Country: 'GBR' }];
  const found = MT.detectLocationFields(['Postcode', 'Country'], uk);
  assert.strictEqual(found.postcode, 'Postcode');
  assert.strictEqual(found.country, 'Country');
  assert.strictEqual(found.zipcode, undefined);
  // US-like values with a country column are postcodes: the country may not be the US
  const withCountry = MT.detectLocationFields(['Postal Code', 'Country'], [{ 'Postal Code': '02139', Country: 'USA' }]);
  assert.strictEqual(withCountry.postcode, 'Postal Code');
  // Text with no country is not ZIP codes
  assert.deepStrictEqual(MT.detectLocationFields(['Postcode'], [{ Postcode: 'SW1A 1AA' }, { Postcode: 'B1 1AA' }]), { postcode: 'Postcode' });
  assert.strictEqual(MT.detectLocationFields(['PLZ', 'Country'], [{ PLZ: '10115', Country: 'DEU' }]).postcode, 'PLZ');
  assert.strictEqual(MT.detectLocationFields(['zip'], [{ zip: '02139' }]).zipcode, 'zip');
});

test('readManifest keeps a valid list of postcodes, and refuses a bad one (#521)', () => {
  const base = { format: 1, version: 'v1', layers: {} };
  assert.deepStrictEqual(readManifest({ ...base, postcodes: ['GBR', 'CAN'] }).postcodes, ['GBR', 'CAN']);
  assert.deepStrictEqual(readManifest({ ...base, postcodes: [] }).postcodes, []);
  assert.deepStrictEqual(readManifest(base).postcodes, []);
  assert.deepStrictEqual(readManifest({ format: 1 }).postcodes, []);
  const ids = n => Array.from({ length: n }, (_, i) => String.fromCharCode(65 + i % 26, 65 + Math.floor(i / 26) % 26, 65 + Math.floor(i / 676)));
  assert.strictEqual(readManifest({ ...base, postcodes: ids(400) }).postcodes.length, 400);
  for (const bad of ['GBR', {}, 5, ['gbr'], ['../x'], ['GB'], ['GBRR'], [1], [null], ['GBR', 'x'], ids(401)]) {
    assert.throws(() => readManifest({ ...base, postcodes: bad }), /postcodes/, JSON.stringify(bad).slice(0, 40));
  }
});
