// Unit tests for placing nodes by district outside the US (#522), against the real files of
// data/districts/: MT.placeFinders' find.district (src/locations.js) finds a row of a country's
// districts by name or geoBoundaries id, narrowed by the node's state; MT.locateNodes ranks it
// between state and city; and data/districts.json lists only what may be published. Run with: npm test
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
const csv = file => Papa.parse(text(file), { header: true, skipEmptyLines: true }).data;
const asked = [];
const read = file => /\.csv$/.test(file) ? csv(file) : JSON.parse(text(file));

function makeMT() {
  const MT = createMT({ temp: null, session: null });
  MT.getMapData = file => { asked.push(file); return Promise.resolve(read(file)); };
  return MT;
}
const fields = names => kind => names[kind] || null;
const NAMES = { country: 'country', district: 'district', state: 'state' };
// A finder for nodes of the given countries, and a function giving a node's district row
const finderFor = async (countries = ['KEN']) => {
  const nodes = countries.map(country => ({ country }));
  const find = (await makeMT().placeFinders(fields(NAMES), nodes)).district;
  return d => find({ country: 'KEN', ...d });
};
const rowsOf = id => csv('districts/' + id + '.csv');
const coords = row => [parseFloat(row._lat), parseFloat(row._lon)];

test('Kenya, Uganda, Brazil and France districts are found by name (#522)', async () => {
  const kenya = (await finderFor(['KEN']))({ district: 'Ainabkoi' });
  assert.deepStrictEqual(coords(kenya), [0.461, 35.418]);
  assert.strictEqual((await finderFor(['UGA']))({ country: 'UGA', district: 'Kampala' }).name, 'Kampala');
  const brazil = await finderFor(['BRA']);
  for (const name of ['São Paulo', 'Municipio de Sao Paulo']) {
    const row = brazil({ country: 'BRA', district: name });
    assert.strictEqual(row.name, 'São Paulo');
    assert.strictEqual(row.admin1, 'São Paulo');
  }
  const france = await finderFor(['FRA']);
  for (const name of ['Nord', 'Département du Nord']) assert.strictEqual(france({ country: 'FRA', district: name }).name, 'Nord');
});

test('a name used in several states is ambiguous until the state narrows it (#522)', async () => {
  const find = await finderFor(['BRA']);
  assert.strictEqual(find({ country: 'BRA', district: 'Bom Jesus' }), undefined);
  assert.strictEqual(find({ country: 'BRA', district: 'Bom Jesus', state: 'Piauí' }).admin1, 'Piauí');
  assert.strictEqual(find({ country: 'BRA', district: 'Bom Jesus', state: 'piaui' }).admin1, 'Piauí');
  assert.strictEqual(find({ country: 'BRA', district: 'Bom Jesus', state: 'PB' }).admin1, 'Paraíba');
  // a state the country does not have narrows nothing
  assert.strictEqual(find({ country: 'BRA', district: 'Bom Jesus', state: 'Atlantis' }), undefined);
});

test('the name as written, then the bare name, tells Kota Bogor from Bogor (#522)', async () => {
  const find = await finderFor(['IDN']);
  const at = district => find({ country: 'IDN', district });
  assert.strictEqual(at('Kota Bogor').name, 'Kota Bogor');
  assert.strictEqual(at('Bogor').name, 'Bogor');
  assert.strictEqual(at('Kabupaten Bogor').name, 'Bogor');
});

test('a geoBoundaries id finds its district, in any case (#522)', async () => {
  const find = await finderFor(['KEN']);
  const row = rowsOf('KEN')[0];
  assert.deepStrictEqual(find({ district: row.id }), row);
  assert.deepStrictEqual(find({ district: row.id.toLowerCase() }), row);
});

