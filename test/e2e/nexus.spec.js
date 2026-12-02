// Nexus files (#316): recognised by their #NEXUS line and loaded as their tree, alignment
// and distances, with BEAST's tip values as node fields.
const path = require('path');
const { test, expect } = require('@playwright/test');
const { watchErrors, open } = require('./helpers');

let page, errors;
test.beforeEach(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await open(page);
});
test.afterEach(() => page.close());

const fixture = name => path.join(__dirname, 'fixtures', name);
const rows = () => page.locator('#file-table .file-table-row');

async function launch(name, nodes) {
  await page.setInputFiles('#data-files', [fixture(name)]);
  await expect(rows()).toHaveCount(1);
  await expect(page.locator('#file-table .file-detected')).toContainText('from its contents');
  await expect(page.locator('#file-table input[type=radio][value=nexus]')).toBeChecked();
  await expect(page.locator('#file-table label:has(> input[value=nexus])')).toHaveText('Nexus');
  await page.click('#launch');
  await page.waitForFunction(n => session.data.nodes.length === n, nodes, { timeout: 60000 });
  await page.waitForFunction(() => !document.querySelector('#loading-information-modal.show'), null, { timeout: 60000 });
}

test('a BEAST-shaped file loads its first tree, with the tip values as fields, and says it skipped the rest', async () => {
  await launch('beast.trees.nex', 4);
  const nodes = await page.evaluate(() => session.data.nodes.map(d => ({ id: d._id, rate: d.rate })));
  expect(nodes.map(n => n.id).sort()).toEqual(['A_2019', 'B_2020', 'C [ward 3]', 'D\'s case']);
  expect(nodes.find(n => n.id === 'A_2019').rate).toBe(1.2);
  await expect(page.locator('.toast', { hasText: 'only the first, "STATE_0", was read' }).first()).toBeAttached();
  expect(await page.evaluate(() => session.data.links.length)).toBe(6);
  expect(errors).toEqual([]);
});

test('a PAUP*-shaped file loads its interleaved alignment and its distances', async () => {
  await launch('paup.nex', 4);
  const seqs = await page.evaluate(() => Object.fromEntries(session.data.nodes.map(d => [d._id, d.seq])));
  expect(seqs['P1']).toBe('ACGTACGTACGT');
  expect(seqs['P\'3']).toBe('A-GTRYATACGT');
  await expect(page.locator('.toast', { hasText: 'ASSUMPTIONS' }).first()).toBeAttached();
  expect(errors).toEqual([]);
});

test('a tree with no branch lengths is left out, with a warning, and the sequences load', async () => {
  await launch('cladogram.nex', 3);
  await expect(page.locator('.toast', { hasText: 'has no branch lengths' }).first()).toBeAttached();
  expect(errors).toEqual([]);
});

test('a broken Nexus file says what is wrong', async () => {
  await page.setInputFiles('#data-files', [{ name: 'broken.nex', mimeType: 'text/plain', buffer: Buffer.from('#NEXUS\nbegin trees; tree t = ((a:1,b:1); end;\n') }]);
  await expect(page.locator('#file-table input[type=radio][value=nexus]')).toBeChecked();
  await page.click('#launch');
  await expect(page.locator('.toast', { hasText: 'broken.nex' }).first()).toBeVisible({ timeout: 20000 });
  await expect(page.locator('#launch')).toBeEnabled({ timeout: 20000 });
});
