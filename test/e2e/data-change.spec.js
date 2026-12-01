// Views that show loaded data redraw when it is written outside a load, through MT.session
// (what a WebMCP edit does) (#435).
const { test, expect } = require('@playwright/test');
const { watchErrors, loadNetwork, launchView } = require('./helpers');

test.describe.configure({ mode: 'serial' });

let page, errors;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await loadNetwork(page);
  await launchView(page, 'table');
  await launchView(page, 'aggregation');
});
test.afterAll(() => page.close());

const tableView = () => page.locator('.lm_content:has(button[title="Export table data"])').first();
const aggView = () => page.locator('.lm_content:has(button[title="Export Aggregation data"])').first();
const tableRows = () => tableView().locator('.tabulator').evaluate(el => {
  const all = Tabulator.findTable(el);
  return all[all.length - 1].getDataCount();
});
const aggTotal = () => aggView().locator('.tabulator').first().evaluate(el => {
  const all = Tabulator.findTable(el), t = all[all.length - 1];
  return t.getData().reduce((s, r) => s + r.n, 0);
});

test('the table and aggregation follow nodes added through MT.session', async () => {
  await expect.poll(tableRows).toBe(310);
  await expect.poll(aggTotal).toBe(310);
  await page.evaluate(() => {
    MT.session.addNodes([{ _id: 'added-by-test-1' }, { _id: 'added-by-test-2' }]);
  });
  await expect.poll(tableRows).toBe(312);
  await expect.poll(aggTotal).toBe(312);
});

test('the table offers a field added through MT.session', async () => {
  await page.evaluate(() => MT.session.addNodeField('added_field'));
  // (The picker's own list of columns, whichever widget draws it)
  await expect.poll(() => tableView().locator('.table-columns option').allTextContents()).toContain('Added Field');
  expect(errors).toEqual([]);
});
