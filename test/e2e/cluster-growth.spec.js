// The Cluster Growth view (#455): a row for each cluster of two or more visible nodes, flags
// from the user's own criteria (and saying so), undated nodes reported, row clicks selecting
// the cluster, and export.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const { watchErrors, loadNetwork, launchView, openExport } = require('./helpers');

let page, errors;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await loadNetwork(page);
  await launchView(page, 'cluster_growth');
});
test.afterAll(() => page.close());

const view = () => page.locator('.lm_content:has(.cluster-growth)').first();
const rows = () => view().locator('.mt-table tbody tr');
const set = (key, value) => page.evaluate(([key, value]) => MT.settings.set(key, value), [key, value]);
// The figures as the computation gives them, for the settings the view has
const expected = () => page.evaluate(async () => {
  const { computeClusterGrowth } = await import('/src/cluster-growth.js');
  const w = session.style.widgets;
  return computeClusterGrowth(MT.getVisibleNodes(), {
    field: 'date', reference: w['cluster-growth-reference'], referenceDate: w['cluster-growth-reference-date'],
    windows: [w['cluster-growth-short'], w['cluster-growth-long']], flagWindow: w['cluster-growth-flag-window'] === 'long' ? 1 : 0,
    minRecent: w['cluster-growth-min-recent'], minGrowth: w['cluster-growth-min-growth']
  });
});

test('lists each cluster of two or more nodes, and says the flags are the user’s own', async () => {
  const out = await expected();
  expect(out.clusters).toBeGreaterThan(0);
  await expect(view().locator('.cluster-growth-summary')).toContainText(`${out.clusters} clusters, `);
  await expect(rows().first()).toBeVisible();
  await expect(view().locator('.cluster-growth-summary')).toContainText(`Measured back from ${out.reference}`);
  await expect(view().locator('.cluster-growth')).toContainText('not an official');
  await expect(view().getByRole('columnheader', { name: 'Meets your criteria' })).toBeVisible();
  await expect(view().getByRole('columnheader', { name: /Members in the last 12 months to / })).toBeVisible();
  await expect(view().getByRole('columnheader', { name: /Members in the last 36 months to / })).toBeVisible();
});

// Its table has the color legends' type, and a frame, as the Table and Aggregation views' do (#553)
test('the table is set in the color legends’ type, in a frame', async () => {
  // (Polled: a table may be drawn again as its view opens)
  const table = view().locator('.cluster-growth-grid > .mt-table');
  await expect(table.locator('tbody td').first()).toBeVisible();
  await expect.poll(async () => table.evaluate(el => {
    const cell = getComputedStyle(el.querySelector('tbody td')), head = getComputedStyle(el.querySelector('thead th'));
    return [cell.fontSize, cell.fontWeight, head.fontSize, head.fontWeight, getComputedStyle(el).borderTopWidth];
  })).toEqual(['13px', '400', '11.5px', '500', '1px']);
  expect(errors).toEqual([]);
});

test('reports the nodes without a date', async () => {
  const out = await expected();
  const summary = view().locator('.cluster-growth-summary');
  if (out.undatedNodes) await expect(summary).toContainText('no date');
  else await expect(summary).not.toContainText('no date in');
});

test('changing the criteria changes the flags and the windows', async () => {
  await set('cluster-growth-min-recent', 1);
  const loose = await expected();
  await expect(view().locator('.cluster-growth-summary')).toContainText(`${loose.flagged} meeting your criteria`);
  await set('cluster-growth-min-recent', 1000);
  await expect(view().locator('.cluster-growth-summary')).toContainText('0 meeting your criteria');
  await set('cluster-growth-short', 6);
  await expect(view().getByRole('columnheader', { name: /Members in the last 6 months to / })).toBeVisible();
  await set('cluster-growth-short', 12);
  await set('cluster-growth-min-recent', 3);
});

test('a chosen reference date moves the measurement', async () => {
  await set('cluster-growth-reference', 'date');
  await set('cluster-growth-reference-date', '2020-06-30');
  await expect(view().locator('.cluster-growth-summary')).toContainText('Measured back from 2020-06-30');
  await set('cluster-growth-reference', 'latest');
});

test('clicking a row selects the cluster’s nodes', async () => {
  const first = rows().first();
  const id = Number(await first.locator('td[data-field="cluster"]').textContent());
  await first.click();
  const selected = await page.evaluate(() => session.data.nodes.filter(d => d.selected).map(d => d.cluster));
  expect(selected.length).toBeGreaterThan(1);
  expect(new Set(selected)).toEqual(new Set([id]));
  await first.click();
  expect(await page.evaluate(() => session.data.nodes.filter(d => d.selected).length)).toBe(0);
});

test('exports CSV with the criteria in the headings', async () => {
  const modal = await openExport(page, view(), 'Export the cluster growth table');
  await modal.getByPlaceholder('Filename').fill('growth-test');
  const [download] = await Promise.all([page.waitForEvent('download'), modal.locator('button', { hasText: 'Export' }).click()]);
  expect(download.suggestedFilename()).toBe('growth-test.csv');
  const text = fs.readFileSync(await download.path(), 'utf8');
  expect(text.split('\n')[0]).toContain('Meets your criteria');
  expect(text.split('\n')[0]).toMatch(/Members in the last 12 months to \d{4}-\d{2}-\d{2}/);
});

test('the WebMCP tool gives the same figures', async () => {
  const out = await expected();
  const rowsGiven = await page.evaluate(async () => {
    const tool = (await import('/src/webmcp/query/get-cluster-growth.js')).default;
    const result = await tool.execute({ limit: 1000 });
    return { clusters: result.clusters, total: result.clusterGrowth.total, note: result.note };
  });
  expect(rowsGiven.clusters).toBe(out.clusters);
  expect(rowsGiven.total).toBe(out.clusters);
  expect(rowsGiven.note).toContain('not an official');
  expect(errors).toEqual([]);
});
