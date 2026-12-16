// Views that show loaded data redraw when it is written outside a load, through MT.session
// (what a WebMCP edit does) (#435).
const { test, expect } = require('@playwright/test');
const { watchErrors, loadNetwork, launchView, tableIn } = require('./helpers');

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
const aggView = () => page.locator('.lm_content:has(button[title="Export aggregation data"])').first();
const tableRows = async () => (await tableIn(tableView().locator('.mt-table'))).rows.length;
// (Every count in the aggregation, whatever its variables)
const aggTotal = async () => (await tableIn(aggView().locator('.mt-table'))).rows.reduce((s, r) => s + Object.entries(r).reduce((t, [k, v]) => t + (k === 'col' ? 0 : +v || 0), 0), 0);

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
  // (A checkbox for it in the settings pane)
  await expect.poll(() => tableView().locator('.table-columns label').allTextContents()).toContain('Added Field');
  expect(errors).toEqual([]);
});
