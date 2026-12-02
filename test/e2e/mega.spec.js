// MEGA files in the Files view (#303): a .mega file of sequences and one of distances are
// recognised from their "#mega" header, shown as the MEGA kind, and loaded as nodes (with
// their sequences) or as nodes and links.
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
  await expect(page.locator('#file-table .file-detected')).toContainText('Read as MEGA from its contents');
  await expect(page.locator('#file-table input[type=radio][value=mega]')).toBeChecked();
  await expect(page.locator('#launch')).toBeEnabled();
  await page.click('#launch');
  await page.waitForFunction(() => session.data.nodes.length > 0, null, { timeout: 60000 });
  await page.waitForFunction(() => !document.querySelector('#loading-information-modal.show'), null, { timeout: 60000 });
}

test('a MEGA file of sequences loads its sequences as nodes, with no node called mega', async () => {
  await launch('seqs.mega');
  const nodes = await page.evaluate(() => session.data.nodes.map(d => ({ id: d._id, seq: d.seq })));
  expect(nodes.map(n => n.id).sort()).toEqual(['P1', 'P2', 'P3', 'P4']);
  expect(nodes.find(n => n.id === 'P1').seq).toBe('ACGTACGTACGTACGTACGT');
});

test('a MEGA file of distances loads its nodes and the links between them', async () => {
  await launch('dm.mega');
  expect(await page.evaluate(() => session.data.nodes.map(d => d._id).sort())).toEqual(['A', 'B', 'C', 'D']);
  expect(await page.evaluate(() => session.data.links.length)).toBe(6);
});
