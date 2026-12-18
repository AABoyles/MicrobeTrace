// Allele profiles in the Files view (#305): a chewBBACA-style cgMLST table is recognised from
// its contents, choosing it chooses the Allele Differences metric, and launching links the
// isolates by the loci that differ, missing calls skipped, so the link threshold and clusters
// are in loci. The fixture's distances are worked out by hand in test/unit/alleles.test.mjs.
const { test, expect } = require('@playwright/test');
const path = require('path');
const { watchErrors, open, waitForModal } = require('./helpers');

let page, errors;
test.beforeEach(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await open(page);
});
test.afterEach(async () => { expect(errors).toEqual([]); await page.close(); });

const view = () => page.locator('.lm_content:has(#file-table)').first();
const pane = () => view().locator('.left-pane');
const get = key => page.evaluate(key => session.style.widgets[key], key);
const visibleLinks = () => page.evaluate(() => session.data.graph.visibleCount);
const clusters = () => page.evaluate(() => session.data.clusters.filter(c => c.nodes > 1).length);

test('a profile table loads as nodes linked by the loci that differ, and the threshold is in loci', async () => {
  await page.setInputFiles('#data-files', path.join(__dirname, 'fixtures', 'listeria_cgmlst.tsv'));
  const row = page.locator('#file-table .file-table-row');
  await expect(row).toHaveCount(1);
  await expect(row.locator('.file-detected')).toContainText('Read as an allele profile table from its contents');
  await expect(row.locator('input[type=radio][value=profile]')).toBeChecked();
  await expect(row.locator('select').first()).toHaveValue('FILE');
  await expect(row.locator('select').nth(1)).toBeHidden();
  // Choosing profiles chose the allele metric, whose threshold is a count of loci
  expect(await get('default-distance-metric')).toBe('alleles');
  expect(await get('link-threshold')).toBe(7);

  await view().locator('button[title="Files Settings"]').click();
  await expect(pane()).toBeVisible();
  await expect(pane().locator('input[data-setting="link-threshold"]')).toHaveAttribute('step', '1');
  await expect(pane().locator('#distance-metric-help')).toContainText('loci');
  const threshold = pane().locator('input[data-setting="link-threshold"]');
  await threshold.fill('3');
  await threshold.press('Enter');
  // Isolate H has calls at two loci only: it needs three in common to be compared
  const shared = pane().locator('input[data-setting="allele-min-shared"]');
  await shared.fill('3');
  await shared.press('Enter');
  expect(await get('allele-min-shared')).toBe(3);

  await page.click('#launch');
  await page.waitForFunction(() => session.data.nodes.length > 0 && session.data.clusters.length > 0, null, { timeout: 60000 });
  await page.waitForFunction(() => !document.querySelector('#loading-information-modal.show'), null, { timeout: 60000 });
  const nodes = await page.evaluate(() => session.data.nodes.map(d => d._id).sort());
  expect(nodes).toEqual(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']);
  // The metadata and the count of loci called are node fields; the loci are not
  const fields = await page.evaluate(() => session.data.nodeFields);
  expect(fields).toEqual(expect.arrayContaining(['ST', 'loci_called']));
  expect(fields.some(f => f.startsWith('lmo'))).toBe(false);
  expect(await get('link-sort-variable')).toBe('alleles');
  // Within 3 loci: A-B, A-C, A-D, A-G, B-D, B-G, D-G and E-F; H is compared with no one
  await expect.poll(visibleLinks).toBe(8);
  expect(await clusters()).toBe(2);
  expect(await page.evaluate(() => {
    const g = session.data.graph, out = {};
    g.forEachValue('alleles', (v, e, s, t) => { out[[g.ids[s], g.ids[t]].sort().join('-')] = v; });
    return [out['A-B'], out['A-D'], out['E-F'], out['A-E'], out['A-H']];
  })).toEqual([2, 1, 1, 10, undefined]);

  // The threshold in Settings counts loci too, and moves the links and clusters
  await page.click('#settings-tab');
  await waitForModal(page, '#global-settings-modal');
  await page.locator('#link-filtering-tab').click();
  const dialog = page.locator('#global-settings-modal');
  const global = dialog.locator('#link-threshold');
  await expect(global).toHaveAttribute('step', '1');
  await global.fill('1');
  await global.press('Enter');
  await expect.poll(visibleLinks).toBe(3);
  expect(await clusters()).toBe(2);
  await global.fill('10');
  await global.press('Enter');
  // B-C (5), C-D and C-G (4) join, and E and F join the rest (A-E 10)
  await expect.poll(visibleLinks).toBeGreaterThan(8);
  expect(await clusters()).toBe(1);
  await dialog.locator('.modal-header .btn-close').click();
});

test('missing calls can count as differences', async () => {
  await page.evaluate(() => MT.settings.set('allele-missing', 'absolute'));
  await page.setInputFiles('#data-files', path.join(__dirname, 'fixtures', 'listeria_cgmlst.tsv'));
  await expect(page.locator('#launch')).toBeEnabled();
  await page.click('#launch');
  await page.waitForFunction(() => session.data.nodes.length > 0 && session.data.clusters.length > 0, null, { timeout: 60000 });
  await page.waitForFunction(() => !document.querySelector('#loading-information-modal.show'), null, { timeout: 60000 });
  const values = await page.evaluate(() => {
    const g = session.data.graph, out = {};
    g.forEachValue('alleles', (v, e, s, t) => { out[[g.ids[s], g.ids[t]].sort().join('-')] = v; });
    return [out['A-D'], out['A-H'], out['E-F']];
  });
  expect(values).toEqual([2, 22, 1]);
});

test('sequences without profiles go back to a sequence metric', async () => {
  await page.evaluate(() => MT.settings.set('default-distance-metric', 'alleles'));
  await page.setInputFiles('#data-files', path.join(__dirname, 'fixtures', 'seqs.fasta'));
  await expect(page.locator('#file-table .file-table-row')).toHaveCount(1);
  await expect.poll(() => get('default-distance-metric')).toBe('tn93');
});
