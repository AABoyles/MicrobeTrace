// The waterfall view: clusters, their nodes, a node's links, and redraws.
const { test, expect } = require('@playwright/test');
const { watchErrors, loadNetworkFast, launchView } = require('./helpers');

let page, errors;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await loadNetworkFast(page);
  await launchView(page, 'waterfall');
});
test.afterAll(() => page.close());

const view = () => page.locator('.lm_content:has(h2:has-text("Clusters"))').first();
const column = n => view().locator('.list-group').nth(n).locator('.list-group-item');
// The visible clusters of more than one node
const clusters = () => page.evaluate(() => session.data.clusters.filter(c => c.visible && c.nodes > 1));

// Each test picks what it needs unless an earlier one already has, so it passes
// alone (#177)
async function chooseCluster() {
  if (await column(1).count() === 0) await column(0).first().click();
  await expect(column(1).first()).toBeVisible();
}
async function chooseNode() {
  await chooseCluster();
  if (await column(2).count() === 0) await column(1).first().click();
  await expect(column(2).first()).toBeVisible();
}

test('lists the clusters of more than one node', async () => {
  const expected = await clusters();
  await expect(column(0)).toHaveCount(expected.length);
  await expect(column(1)).toHaveCount(0);
});

test('choosing a cluster lists its nodes, and their details', async () => {
  const [first] = await clusters();
  await column(0).first().click();
  await expect(column(0).first()).toHaveClass(/active/);
  await expect(column(0).first()).toContainText('Links: ' + first.links);
  await expect(column(1)).toHaveCount(first.nodes);
});

test("choosing a node lists its links", async () => {
  await chooseCluster();
  await column(1).first().click();
  const id = (await column(1).first().locator('span').first().textContent()).trim();
  const links = await page.evaluate(id => MT.getVisibleNeighbors(id).length, id);
  await expect(column(2)).toHaveCount(links);
  // (The link color table floats over this column)
  await column(2).first().dispatchEvent('click');
  await expect(column(2).first()).toHaveClass(/active/);
});

test('choosing a node again closes its links', async () => {
  await chooseNode();
  await column(1).first().click();
  await expect(column(2)).toHaveCount(0);
  await column(0).first().click();
  await expect(column(1)).toHaveCount(0);
});

test('redraws when the visible links change', async () => {
  const before = (await clusters()).length;
  await page.evaluate(() => (el => { el.value = 0.005; el.dispatchEvent(new Event('change', { bubbles: true })); })(document.getElementById('link-threshold')));
  await expect.poll(async () => (await clusters()).length).not.toBe(before);
  await expect(column(0)).toHaveCount((await clusters()).length);
  await page.evaluate(() => (el => { el.value = 0.015; el.dispatchEvent(new Event('change', { bubbles: true })); })(document.getElementById('link-threshold')));
  await expect(column(0)).toHaveCount(before);
});

test('follows the background color', async () => {
  await page.evaluate(() => { session.style.widgets['background-color'] = '#ff0000'; MT.events.emit('background-color-change'); });
  await expect(view().locator('.container-fluid')).toHaveCSS('background-color', 'rgb(255, 0, 0)');
  await page.evaluate(() => { session.style.widgets['background-color'] = '#ffffff'; MT.events.emit('background-color-change'); });
  expect(errors).toEqual([]);
});

// The lists look like the Table and Aggregation views' tables (#553): framed, headed and set in
// the color legends' type, and the chosen item tinted rather than filled
test('the lists look like the app’s tables', async () => {
  await page.evaluate(() => { MT.settings.set('node-color-variable', 'cluster'); MT.settings.set('node-color-table-show', true); });
  const font = el => { const s = getComputedStyle(el); return { size: s.fontSize, weight: s.fontWeight, color: s.color }; };
  const legend = page.locator('#node-color-table');
  await expect(legend.locator('tbody td').first()).toBeAttached();
  const value = await legend.locator('tbody td:not(.legend-mark)').first().evaluate(font);
  const heading = await legend.locator('th').first().evaluate(font);
  const list = view().locator('.waterfall-list').first();
  await expect(list).toHaveCSS('border-top-width', '1px');
  expect(await list.locator('h2').evaluate(font)).toEqual(heading);
  const item = column(0).first();
  const itemFont = await item.evaluate(font);
  expect([itemFont.size, itemFont.weight]).toEqual([value.size, value.weight]);
  // Chosen, an item keeps its text color, on a tint
  await chooseCluster();
  await expect(column(0).first()).toHaveClass(/active/);
  const chosen = await column(0).first().evaluate(el => ({ color: getComputedStyle(el).color, background: getComputedStyle(el).backgroundColor }));
  expect(chosen.color).toBe(itemFont.color);
  expect(chosen.background).toMatch(/color\(srgb|rgba/);
  expect(errors).toEqual([]);
});
