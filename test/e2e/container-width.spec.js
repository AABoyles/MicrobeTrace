// A view fits its panel's width, not the window's (#489): with a wide window and
// a narrow panel beside another, a view's toolbar wraps inside the panel, its
// labels shorten, and no control is cut off at the panel's edge.
const { test, expect } = require('@playwright/test');
const { watchErrors, loadNetwork, viewsReady } = require('./helpers');

test.describe.configure({ mode: 'serial' });

let page, errors;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage({ viewport: { width: 1400, height: 800 } });
  errors = watchErrors(page);
  await loadNetwork(page);
});
test.afterAll(() => page.close());

// The view in a panel that takes `width` percent of the window, beside another
// view (Golden Layout's sizes are set on its items: MT.loadLayout takes none)
const place = async (view, width) => {
  await page.evaluate(view => MT.loadLayout({ type: 'row', content: [
    { type: 'stack', content: [{ type: view }] },
    { type: 'stack', content: [{ type: view === 'table' ? 'heatmap' : 'table' }] }
  ] }), view);
  await page.waitForFunction(view => layout.contentItems.some(i => i.componentType === view), view);
  await viewsReady(page);
  await page.evaluate(width => {
    const row = layout.rootItem;
    row.contentItems[0].size = width;
    row.contentItems[1].size = 100 - width;
    row.contentItems.forEach(item => { item.sizeUnit = '%'; });
    row.updateSize(true);
  }, width);
};
// The panel's width, and every visible control or toolbar that runs past its edge
const measure = view => page.evaluate(view => {
  const item = layout.contentItems.find(i => i.componentType === view);
  const panel = item.container.element, edge = panel.getBoundingClientRect();
  const out = [];
  panel.querySelectorAll('.view-controls, .view-controls button, .view-controls label, .cluster-changes-controls > *').forEach(element => {
    const box = element.getBoundingClientRect();
    if (box.width && (box.right > edge.right + 1 || box.left < edge.left - 1)) out.push(String(element.className || element.tagName));
  });
  return { width: Math.round(edge.width), out, scrolls: panel.scrollWidth > panel.clientWidth + 1 };
}, view);

for (const view of ['table', 'geo_map', 'heatmap', 'bubbles', 'gantt', 'sequences', 'cluster_changes']) {
  test(`${view} keeps its controls inside a narrow panel in a wide window`, async () => {
    await place(view, 18);
    await expect.poll(async () => (await measure(view)).width).toBeLessThan(300);
    const { out, scrolls } = await measure(view);
    expect(out).toEqual([]);
    expect(scrolls).toBe(false);
    // Every button in its toolbar still has a name
    const names = await page.evaluate(view => {
      const panel = layout.contentItems.find(i => i.componentType === view).container.element;
      return Array.from(panel.querySelectorAll('.view-controls button, .cluster-changes-controls button'))
        .filter(b => b.offsetParent)
        .map(b => b.getAttribute('aria-label') || b.getAttribute('title') || b.textContent.trim());
    }, view);
    for (const name of names) expect(name).not.toBe('');
  });
}

test('a label has its short form in a narrow panel, and its long form in a wide one', async () => {
  const open = () => page.locator('.cluster-changes-open');
  await place('cluster_changes', 18);
  await expect(open()).toHaveText('Session File', { useInnerText: true });
  await place('cluster_changes', 90);
  await expect(open()).toHaveText('Compare with a Session File', { useInnerText: true });
});

test('the panel\'s width, not the window\'s, decides: the same window, two panel widths', async () => {
  const display = () => page.evaluate(() => getComputedStyle(document.querySelector('.lm_content .view-controls')).display);
  await place('geo_map', 90);
  expect(await display()).toBe('block');
  await place('geo_map', 18);
  expect(await display()).toBe('flex');
});

test('no errors', () => {
  expect(errors).toEqual([]);
});
