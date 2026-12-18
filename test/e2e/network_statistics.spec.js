// The Network Statistics view (#572): the summary, degree distribution, node centralities and
// clusters of the visible network, worked out again when the threshold changes; a row selecting
// its node; a measure written to the nodes as a field and taken away again; and the workbook.
const fs = require('fs');
const XLSX = require('@e965/xlsx');
const { test, expect } = require('@playwright/test');
const { watchErrors, loadNetworkFast, launchView, viewsReady, openExport } = require('./helpers');

let page, errors;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await loadNetworkFast(page);
  await launchView(page, 'network_statistics');
  await viewsReady(page);
});
test.afterAll(() => page.close());

const view = () => page.locator('.lm_content:has(.network-statistics-view)');
const summary = label => view().locator('.network-statistics-summary div', { has: page.locator('dt', { hasText: new RegExp('^' + label + '$') }) }).locator('dd');
// The figures of the visible network, as the page counts them
const visible = () => page.evaluate(() => ({
  nodes: session.data.nodes.filter(d => d.visible !== false).length,
  links: session.data.graph.visibleCount
}));
const done = () => expect(view().locator('.network-statistics-status')).toHaveText(/^Exact values for /, { timeout: 30000 });

test('the summary counts the visible network, and the measures arrive from the worker', async () => {
  await done();
  const { nodes, links } = await visible();
  await expect(summary('Nodes')).toHaveText(nodes.toLocaleString('en-US'));
  await expect(summary('Links')).toHaveText(links.toLocaleString('en-US'));
  await expect(summary('Diameter')).toHaveText(/^\d+$/);
  await expect(summary('Average path length')).toHaveText(/^\d/);
  await expect(view().locator('.network-statistics-chart rect').first()).toBeAttached();
  const degreeRows = await view().locator('.network-statistics-degree-table tbody tr').count();
  expect(degreeRows).toBeGreaterThan(1);
  await expect(view().locator('.network-statistics-cluster-table tbody tr').first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('a lower threshold is worked out again', async () => {
  await done();
  const before = (await visible()).links;
  const threshold = await page.evaluate(() => MT.settings.get('link-threshold'));
  try {
    await page.evaluate(t => MT.settings.set('link-threshold', parseFloat(t) / 2), threshold);
    await page.waitForFunction(n => session.data.graph.visibleCount !== n, before);
    const { links } = await visible();
    await expect(summary('Links')).toHaveText(links.toLocaleString('en-US'));
    await done();
  } finally {
    await page.evaluate(t => MT.settings.set('link-threshold', t), threshold);
  }
  await page.waitForFunction(n => session.data.graph.visibleCount === n, before);
  await expect(summary('Links')).toHaveText(before.toLocaleString('en-US'));
});

test('clicking a node\'s row selects the node', async () => {
  await done();
  await page.evaluate(() => { session.data.nodes.forEach(d => { d.selected = false; }); MT.events.emit('node-selection-change'); });
  const row = view().locator('.network-statistics-node-table tbody tr').first();
  const id = await row.locator('td').first().textContent();
  await row.click();
  expect(await page.evaluate(() => session.data.nodes.filter(d => d.selected).map(d => String(d._id)))).toEqual([id]);
  await expect(row).toHaveClass(/mt-table-outlined/);
  await row.click();
  expect(await page.evaluate(() => session.data.nodes.some(d => d.selected))).toBe(false);
});

test('a measure written to the nodes is a field until it is taken away', async () => {
  await done();
  const box = view().getByRole('checkbox', { name: 'Betweenness' });
  await box.check();
  await expect.poll(() => page.evaluate(() => session.data.nodeFields.includes('network_betweenness'))).toBe(true);
  const values = await page.evaluate(() => session.data.nodes.filter(d => d.visible !== false).map(d => d.network_betweenness));
  expect(values.every(v => typeof v === 'number' && v >= 0 && v <= 1)).toBe(true);
  expect(values.some(v => v > 0)).toBe(true);
  expect(await page.evaluate(() => MT.settings.get('network-statistics-fields'))).toEqual(['network_betweenness']);
  await box.uncheck();
  await expect.poll(() => page.evaluate(() => session.data.nodeFields.includes('network_betweenness'))).toBe(false);
  expect(await page.evaluate(() => session.data.nodes.some(d => 'network_betweenness' in d))).toBe(false);
});

test('every section is exported to one workbook, a sheet each', async () => {
  await done();
  const modal = await openExport(page, view(), 'Export every section, one sheet each');
  await modal.locator('[name="export-filename"]').fill('statistics');
  const [download] = await Promise.all([page.waitForEvent('download'), modal.locator('.export-button').click()]);
  expect(download.suggestedFilename()).toBe('statistics.xlsx');
  const book = XLSX.read(fs.readFileSync(await download.path()));
  expect(book.SheetNames).toEqual(['Summary', 'Degrees', 'Nodes', 'Clusters']);
  const nodes = XLSX.utils.sheet_to_json(book.Sheets.Nodes);
  expect(nodes.length).toBe((await visible()).nodes);
  expect(Object.keys(nodes[0])).toEqual(expect.arrayContaining(['ID', 'Degree', 'Betweenness', 'Closeness', 'Eigenvector', 'PageRank']));
});

test('a field written by the view is recomputed when the threshold changes with the view closed (#662)', async () => {
  await done();
  await view().getByRole('checkbox', { name: 'Betweenness' }).check();
  await expect.poll(() => page.evaluate(() => session.data.nodeFields.includes('network_betweenness'))).toBe(true);
  // Close the view
  await page.evaluate(() => self.layout.contentItems.filter(i => i.componentType === 'network_statistics').forEach(i => i.remove()));
  await expect(page.locator('.network-statistics-view')).toHaveCount(0);
  const snapshot = () => page.evaluate(() => session.data.nodes.map(d => d.network_betweenness ?? null));
  const before = await snapshot();
  const threshold = await page.evaluate(() => MT.settings.get('link-threshold'));
  try {
    await page.evaluate(t => MT.settings.set('link-threshold', parseFloat(t) / 3), threshold);
    // What the fields should hold, worked out here from the same network
    await expect.poll(snapshot, { timeout: 30000 }).not.toEqual(before);
    // Wait for the write to settle, then compare with the measure worked out here from the shown network
    await expect.poll(async () => page.evaluate(async () => {
      const { networkFromGraph, networkOfNodes } = await import('/src/network-algorithms.js');
      const { heavyStatistics } = await import('/workers/network-statistics.js');
      const g = session.data.graph, shown = session.data.nodes.filter(d => d.visible !== false);
      const net = networkOfNodes(shown, networkFromGraph(g), d => g.index.get('' + d._id));
      const want = heavyStatistics(net, { sample: 0 }).betweenness;
      return shown.every((d, i) => Math.abs(d.network_betweenness - want[i]) < 1e-7);
    }), { timeout: 30000 }).toBe(true);
  } finally {
    await page.evaluate(t => MT.settings.set('link-threshold', t), threshold);
    await page.evaluate(() => MT.settings.set('network-statistics-fields', []));
  }
});
