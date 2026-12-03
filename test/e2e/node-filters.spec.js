// Settings > Filtering > Filter Nodes (#456): rules on node values hide the
// nodes that fail them in the Network, the Table and its export, as chips
// with counts, and compose with the timeline and the minimum cluster size.
const fs = require('fs');
const { test, expect } = require('@playwright/test');
const { watchErrors, loadNetwork, launchView, openExport, waitForModal, webmcp } = require('./helpers');

let page, errors, tools;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await loadNetwork(page, { webmcp: true });
  await launchView(page, 'table');
  tools = webmcp(page);
});
test.afterAll(() => page.close());

const settings = () => page.locator('#global-settings-modal');
const chips = () => page.locator('#node-filter-chips li');
const counts = () => page.evaluate(() => ({
  visible: session.data.nodes.filter(d => d.visible).length,
  statistics: document.getElementById('numberOfNodes').textContent
}));
// How many nodes pass a test, counted here (the page's CSP has no eval)
const where = async test => (await page.evaluate(() => session.data.nodes.map(d => ({ state: d.state, date: d.date, lat: d.lat })))).filter(test).length;
const tableRows = () => page.locator('.lm_content:has(button[title="Export table data"]) .tabulator').first().evaluate(el => {
  const all = Tabulator.findTable(el);
  return all[all.length - 1].getDataCount();
});

// What the network draws, once it is the front tab (the Table shares its panel)
async function inNetwork(n) {
  await tools.call('focus_view', { view: 'network' });
  await expect.poll(() => page.evaluate(() => session.network.nodes.length)).toBe(n);
}

// The rule most tests start from, set through the tool so a test doesn't
// depend on an earlier one's chips (#177)
const georgiaOnly = () => tools.call('set_node_filters', { rules: [{ field: 'state', op: 'equals', value: 'Georgia' }], match: 'all' });

async function openFiltering() {
  if (!(await settings().isVisible())) {
    await page.evaluate(() => bootstrap.Modal.getOrCreateInstance(document.getElementById('global-settings-modal')).show());
    await waitForModal(page, '#global-settings-modal');
  }
  await page.locator('#filtering-tab').click();
}

test('a rule added in Settings hides the nodes that fail it in the Network and the Table, as a chip with its count', async () => {
  const total = await where(() => true);
  const georgia = await page.evaluate(() => session.data.nodes.filter(d => d.state === 'Georgia').length);
  expect(georgia).toBeGreaterThan(0);
  expect(georgia).toBeLessThan(total);
  await openFiltering();
  await expect(page.locator('#node-filter-summary')).toHaveText('No filters: every node is shown.');
  await page.locator('#node-filter-field').selectOption('state');
  await page.locator('#node-filter-op').selectOption('equals');
  await page.getByLabel('Value', { exact: true }).fill('Georgia');
  await page.getByRole('button', { name: 'Add Filter' }).click();

  await expect(chips()).toHaveCount(1);
  await expect(chips().first()).toContainText('state is "Georgia"');
  await expect(chips().first()).toContainText(`removes ${(total - georgia).toLocaleString()}`);
  await expect(page.locator('#node-filter-summary')).toHaveText(`The filters keep ${georgia.toLocaleString()} of ${total.toLocaleString()} nodes.`);
  await expect.poll(counts).toEqual({ visible: georgia, statistics: georgia.toLocaleString() });
  await expect.poll(tableRows).toBe(georgia);
  await inNetwork(georgia);
  await tools.call('focus_view', { view: 'table' });
  // The data is unchanged: the filter is a setting
  expect(await where(() => true)).toBe(total);
  expect(await page.evaluate(() => MT.settings.get('node-filters'))).toEqual({ match: 'all', rules: [{ field: 'state', op: 'equals', value: 'Georgia' }] });
  // Links to hidden nodes are hidden with them
  const stray = await page.evaluate(() => {
    const kept = new Set(session.data.nodes.filter(d => d.state === 'Georgia').map(d => '' + d._id));
    return MT.getVisibleLinks().filter(l => !kept.has('' + l.source) || !kept.has('' + l.target)).length;
  });
  expect(stray).toBe(0);
});

test('the Table exports only the nodes the filters keep', async () => {
  await georgiaOnly();
  await tools.call('focus_view', { view: 'table' });
  await page.keyboard.press('Escape');
  const georgia = await where(d => d.state === 'Georgia');
  const view = page.locator('.lm_content:has(button[title="Export table data"])').first();
  const modal = await openExport(page, view, 'Export table data');
  await modal.getByPlaceholder('Filename').fill('filtered');
  const [download] = await Promise.all([page.waitForEvent('download'), modal.locator('button', { hasText: 'Export' }).click()]);
  const lines = fs.readFileSync(await download.path(), 'utf8').trim().split(/\r?\n/);
  expect(lines.length - 1).toBe(georgia);
  expect(lines.slice(1).every(line => line.includes('Georgia'))).toBe(true);
});

test('a second rule, Pass Any, and removing a chip', async () => {
  await georgiaOnly();
  await openFiltering();
  await page.locator('#node-filter-field').selectOption('state');
  await page.locator('#node-filter-op').selectOption('one-of');
  await page.getByLabel('Values, one per line').fill('Texas\nNowhere');
  await page.getByRole('button', { name: 'Add Filter' }).click();
  await expect(chips()).toHaveCount(2);
  // Georgia and Texas at once: none, with Pass All
  await expect.poll(counts).toMatchObject({ visible: 0 });
  await page.locator('label', { hasText: 'Pass Any' }).click();
  const either = await where(d => d.state === 'Georgia' || d.state === 'Texas');
  await expect.poll(counts).toMatchObject({ visible: either });
  await expect(chips().nth(1)).toContainText('keeps');
  await page.getByRole('button', { name: 'Remove filter: state is "Georgia"' }).click();
  await expect(chips()).toHaveCount(1);
  await expect.poll(counts).toMatchObject({ visible: await where(d => d.state === 'Texas') });
  await page.getByRole('button', { name: 'Clear Filters' }).click();
  await expect(chips()).toHaveCount(0);
  await expect.poll(counts).toMatchObject({ visible: await where(() => true) });
});

