// GrapeTree files in the Files view (#312): an MSTree written as Newick is a network, so its
// branch lengths become the links' distances, and the metadata file joins the nodes.
const { test, expect } = require('@playwright/test');
const path = require('path');
const { watchErrors, open } = require('./helpers');

const fixture = name => path.join(__dirname, 'fixtures', name);
let page, errors;
test.beforeEach(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await open(page);
});
test.afterEach(async () => { expect(errors).toEqual([]); await page.close(); });

const launch = async () => {
  await page.click('#launch');
  await page.waitForFunction(() => session.data.nodes.length > 0, null, { timeout: 60000 });
  await page.waitForFunction(() => !document.querySelector('#loading-information-modal.show'), null, { timeout: 60000 });
};
const linkMap = () => page.evaluate(() => {
  const out = {};
  for (const l of session.data.links) out[[l.source, l.target].sort().join('-')] = l.distance ?? l[MT.settings.get('default-distance-metric')];
  return out;
});

test('an MSTree and its metadata load as a network with the branch lengths as distances', async () => {
  await page.setInputFiles('#data-files', [fixture('grapetree-mstree.nwk'), fixture('grapetree-metadata.tsv')]);
  await expect(page.locator('#file-table .file-table-row')).toHaveCount(2);
  await expect(page.locator('#file-table input[type=radio][value=mstree]').first()).toBeChecked();
  await launch();
  const info = await page.evaluate(() => ({ nodes: session.data.nodes.length, links: session.data.links.length, country: session.data.nodes.find(n => n._id === 'S4').country }));
  expect(info).toEqual({ nodes: 9, links: 8, country: 'FR' });
  const links = await linkMap();
  expect(links['S3-S4']).toBe(2);
  expect(links['S1-S4']).toBeUndefined();
});

test('a plain Newick file keeps loading as a tree, and its row offers the MSTree kind', async () => {
  await page.setInputFiles('#data-files', fixture('cladogram.nex'));
  await page.setInputFiles('#data-files', { name: 'tree.nwk', mimeType: 'text/plain', buffer: Buffer.from('((A:1,B:2):1,C:3);\n') });
  const row = page.locator('#file-table .file-table-row').last();
  await expect(row.locator('input[type=radio][value=newick]')).toBeChecked();
  await expect(row.locator('input[type=radio][value=mstree]')).toHaveCount(1);
});
