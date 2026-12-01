// The Heatmap with 10,000 sequences (50 million pairs) says at once that the
// matrix is too large, rather than crashing the tab as it did (#460): its
// summary for screen readers built an object for every pair to count the links.
const { test, expect } = require('@playwright/test');
const { watchErrors, open } = require('./helpers');

const N = 10000;

test('the heatmap refuses 10,000 sequences quickly, and the tab lives', { tag: '@slow' }, async ({ page }) => {
  test.setTimeout(300000);
  const errors = watchErrors(page);
  let crashed = false;
  page.on('crash', () => { crashed = true; });
  await open(page);
  // Generated sequences link sparsely at the default threshold, so the network draws quickly
  await page.evaluate(n => MT.filesView.generate(n), N);
  await page.waitForFunction(() => !document.querySelector('#launch').disabled, null, { timeout: 60000 });
  await page.click('#launch');
  await page.waitForFunction(() => session.data.clusters.length > 0 && !document.querySelector('#loading-information-modal.show'), null, { timeout: 240000 });
  expect(await page.evaluate(() => session.data.nodes.length)).toBe(N);
  const start = Date.now();
  await page.evaluate(() => { MT.launchView('heatmap'); });
  const note = page.locator('.heatmap-note');
  await expect(note).toBeVisible({ timeout: 30000 });
  console.log(`The heatmap said it was too large after ${Date.now() - start} ms`);
  await expect(note).toHaveText(/The distance matrix of 10,000 nodes .* is too large to build; the limit is 3,000 nodes\./);
  expect(Date.now() - start).toBeLessThan(15000);
  // Still answering
  expect(await page.evaluate(() => 1 + 1)).toBe(2);
  expect(crashed).toBe(false);
  expect(errors).toEqual([]);
});
