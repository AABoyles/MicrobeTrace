// Auspice JSON in the Files view (#309): a Nextstrain v2 tree is recognised from its contents,
// shown as the Auspice kind, and loads its tips as nodes with their metadata and its tree for the
// Phylogenetic Tree view.
const { test, expect } = require('@playwright/test');
const path = require('path');
const { watchErrors, open, launchView } = require('./helpers');

let page, errors;
test.beforeEach(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await open(page);
});
test.afterEach(async () => { expect(errors).toEqual([]); await page.close(); });

test('an Auspice tree loads its tips with their metadata, and the tree view draws it', async () => {
  await page.setInputFiles('#data-files', path.join(__dirname, 'fixtures', 'auspice.json'));
  await expect(page.locator('#file-table .file-table-row')).toHaveCount(1);
  await expect(page.locator('#file-table .file-detected')).toContainText('Read as Auspice JSON from its contents');
  await expect(page.locator('#file-table input[type=radio][value=auspice]')).toBeChecked();
  await expect(page.locator('#launch')).toBeEnabled();
  await page.click('#launch');
  await page.waitForFunction(() => session.data.nodes.length > 0, null, { timeout: 60000 });
  await page.waitForFunction(() => !document.querySelector('#loading-information-modal.show'), null, { timeout: 60000 });

  const nodes = await page.evaluate(() => session.data.nodes.map(d => ({ id: d._id, country: d.country, clade: d.clade_membership, date: d.date, numDate: d.num_date })));
  expect(nodes.map(n => n.id).sort()).toEqual(['Alpha/Peru/2020', 'Beta/Peru/2020', 'Delta/Chile/2021', 'Epsilon_Brazil', 'Gamma/Chile/2021']);
  const alpha = nodes.find(n => n.id === 'Alpha/Peru/2020');
  expect(alpha).toMatchObject({ country: 'Peru', clade: '20A', date: '2020-03-14', numDate: 2020.2 });
  // The fields are known to the app, so the views can colour by them
  const fields = await page.evaluate(() => session.data.nodeFields);
  expect(fields).toEqual(expect.arrayContaining(['country', 'clade_membership', 'date', 'num_date']));
  // The links are the patristic distances along the tree
  expect(await page.evaluate(() => session.data.links.length)).toBe(10);
  expect(await page.evaluate(() => temp.tree.getLeaves().length)).toBe(5);

  await launchView(page, 'phylogenetic_tree');
  const leaves = page.locator('.lm_content:has(button[title="Export Phylogenetic Tree"]) g.tidytree-node-leaf circle');
  await expect.poll(() => leaves.count(), { timeout: 60000 }).toBe(5);
});

test('JSON that only looks like Auspice is not read as it', async () => {
  const text = JSON.stringify({ version: 'v1', meta: {}, tree: { name: 'a' } });
  await page.setInputFiles('#data-files', { name: 'old.json', mimeType: 'application/json', buffer: Buffer.from(text) });
  await expect(page.locator('#file-table .file-table-row')).toHaveCount(1);
  await expect(page.locator('#file-table input[type=radio][value=auspice]')).toHaveCount(0);
});
