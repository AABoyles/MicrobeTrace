// Unit tests for MT.placeFinders and MT.locateNodes (src/loading.js): ZIP codes and
// county FIPS codes that lost their leading zeros still find their places (#410).
// The map files are stand-ins with the shape of data/zipcodes.csv and counties.json.
// Run with: npm test
import test from 'node:test';
import assert from 'node:assert';
import { createMT } from '../../src/common.js';

// createMT installs the views, which read document; a stand-in that accepts any use is enough here
// (as test/golden/harness.js does)
const stub = () => new Proxy(function () {}, {
  get: (t, k) => k === Symbol.toPrimitive ? () => '' : stub(),
  apply: () => stub(),
  construct: () => stub()
});
globalThis.document = stub();

const FILES = {
  'zipcodes.csv': [{ zipcode: '02139', _lat: '42.36', _lon: '-71.10' }, { zipcode: '90210', _lat: '34.09', _lon: '-118.41' }],
  'states.json': { features: [{ properties: { usps: 'CA', name: 'California' } }] },
  'counties.json': { features: [{ properties: { fips: '06037', state: 'CA', name: 'los angeles', _lat: 34.3, _lon: -118.2 } }] }
};

function makeMT() {
  const MT = createMT({ temp: null, session: null });
  MT.getMapData = file => Promise.resolve(FILES[file]);
  return MT;
}
const fields = names => kind => names[kind] || null;

test('a ZIP code finds its place whether it kept its leading zero or not (#410)', async () => {
  const find = await makeMT().placeFinders(fields({ zipcode: 'zip' }));
  for (const zip of ['02139', 2139, '2139', '02139-4307']) assert.strictEqual(find.zipcode({ zip }), FILES['zipcodes.csv'][0], String(zip));
  assert.strictEqual(find.zipcode({ zip: 90210 }), FILES['zipcodes.csv'][1]);
  for (const zip of [139, '', null, 'nowhere', 99999]) assert.strictEqual(find.zipcode({ zip }), undefined, String(zip));
});

test('a county FIPS code finds its county without its leading zero, and names still work (#410)', async () => {
  const find = await makeMT().placeFinders(fields({ county: 'county', state: 'state' }));
  const county = FILES['counties.json'].features[0];
  assert.strictEqual(find.county({ county: 6037 }), county);
  assert.strictEqual(find.county({ county: '06037' }), county);
  assert.strictEqual(find.county({ county: 'Los Angeles', state: 'CA' }), county);
});

test('locateNodes places nodes whose ZIP codes lost their leading zeros (#410)', async () => {
  const positions = await makeMT().locateNodes([{ _id: 'a', zip: 2139 }, { _id: 'b', zip: 'x' }], fields({ zipcode: 'zip' }));
  assert.deepStrictEqual([...positions], [['a', [42.36, -71.10]]]);
});
