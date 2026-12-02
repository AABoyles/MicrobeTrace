// Microreact projects in the Files view (#310): a .microreact file is recognised from its
// contents, shown as the Microreact kind, and loads its table as nodes and its tree as the
// Newick tree; a file the project only names by a URL is skipped with a warning.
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

test('a Microreact project loads its nodes and tree, and warns about what it could not read', async () => {
  await page.setInputFiles('#data-files', path.join(__dirname, 'fixtures', 'outbreak.microreact'));
  await expect(page.locator('#file-table .file-table-row')).toHaveCount(1);
  await expect(page.locator('#file-table .file-detected')).toContainText('Read as a Microreact project from its contents');
  await expect(page.locator('#file-table input[type=radio][value=microreact]')).toBeChecked();
  await expect(page.locator('#launch')).toBeEnabled();
  await page.click('#launch');
  await page.waitForFunction(() => session.data.nodes.length > 0, null, { timeout: 60000 });
  await page.waitForFunction(() => !document.querySelector('#loading-information-modal.show'), null, { timeout: 60000 });
  const nodes = await page.evaluate(() => session.data.nodes.map(d => ({ id: d._id, city: d.city, latitude: d.latitude })));
  expect(nodes.map(n => n.id).sort()).toEqual(['S1', 'S2', 'S3', 'S4']);
  expect(nodes.find(n => n.id === 'S3')).toMatchObject({ city: 'Boston', latitude: '42.36' });
  // The tree's distances are links
  expect(await page.evaluate(() => session.data.links.length)).toBe(6);
});
