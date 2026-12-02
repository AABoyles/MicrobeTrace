// GenBank and EMBL files in the Files view (#308): each is recognised from its contents, shown
// as its own kind, and loaded as nodes with their sequences and the fields of the source feature.
const { test, expect } = require('@playwright/test');
const path = require('path');
const { watchErrors, open } = require('./helpers');

let page, errors;
test.beforeEach(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await open(page);
});
test.afterEach(async () => { expect(errors).toEqual([]); await page.close(); });

const fixture = name => path.join(__dirname, 'fixtures', name);

async function launch(name) {
  await page.setInputFiles('#data-files', fixture(name));
  await expect(page.locator('#file-table .file-table-row')).toHaveCount(1);
  await expect(page.locator('#file-table .file-detected')).toContainText('Read as GenBank or EMBL from its contents');
  await expect(page.locator('#file-table input[type=radio][value=genbank]')).toBeChecked();
  await expect(page.locator('#launch')).toBeEnabled();
  await page.click('#launch');
  await page.waitForFunction(() => session.data.nodes.length > 0, null, { timeout: 60000 });
  await page.waitForFunction(() => !document.querySelector('#loading-information-modal.show'), null, { timeout: 60000 });
}

const nodes = () => page.evaluate(() => session.data.nodes.map(d => ({
  id: d._id, seq: d.seq, country: d.country, region: d.region, date: d.collection_date,
  host: d.host, latitude: d.latitude, longitude: d.longitude, organism: d.organism, serotype: d.serotype
})));

test('a GenBank file loads its records as nodes with sequences and source fields', async () => {
  await launch('ncbi.gb');
  const all = await nodes();
  expect(all.map(n => n.id).sort()).toEqual(['MN100001.1', 'MN100002.2', 'MN100003.1']);
  const first = all.find(n => n.id === 'MN100001.1');
  expect(first.seq).toBe('ACGT'.repeat(15));
  expect(first).toMatchObject({ country: 'USA', region: 'Georgia, Atlanta', date: '13-Mar-2019', host: 'Homo sapiens', latitude: 33.75, longitude: -84.39, organism: 'Norovirus GII' });
  const last = all.find(n => n.id === 'MN100003.1');
  expect(last.host == null).toBe(true);
  expect(last.date).toBe('2017');
});

test('an EMBL file loads its records as nodes with sequences and source fields', async () => {
  await launch('ena.embl');
  const all = await nodes();
  expect(all.map(n => n.id).sort()).toEqual(['LC100001.1', 'LC100002.2']);
  const first = all.find(n => n.id === 'LC100001.1');
  expect(first.seq).toBe('ACGT'.repeat(15));
  expect(first).toMatchObject({ country: 'Japan', region: 'Tokyo', date: '2012-05-04', serotype: 'adw2' });
});
