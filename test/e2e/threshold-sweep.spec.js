// The threshold sweep in Settings > Link Filtering (#452): its table and chart over the default
// range, agreeing with the network at the current threshold, the current threshold marked,
// a click on the table or the chart setting it, the range changed, pruning respected, and
// the table exported as CSV.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const { watchErrors, loadNetwork, waitForModal } = require('./helpers');

let page, errors;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await loadNetwork(page);
  await page.click('#settings-tab');
  await waitForModal(page, '#global-settings-modal');
  await page.locator('#link-filtering-tab').click();
  // Open the sweep here, so every test finds it open (a click on its summary in a test would
  // close it again) and can run alone
  await sweep().locator('summary').click();
  await expect(rows()).toHaveCount(61);
});
test.afterAll(() => page.close());

const sweep = () => page.locator('#threshold-sweep');
const rows = () => sweep().locator('tbody tr');
const get = key => page.evaluate(key => MT.settings.get(key), key);
const row = threshold => sweep().locator(`tbody tr[data-threshold="${threshold}"]`);
const cells = threshold => row(threshold).locator('td').allTextContents().then(t => t.map(s => Number(s.replace(/,/g, ''))));
// What the network shows now: its visible links and its clusters of two or more nodes
const network = () => page.evaluate(() => ({
  links: session.data.graph.visibleCount,
  clusters: session.data.clusters.filter(c => c.nodes > 1).length,
  largest: Math.max(...session.data.clusters.map(c => c.nodes)),
  singletons: session.data.clusters.filter(c => c.nodes === 1).length
}));
const settled = threshold => page.waitForFunction(t => Number(MT.settings.get('link-threshold')) === t &&
  session.data.clusters.length > 0, threshold);

test('opening it sweeps 0 to 0.03 for TN93, and agrees with the network at the threshold', async () => {
  await expect(rows()).toHaveCount(61);
  await expect(sweep().locator('#threshold-sweep-to')).toHaveAttribute('placeholder', '0.03');
  await expect(sweep().locator('#threshold-sweep-step')).toHaveAttribute('placeholder', '0.0005');
  await expect(row(0.015)).toHaveAttribute('aria-current', 'true');
  await expect(sweep().locator('tr[aria-current]')).toHaveCount(1);
  const [, links, clusters, largest, singletons] = await cells(0.015);
  expect({ links, clusters, largest, singletons }).toEqual(await network());
  await expect(page.locator('#threshold-sweep-status')).toContainText('filtered on tn93');
  await expect(sweep().locator('#threshold-sweep-chart path.sweep-line')).toHaveCount(3);
  // Links only grow with the threshold
  const all = await rows().evaluateAll(trs => trs.map(tr => Number(tr.cells[1].textContent.replace(/,/g, ''))));
  expect(all.every((v, i) => i === 0 || v >= all[i - 1])).toBe(true);
  expect(errors).toEqual([]);
});

test('a threshold in the table sets the link threshold, and the network follows', async () => {
  await row(0.01).getByRole('button', { name: 'Use link threshold 0.01' }).click();
  expect(await get('link-threshold')).toBe(0.01);
  await expect(row(0.01)).toHaveAttribute('aria-current', 'true');
  await expect(row(0.015)).not.toHaveAttribute('aria-current', 'true');
  const [, links, clusters] = await cells(0.01);
  await expect.poll(async () => { const n = await network(); return [n.links, n.clusters]; }).toEqual([links, clusters]);
});

test('a click on the chart sets the threshold to the nearest swept one', async () => {
  const chart = sweep().locator('#threshold-sweep-chart');
  const box = await chart.boundingBox();
  // The plot starts after its axis (44 of 560 wide): click a quarter of the way along it
  const left = box.width * 44 / 560, right = box.width * (560 - 8) / 560;
  await page.mouse.click(box.x + left + (right - left) * 0.25, box.y + box.height / 2);
  await expect.poll(() => get('link-threshold')).not.toBe(0.01);
  const t = await get('link-threshold');
  expect(t).toBeGreaterThan(0.006);
  expect(t).toBeLessThan(0.009);
  expect(Math.round(t / 0.0005) * 0.0005).toBeCloseTo(t, 10);
  await expect(row(t)).toHaveAttribute('aria-current', 'true');
  await settled(t);
});

// Sweeps 0 to 0.02 in steps of 0.005, as the test of a new range and the export of the table do
async function sweepCoarsely() {
  const to = sweep().locator('#threshold-sweep-to'), step = sweep().locator('#threshold-sweep-step');
  await to.fill('0.02');
  await to.press('Enter');
  await step.fill('0.005');
  await step.press('Enter');
  await expect(rows()).toHaveCount(5);
  await expect(sweep().locator('tbody tr td:first-child')).toHaveText(['0', '0.005', '0.01', '0.015', '0.02']);
}

test('a new range sweeps again', async () => {
  await sweepCoarsely();
});

test('pruning is respected: with MST the sweep counts the links the network keeps', async () => {
  await page.evaluate(() => MT.settings.set('link-threshold', 0.015));
  await page.locator('label', { has: page.locator('input[data-setting="link-prune"][value="mst"]') }).click();
  await expect(page.locator('#threshold-sweep-status')).toContainText('pruned (MST)');
  await expect.poll(async () => {
    const n = await network();
    const [, links, clusters] = await cells(0.015);
    return links === n.links && clusters === n.clusters;
  }, { timeout: 20000 }).toBe(true);
  await page.locator('label', { has: page.locator('input[data-setting="link-prune"][value="none"]') }).click();
  await expect(page.locator('#threshold-sweep-status')).not.toContainText('pruned');
});

test('Export CSV saves the table', async () => {
  await sweepCoarsely();
  const [download] = await Promise.all([page.waitForEvent('download'), sweep().locator('#threshold-sweep-export').click()]);
  expect(download.suggestedFilename()).toBe('threshold_sweep.csv');
  const lines = fs.readFileSync(await download.path(), 'utf8').trim().split(/\r?\n/);
  expect(lines[0]).toBe('threshold,links,clusters,largest_cluster,singletons');
  expect(lines.map(l => l.split(',')[0]).slice(1)).toEqual(['0', '0.005', '0.01', '0.015', '0.02']);
  expect(errors).toEqual([]);
});
