// Loads the fixture network once, then opens every view and checks it draws
// something without new errors.
const { test, expect } = require('@playwright/test');
const { watchErrors, loadNetwork, launchView, closeView, viewsReady, frames } = require('./helpers');

test.describe.configure({ mode: 'serial' });

let page, errors;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await loadNetwork(page);
});
test.afterAll(() => page.close());

test('network statistics', async () => {
  const stats = await page.evaluate(() => ['numberOfNodes', 'numberOfVisibleLinks', 'numberOfSingletonNodes', 'numberOfDisjointComponents'].map(id => document.getElementById(id).textContent));
  expect(stats).toEqual(['310', '299', '85', '63']);
  expect(errors).toEqual([]);
});

// What each view draws, in its own element
const content = {
  network: 'canvas',
  table: '.tabulator-row',
  heatmap: '.heatmap-svg .cells',
  graph: '.graph-svg .bar',
  sankey_diagram: '.sankey-nodes rect',
  crosstab: '#crosstab-field-x option', // the table waits for two fields to be chosen
  aggregation: '.tabulator-row',
  phylogenetic_tree: 'svg circle',
  geo_map: 'canvas.map-canvas',
  bubbles: 'svg circle',
  gantt: 'svg',
  waterfall: '.waterfall-clusters .list-group-item',
  sequences: '.sequences-panel canvas',
  conflicts: '.view-message:not([hidden])' // the fixture's files don't disagree
};

for (const [view, selector] of Object.entries(content)) {
  test(`${view} view`, async () => {
    errors.length = 0;
    await launchView(page, view);
    const item = await page.waitForFunction(view => {
      const item = layout.contentItems.find(i => i.componentType === view);
      return item && item.element;
    }, view);
    await expect.poll(() => item.evaluate((el, selector) => el.querySelectorAll(selector).length, selector), { timeout: 30000 }).toBeGreaterThan(0);
    // Errors can come a little after the first draw: wait for the view to
    // finish opening, and a few frames more
    await viewsReady(page);
    await frames(page, 3);
    expect(errors).toEqual([]);
    if (view !== 'network') await closeView(page, view);
  });
}