test('a range and a date rule, read from the inputs they take', async () => {
  await openFiltering();
  await page.locator('#node-filter-field').selectOption('lat');
  await page.locator('#node-filter-op').selectOption('range');
  await expect(page.getByLabel('Value', { exact: true })).toBeHidden();
  await page.locator('#node-filter-min').fill('31');
  await page.locator('#node-filter-max').fill('33');
  await page.getByRole('button', { name: 'Add Filter' }).click();
  await expect(chips().first()).toContainText('lat from 31 to 33');
  await expect.poll(counts).toMatchObject({ visible: await where(d => +d.lat >= 31 && +d.lat <= 33) });
  await page.getByRole('button', { name: 'Clear Filters' }).click();

  await page.locator('#node-filter-field').selectOption('date');
  await page.locator('#node-filter-op').selectOption('after');
  await page.getByLabel('Value', { exact: true }).fill('2020-02-01');
  await page.getByRole('button', { name: 'Add Filter' }).click();
  await expect(chips().first()).toContainText('date on or after 2020-02-01');
  await expect.poll(counts).toMatchObject({ visible: await where(d => d.date >= '2020-02-01') });
  await page.getByRole('button', { name: 'Clear Filters' }).click();
  await page.keyboard.press('Escape');
});

test('filters compose with the timeline: a node is shown when both show it', async () => {
  const { call } = tools;
  await call('set_node_filters', { rules: [{ field: 'state', op: 'equals', value: 'Georgia' }] });
  await call('set_timeline', { variable: 'date' });
  await call('set_timeline', { date: '2020-02-15' });
  const both = await where(d => d.state === 'Georgia' && (!d.date || d.date <= '2020-02-15'));
  expect(both).toBeGreaterThan(0);
  await expect.poll(counts).toMatchObject({ visible: both });
  await inNetwork(both);
  // Clearing the filters leaves the timeline's nodes
  await call('clear_node_filters');
  await expect.poll(counts).toMatchObject({ visible: await where(d => (!d.date || d.date <= '2020-02-15')) });
  // and the filters stay when the timeline goes
  await call('set_node_filters', { rules: [{ field: 'state', op: 'equals', value: 'Georgia' }] });
  await call('clear_timeline');
  await expect.poll(counts).toMatchObject({ visible: await where(d => d.state === 'Georgia') });
});

test('filters compose with the minimum cluster size, and Show All Hidden clears both', async () => {
  await georgiaOnly();
  const { call } = tools;
  await call('set_cluster_minimum_size', { size: 3 });
  const both = await page.evaluate(() => session.data.nodes.filter(d => d.state === 'Georgia' && session.data.clusters[d.cluster].nodes >= 3).length);
  await expect.poll(counts).toMatchObject({ visible: both });
  await call('reveal_all');
  expect(await page.evaluate(() => MT.settings.get('node-filters').rules)).toEqual([]);
  await expect.poll(counts).toMatchObject({ visible: await where(() => true) });
});

test('WebMCP sets, adds to and clears the filters, with counts, and refuses broken rules', async () => {
  const { call, fails } = tools;
  let r = await call('set_node_filters', { rules: [{ field: 'state', op: 'contains', value: 'georg' }] });
  const georgia = await where(d => /georg/i.test(d.state));
  expect(r.filters.kept).toBe(georgia);
  expect(r.filters.rules[0]).toMatchObject({ field: 'state', op: 'contains', description: 'state contains "georg"', matches: georgia });
  r = await call('set_node_filters', { rules: [{ field: 'state', op: 'equals', value: 'Texas' }], match: 'any', mode: 'add' });
  expect(r.filters.rules).toHaveLength(2);
  expect(r.counts.nodes.visible).toBe(await where(d => /georg/i.test(d.state) || d.state === 'Texas'));
  const state = await call('get_filter_state', { bins: 0 });
  expect(state.nodeFilters.match).toBe('any');
  expect(await fails('set_node_filters', { rules: [{ field: 'nonsense', op: 'equals', value: 'x' }] })).toMatch(/Unknown node field/);
  expect(await fails('set_node_filters', { rules: [{ field: 'state', op: 'range' }] })).toMatch(/not a complete rule/);
  expect(await fails('set_node_filters', { rules: [{ field: 'date', op: 'before', value: 'whenever' }] })).toMatch(/not a complete rule/);
  r = await call('clear_node_filters');
  expect(r.filters.rules).toEqual([]);
  expect(r.counts.nodes.visible).toBe(await where(() => true));
});

test('a value is shown in its chip as text', async () => {
  await tools.call('set_node_filters', { rules: [{ field: 'state', op: 'equals', value: '<img src=x id=pwned>' }] });
  await openFiltering();
  await expect(chips().first()).toContainText('state is "<img src=x id=pwned>"');
  expect(await page.locator('#pwned').count()).toBe(0);
  await page.getByRole('button', { name: 'Clear Filters' }).click();
  await page.keyboard.press('Escape');
  expect(errors).toEqual([]);
});