test('no country, an unlisted country or an unknown district finds nothing, and loads only what is needed (#522)', async () => {
  asked.length = 0;
  const find = await finderFor(['KEN', 'IND']);
  assert.strictEqual(find({ country: undefined, district: 'Ainabkoi' }), undefined);
  assert.strictEqual(find({ country: 'IND', district: 'Pune' }), undefined);
  assert.strictEqual(find({ country: 'KEN', district: 'Nowhereville' }), undefined);
  assert.ok(find({ country: 'KEN', district: 'Ainabkoi' }));
  const loaded = asked.filter(file => file.startsWith('districts/'));
  assert.deepStrictEqual(loaded, ['districts/KEN.csv']);
  assert.ok(!asked.includes('districts/IND.csv'));
});

test('hostile values find nothing or a row, and never throw (#522)', async () => {
  const find = await finderFor(['KEN']);
  const hostile = [{}, { a: 1 }, [], NaN, Infinity, '__proto__', 'constructor', 'toString', '<img src=x>', null, undefined, 7];
  for (const value of hostile) {
    assert.doesNotThrow(() => find({ district: value }));
    assert.doesNotThrow(() => find({ district: 'Ainabkoi', state: value }));
    assert.doesNotThrow(() => find({ country: value, district: 'Ainabkoi' }));
  }
  assert.strictEqual(find({ district: '__proto__' }), undefined);
  assert.strictEqual(find({ district: '<img src=x>' }), undefined);
  assert.strictEqual(find({ district: {} }), undefined);
  assert.strictEqual(find({ district: 'Ainabkoi', state: {} }).name, 'Ainabkoi');
});

test('locateNodes places a node at its city, else its district, else its country (#522)', async () => {
  const MT = makeMT();
  const nodes = [
    { _id: 'a', country: 'KEN', district: 'Ainabkoi', city: 'Nairobi' },
    { _id: 'b', country: 'KEN', district: 'Ainabkoi' }
  ];
  const located = await MT.locateNodes(nodes, fields({ country: 'country', district: 'district', city: 'city' }));
  assert.deepStrictEqual(located.get('b'), [0.461, 35.418]);
  const a = located.get('a');
  assert.ok(Math.abs(a[0] - (-1.29)) < 0.5 && Math.abs(a[1] - 36.82) < 0.5, 'the city, not the district: ' + a);
});

test('detectLocationFields takes District, ADM2 and LGA columns for districts (#522)', () => {
  const MT = makeMT();
  for (const name of ['District', 'ADM2', 'LGA']) {
    const found = MT.detectLocationFields([name], [{ [name]: 'Ainabkoi' }]);
    assert.strictEqual(found.district, name, name);
  }
});

const listing = JSON.parse(text('districts.json')).countries;
const files = fs.readdirSync(new URL('../../data/districts/', import.meta.url)).filter(f => f.endsWith('.csv')).map(f => f.slice(0, -4));

test('data/districts.json lists exactly the files of data/districts/ (#522)', () => {
  assert.deepStrictEqual(Object.keys(listing).sort(), files.sort());
});

test('every listed country has a licence and source that allow publishing, and the US is not listed (#522)', () => {
  assert.ok(!('USA' in listing));
  for (const [id, entry] of Object.entries(listing)) {
    assert.ok(entry.licence && String(entry.licence).trim(), id + ' has no licence');
    assert.ok(entry.source && String(entry.source).trim(), id + ' has no source');
    assert.doesNotMatch(entry.licence, /share.?alike|odbl|open database|non.?commercial|direct permission/i, id);
  }
});

test('every district row has a name and coordinates on the globe (#522)', () => {
  for (const id of files) {
    for (const row of rowsOf(id)) {
      const lat = Number(row._lat), lon = Number(row._lon);
      assert.ok(row.name, id + ' has a row with no name');
      assert.ok(Number.isFinite(lat) && Math.abs(lat) <= 90 && row._lat !== '', id + ' ' + row.name + ' latitude');
      assert.ok(Number.isFinite(lon) && Math.abs(lon) <= 180 && row._lon !== '', id + ' ' + row.name + ' longitude');
    }
  }
});
