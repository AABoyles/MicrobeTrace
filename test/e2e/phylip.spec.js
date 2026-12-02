// PHYLIP files (#304, #313): detected from their contents and loaded as sequences or as a
// distance matrix.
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
const checked = name => rows().filter({ hasText: name }).locator('label:has(> input:checked)');

test('a PHYLIP alignment is read as sequences', async () => {
  await page.setInputFiles('#data-files', [fixture('aln-strict.phy')]);
  await expect(rows()).toHaveCount(1);
  await expect(checked('aln-strict.phy')).toHaveText('FASTA');
  await page.click('#launch');
  await page.waitForFunction(() => session.data.nodes.length === 4, null, { timeout: 60000 });
  expect(await page.evaluate(() => session.data.nodes.map(n => n._id + ':' + n.seq))).toEqual(
    ['Alpha:ACGTACGTACGT', 'Beta:ACGTACGAACGT', 'Gamma:ACCTACGTACGA', 'Delta:ACGTTCGTACGT']);
  expect(errors).toEqual([]);
});

test('an interleaved PHYLIP alignment is joined up', async () => {
  await page.setInputFiles('#data-files', [fixture('aln-interleaved.phy')]);
  await expect(checked('aln-interleaved.phy')).toHaveText('FASTA');
  await page.click('#launch');
  await page.waitForFunction(() => session.data.nodes.length === 3, null, { timeout: 60000 });
  expect(await page.evaluate(() => session.data.nodes[0].seq)).toBe('ACGTACGTACGTACGTACGT');
  expect(errors).toEqual([]);
});

for (const name of ['dist-square.phy', 'dist-lower.phy']) {
  test(`${name} is read as a distance matrix`, async () => {
    await page.setInputFiles('#data-files', [fixture(name)]);
    await expect(checked(name)).toHaveText('Matrix');
    await page.click('#launch');
    await page.waitForFunction(() => session.data.nodes.length === 4 && session.data.graph.m === 6, null, { timeout: 60000 });
    const distance = await page.evaluate(() => {
      const g = session.data.graph, metric = session.style.widgets['default-distance-metric'], out = [];
      for (let e = 0; e < g.m; e++) out.push(g.getValue(e, metric));
      return out.sort((a, b) => a - b);
    });
    expect(distance).toEqual([0.1, 0.2, 0.3, 0.4, 0.5, 0.6]);
    expect(errors).toEqual([]);
  });
}

test('a PHYLIP file with the wrong counts says so', async () => {
  await page.setInputFiles('#data-files', [{ name: 'bad.phy', mimeType: 'text/plain', buffer: Buffer.from('2 9\nA ACGT\nB ACGT\n') }]);
  await expect(checked('bad.phy')).toHaveText('FASTA');
  await page.click('#launch');
  await expect(page.locator('.toast', { hasText: 'bad.phy' }).first()).toBeVisible({ timeout: 20000 });
  await expect(page.locator('#launch')).toBeEnabled({ timeout: 20000 });
});
