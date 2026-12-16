// The aggregation view: one table per variable, adding, changing and removing
// them, redraws and export.
const { test, expect } = require('@playwright/test');
const { watchErrors, loadNetwork, launchView, openExport, tableIn, tablesIn } = require('./helpers');

let page, errors;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await loadNetwork(page);
  await launchView(page, 'aggregation');
});
test.afterAll(() => page.close());

const view = () => page.locator('.lm_content:has(button[title="Export Aggregation data"])').first();
const pane = () => view().locator('.left-pane');
const selectors = () => pane().locator('li select');
// Each table: its first column's title, its rows and its total count
const tables = async () => (await tablesIn(view().locator('.mt-table')))
  .map(t => ({ title: t.columns[0], rows: t.rows.length, total: t.rows.reduce((s, r) => s + r.n, 0) }));
const distinct = field => page.evaluate(field => new Set(session.data.nodes.map(d => d[field])).size, field);

// Each test opens the pane and makes the variables it needs unless an earlier
// one has, so it passes alone (#177). (The pane stays "visible" to Playwright
// while slid out of sight, so the button's active class says if it is open.)
async function ensurePane() {
  const button = view().locator('.view-controls button').first();
  if (!await button.evaluate(b => b.classList.contains('active'))) await button.click();
  await expect(pane()).toBeVisible();
}
async function ensureTwoVariables() {
  await ensurePane();
  if (await selectors().count() < 2) {
    await pane().locator('button', { hasText: 'Add Variable' }).click();
    await expect(selectors()).toHaveCount(2);
    await selectors().nth(1).selectOption('node group');
    await expect.poll(async () => (await tables()).map(t => t.title)).toEqual(['Node Cluster', 'Node Group']);
  }
}

test('opens with node clusters', async () => {
  await expect.poll(async () => (await tables()).length).toBe(1);
  const [t] = await tables();
  expect(t.title).toBe('Node Cluster');
  expect(t.rows).toBe(await distinct('cluster'));
  expect(t.total).toBe(310);
});

test('numbers sort as numbers', async () => {
  // Sorted by cluster: IDs 0, 1, 2 … rather than 0, 1, 10, 11 …
  await view().locator('.mt-table th', { hasText: 'Node Cluster' }).locator('button').first().click();
  const values = (await tableIn(view().locator('.mt-table'))).rows.map(r => r.cluster);
  expect(values.length).toBeGreaterThan(11);
  expect(values.map(Number)).toEqual(values.map(Number).slice().sort((a, b) => a - b));
});

test('a variable can be added and changed', async () => {
  await ensurePane();
  await pane().locator('button', { hasText: 'Add Variable' }).click();
  await expect(selectors()).toHaveCount(2);
  await selectors().nth(1).selectOption('node group');
  await expect.poll(async () => (await tables()).map(t => t.title)).toEqual(['Node Cluster', 'Node Group']);
  expect((await tables())[1].rows).toBe(await distinct('group'));
});

test('removing a variable removes its table', async () => {
  await ensureTwoVariables();
  await pane().locator('li .aggregation-remove').first().click();
  await expect(selectors()).toHaveCount(1);
  await expect.poll(async () => (await tables()).map(t => t.title)).toEqual(['Node Group']);
});

test('link variables count the visible links', async () => {
  await ensurePane();
  await selectors().nth(0).selectOption('link contact');
  await expect.poll(async () => (await tables())[0].total).toBe(299);
  // (The network follows a moment after the change, the tables redrawn then)
  await page.evaluate(() => (el => { el.value = 0.005; el.dispatchEvent(new Event('change', { bubbles: true })); })(document.getElementById('link-threshold')));
  await expect.poll(async () => (await tables())[0]?.total ?? 299).toBeLessThan(299);
  await page.evaluate(() => (el => { el.value = 0.015; el.dispatchEvent(new Event('change', { bubbles: true })); })(document.getElementById('link-threshold')));
  await expect.poll(async () => (await tables())[0]?.total).toBe(299);
});

for (const [filetype, filename] of [['csv.zip', 'aggregation-test.zip'], ['xlsx', 'aggregation-test.xlsx']]) {
  test(`exports ${filetype}`, async () => {
    const modal = await openExport(page, view(), 'Export Aggregation data');
    await modal.getByPlaceholder('Filename').fill('aggregation-test');
    await modal.locator('select').selectOption(filetype);
    const [download] = await Promise.all([page.waitForEvent('download'), modal.locator('button', { hasText: 'Export' }).click()]);
    expect(download.suggestedFilename()).toBe(filename);
    await expect(modal).toBeHidden();
    expect(errors).toEqual([]);
  });
}

// Each table is framed, as the crosstab is, the frame ending under its last row (#553)
test('each table is framed, the frame ending under its last row', async () => {
  // (Two tables, whichever variables they count)
  await ensurePane();
  if (await selectors().count() < 2) await pane().locator('button', { hasText: 'Add Variable' }).click();
  await expect.poll(async () => (await tables()).length).toBeGreaterThanOrEqual(2);
  const frames = await view().locator('.aggregation-tables > .mt-table').evaluateAll(els => els.map(el => ({
    border: getComputedStyle(el).borderBottomWidth,
    gap: el.getBoundingClientRect().bottom - el.querySelector('table').getBoundingClientRect().bottom
  })));
  for (const frame of frames) {
    expect(frame.border).toBe('1px');
    expect(frame.gap).toBeLessThan(3);
  }
  expect(errors).toEqual([]);
});

test('the view has a scrollbar only when its tables are taller than it', async () => {
  await expect(view()).toHaveCSS('overflow-y', 'auto');
  // One small table fits, so there's nothing to scroll
  await ensurePane();
  await selectors().first().selectOption('node group');
  while (await selectors().count() > 1) await pane().locator('li .aggregation-remove').last().click();
  await expect.poll(async () => (await tables()).length).toBe(1);
  await expect.poll(() => view().evaluate(el => el.scrollHeight <= el.clientHeight)).toBe(true);
  expect(errors).toEqual([]);
});

// A column moved in one table, by the keys here, moves in every table, and stays as they redraw
test('a column moved in one table moves in them all', async () => {
  await ensurePane();
  if (await selectors().count() < 2) await pane().locator('button', { hasText: 'Add Variable' }).click();
  await expect.poll(async () => (await tables()).length).toBeGreaterThanOrEqual(2);
  const headings = () => view().locator('.aggregation-tables .mt-table').evaluateAll(els => els.map(el => Array.from(el.querySelectorAll('thead th'), th => th.textContent.replace(/^(Node|Link|Cluster) .*/, 'value').replace(/^Number of .*/, 'n'))));
  await expect.poll(headings).toEqual([['value', 'n', 'Percentage'], ['value', 'n', 'Percentage']]);
  await view().locator('.aggregation-tables').first().locator('th button', { hasText: /^Number of/ }).focus();
  await page.keyboard.press('Alt+ArrowLeft');
  await expect.poll(headings).toEqual([['n', 'value', 'Percentage'], ['n', 'value', 'Percentage']]);
  // A new variable's table, and a redraw, keep the order
  await selectors().nth(1).selectOption('node group');
  await expect.poll(headings).toEqual([['n', 'value', 'Percentage'], ['n', 'value', 'Percentage']]);
  await view().locator('.aggregation-tables').first().locator('th button', { hasText: /^Number of/ }).focus();
  await page.keyboard.press('Alt+ArrowRight');
  await expect.poll(headings).toEqual([['value', 'n', 'Percentage'], ['value', 'n', 'Percentage']]);
  expect(errors).toEqual([]);
});
