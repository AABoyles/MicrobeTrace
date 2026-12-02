// VCF files in the Files view (#306): recognised from their contents (also when gzipped), loaded as
// nodes with a pseudo-sequence over the SNP sites, compared with the SNPs metric.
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
  await expect(page.locator('#file-table .file-detected')).toContainText('Read as VCF from its contents');
  await expect(page.locator('#file-table input[type=radio][value=vcf]')).toBeChecked();
  await expect(page.locator('#launch')).toBeEnabled();
  await page.click('#launch');
  await page.waitForFunction(() => session.data.nodes.length > 0, null, { timeout: 60000 });
  await page.waitForFunction(() => !document.querySelector('#loading-information-modal.show'), null, { timeout: 60000 });
}

const check = async () => {
  const nodes = await page.evaluate(() => session.data.nodes.map(d => [d._id, d.seq]));
  expect(nodes.sort()).toEqual([['S1', 'ACGNA'], ['S2', 'GCAGA'], ['S3', 'GTCTA'], ['S4', 'ATGGC']]);
  expect(await page.evaluate(() => MT.settings.get('default-distance-metric'))).toBe('snps');
  // S2 and S3 differ at three sites. S1's N counts as the ambiguity strategy says (Average: 3/4 of a
  // difference), so S1 and S2 are 2.75 apart
  const links = await page.evaluate(() => Object.fromEntries(session.data.links.map(l => [[l.source, l.target].sort().join('-'), l.snps])));
  expect(links['S2-S3']).toBe(3);
  expect(links['S1-S2']).toBe(2.75);
};

test('a VCF loads its samples as nodes with SNP pseudo-sequences and the SNPs metric', async () => {
  await launch('outbreak.vcf');
  await check();
});

test('a gzipped VCF loads the same', async () => {
  await page.setInputFiles('#data-files', fixture('outbreak.vcf.gz'));
  await expect(page.locator('#file-table .file-table-row')).toHaveCount(1);
  await expect(page.locator('#file-table .file-detected')).toContainText('Read as VCF from its contents');
  await page.click('#launch');
  await page.waitForFunction(() => session.data.nodes.length > 0, null, { timeout: 60000 });
  await page.waitForFunction(() => !document.querySelector('#loading-information-modal.show'), null, { timeout: 60000 });
  await check();
});
