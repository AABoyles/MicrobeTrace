// PHYLOViZ files (#311): a seven-locus ST-keyed profile file is read as allele profiles, and an
// auxiliary file keyed by the same ST adds its columns to the nodes. Several auxiliary rows with
// one ST are merged into that ST's node (the first row's values are kept).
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

test('a PHYLOViZ profile and its auxiliary file load as one set of nodes keyed by ST', async () => {
  const fixture = name => path.join(__dirname, 'fixtures', name);
  await page.setInputFiles('#data-files', [fixture('phyloviz_profile.tsv'), fixture('phyloviz_aux.tsv')]);
  const rows = page.locator('#file-table .file-table-row');
  await expect(rows).toHaveCount(2);
  // (The rows are in load order: the node list comes before the profiles)
  await expect(rows.filter({ hasText: 'phyloviz_profile.tsv' }).locator('input[type=radio][value=profile]')).toBeChecked();
  await expect(rows.filter({ hasText: 'phyloviz_aux.tsv' }).locator('input[type=radio][value=node]')).toBeChecked();
  await expect(page.locator('#launch')).toBeEnabled();
  await page.click('#launch');
  await page.waitForFunction(() => session.data.nodes.length > 0 && session.data.clusters.length > 0, null, { timeout: 60000 });
  await page.waitForFunction(() => !document.querySelector('#loading-information-modal.show'), null, { timeout: 60000 });
  const nodes = await page.evaluate(() => Object.fromEntries(session.data.nodes.map(d => [d._id, d])));
  expect(Object.keys(nodes).sort()).toEqual(['1', '2', '3', '4', '5', '6', '9']);
  expect(nodes['1'].country).toBe('USA');
  expect(nodes['1'].isolate).toBe('iso-a');
  expect(nodes['5'].country).toBe('Peru');
  const links = await page.evaluate(() => {
    const g = session.data.graph, out = {};
    g.forEachValue('alleles', (v, e, s, t) => { out[[g.ids[s], g.ids[t]].sort().join('-')] = v; });
    return out;
  });
  expect(links['1-2']).toBe(1);
  expect(links['1-3']).toBe(1);
  expect(links['5-6']).toBe(1);
});
