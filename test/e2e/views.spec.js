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

// What each view draws, in its own element, and how many of them the fixture's data
// calls for (#443): a count above zero passes for a view that drew one stray element.
// `nodes` and `components` are the fixture's 310 nodes and 63 disjoint components;
// `min` is for views whose element count depends on the layout (a scrolling table
// draws only the rows in sight).
const content = {
  network: { selector: 'canvas', min: 3 }, // the graph, its overlay and the labels
  table: { selector: '.tabulator-row', min: 20 },
  heatmap: { selector: '.heatmap-svg .cells', min: 1 },
  graph: { selector: '.graph-svg .bar', min: 2 },
  sankey_diagram: { selector: '.sankey-nodes rect', min: 4 },
  crosstab: { selector: '#crosstab-field-x option', min: 3 }, // the table waits for two fields to be chosen
  aggregation: { selector: '.tabulator-row', min: 20 },
  phylogenetic_tree: { selector: 'svg circle', min: ({ nodes }) => nodes }, // a leaf for each node, and the joins
  geo_map: { selector: 'canvas.map-canvas', min: 1 },
  bubbles: { selector: 'svg circle', exact: ({ nodes }) => nodes }, // one for each node
  gantt: { selector: 'svg', min: 1 },
  waterfall: { selector: '.waterfall-clusters .list-group-item', exact: ({ components }) => components },
  cluster_growth: { selector: '.tabulator-row', min: 1 },
  sequences: { selector: '.sequences-panel canvas', min: 2 },
  conflicts: { selector: '.view-message:not([hidden])', exact: () => 1 } // the fixture's files don't disagree
};

for (const [view, { selector, min, exact }] of Object.entries(content)) {
  test(`${view} view`, async () => {
    errors.length = 0;
    await launchView(page, view);
    const item = await page.waitForFunction(view => {
      const item = layout.contentItems.find(i => i.componentType === view);
      return item && item.element;
    }, view);
    const count = () => item.evaluate((el, selector) => el.querySelectorAll(selector).length, selector);
    const stats = await page.evaluate(() => ({ nodes: session.data.nodes.length, components: Number(document.getElementById('numberOfDisjointComponents').textContent) }));
    if (exact) await expect.poll(count, { timeout: 30000 }).toBe(exact(stats));
    else await expect.poll(count, { timeout: 30000 }).toBeGreaterThanOrEqual(typeof min === 'function' ? min(stats) : min);
    // Errors can come a little after the first draw: wait for the view to
    // finish opening, and a few frames more
    await viewsReady(page);
    await frames(page, 3);
    expect(errors).toEqual([]);
    if (view !== 'network') await closeView(page, view);
  });
}
