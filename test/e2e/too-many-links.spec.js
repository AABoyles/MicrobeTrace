// Too many links to draw quickly (#423): the load counts the links within the
// threshold before drawing them, and above the limit asks whether to lower the
// threshold or draw them all, in the loading dialog, with Cancel as at any step.
// The fixture's 300 sequences give a few thousand links at a high threshold;
// the limit is set low to ask about them.
const { test, expect } = require('@playwright/test');
const path = require('path');
const { watchErrors, open, fixtures } = require('./helpers');

const LIMIT = 500;
const seqs = fixtures.find(f => path.basename(f) === 'seqs.fasta');

// Adds the sequences, sets a high threshold and a low limit, and launches
async function launch(page) {
  await open(page);
  await page.setInputFiles('#data-files', seqs);
  await page.waitForFunction(() => document.querySelectorAll('#file-table .file-table-row').length === 1);
  await page.evaluate(limit => {
    MT.settings.set('link-draw-limit', limit);
    MT.settings.set('link-threshold', 0.1);
  }, LIMIT);
  await page.click('#launch');
  await expect(page.locator('#too-many-links')).toBeVisible({ timeout: 60000 });
}

const loaded = page => page.waitForFunction(() => session.data.clusters.length > 0 && !document.querySelector('#loading-information-modal.show'), null, { timeout: 60000 });
const within = (page, t) => page.evaluate(t => {
  let n = 0;
  session.data.graph.forEachValue(session.style.widgets['link-sort-variable'], v => { if (v <= t) n++; });
  return n;
}, t);

test('asks before drawing more links than the limit, and lowers the threshold to one that fits', async ({ page }) => {
  const errors = watchErrors(page);
  await launch(page);
  const all = await within(page, 0.1);
  expect(all).toBeGreaterThan(LIMIT);
  await expect(page.locator('#too-many-links-text')).toHaveText(
    `${all.toLocaleString('en-US')} links are within the link threshold (0.1). Drawing that many can freeze the page for a while. Lower the threshold, or draw them all anyway?`);
  // A suggestion that fits, and its count, with the main action ready for Enter
  const suggested = parseFloat(await page.inputValue('#too-many-links-threshold'));
  expect(suggested).toBeLessThan(0.1);
  const fits = await within(page, suggested);
  expect(fits).toBeLessThanOrEqual(LIMIT);
  await expect(page.locator('#too-many-links-count')).toHaveText(`${fits.toLocaleString('en-US')} links at this threshold.`);
  await expect(page.locator('#too-many-links-lower')).toBeFocused();
  await expect(page.locator('#too-many-links-all')).toBeVisible();
  // Another threshold says its own count, and one above the current says it's more
  await page.fill('#too-many-links-threshold', '0.2');
  await expect(page.locator('#too-many-links-count')).toHaveText(`More than ${all.toLocaleString('en-US')} links at this threshold.`);
  await page.fill('#too-many-links-threshold', String(suggested));
  await page.click('#too-many-links-lower');
  await loaded(page);
  expect(await page.evaluate(() => session.style.widgets['link-threshold'])).toBe(suggested);
  expect(await page.evaluate(() => MT.getVisibleLinks().length)).toBe(fits);
  await expect(page.locator('#too-many-links')).toBeHidden();
  expect(errors).toEqual([]);
});

test('Draw All Links keeps the threshold and draws every link', async ({ page }) => {
  const errors = watchErrors(page);
  await launch(page);
  const all = await within(page, 0.1);
  await page.click('#too-many-links-all');
  await loaded(page);
  expect(await page.evaluate(() => session.style.widgets['link-threshold'])).toBe(0.1);
  expect(await page.evaluate(() => MT.getVisibleLinks().length)).toBe(all);
  await expect(page.locator('#too-many-links-all')).toBeHidden();
  expect(errors).toEqual([]);
});

test('Cancel stops the load and goes back to the files', async ({ page }) => {
  const errors = watchErrors(page);
  await launch(page);
  await page.click('#loading-cancel');
  await expect(page.locator('#loading-information-modal')).toBeHidden();
  expect(await page.evaluate(() => session.data.nodes.length)).toBe(0);
  await expect(page.locator('#file-table .file-table-row')).toHaveCount(1);
  await expect(page.locator('#launch')).toBeEnabled();
  expect(errors).toEqual([]);
});

test('a load within the limit does not ask', async ({ page }) => {
  await open(page);
  await page.setInputFiles('#data-files', seqs);
  await page.waitForFunction(() => document.querySelectorAll('#file-table .file-table-row').length === 1);
  await page.click('#launch');
  await loaded(page);
  await expect(page.locator('#too-many-links')).toBeHidden();
});
