// The crosstab view: choosing its variables, pivoting, datasets, redraws and
// export.
const { test, expect } = require('@playwright/test');
const { watchErrors, loadNetwork, launchView, openExport, tableIn } = require('./helpers');

let page, errors;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await loadNetwork(page);
  await launchView(page, 'crosstab');
});
test.afterAll(() => page.close());

const view = () => page.locator('.lm_content:has(button[title="Export crosstab data"])').first();
const pane = () => view().locator('.left-pane');
const fieldX = () => pane().locator('select').nth(0), fieldY = () => pane().locator('select').nth(1);
// The crosstab: its column titles, its first column, and the total count
const table = async () => {
  const t = await tableIn(view().locator('.mt-table'));
  const fields = t.fields.slice(1);
  return {
    columns: t.columns.slice(1),
    rows: t.rows.map(r => r.col + ''),
    total: t.rows.reduce((sum, r) => sum + fields.reduce((s, f) => s + (+r[f] || 0), 0), 0)
  };
};
// Opens the settings if they are closed, which is how the view starts. The tests after the first
// need them and don't rely on an earlier test having opened them (#177).
const openPane = async () => {
  if (!(await pane().isVisible())) await view().locator('.settings-toggle').click();
  await expect(pane()).toBeVisible();
};
// Each value of a field, as the crosstab labels it
const distinct = field => page.evaluate(field => Array.from(new Set(session.data.nodes.map(d => MT.valueLabel(d[field])))), field);

test('opens on its first two categorical variables, drawn', async () => {
  await expect.poll(async () => (await table()).total).toBe(310);
  await expect(fieldX()).toHaveValue('state');
  await expect(fieldY()).toHaveValue('group');
  // With a table to show, the settings start closed
  await expect(pane()).toBeHidden();
  await view().locator('.settings-toggle').click();
  await expect(pane()).toBeVisible();
  await expect.poll(() => fieldX().evaluate(el => Array.from(el.options).map(o => o.value))).toContain('group');
});

test('crosstabs two node variables', async () => {
  await openPane();
  await fieldX().selectOption('group');
  await fieldY().selectOption('state');
  await expect.poll(async () => (await table()).total).toBe(310);
  const t = await table();
  expect(t.columns.length).toBe((await distinct('group')).length);
  expect(t.rows.sort()).toEqual((await distinct('state')).sort());
});

test('pivoting swaps the variables', async () => {
  await openPane();
  await fieldX().selectOption('group');
  await fieldY().selectOption('state');
  await expect.poll(async () => (await table()).total).toBe(310);
  await view().locator('button[title="Pivot Crosstab"]').click();
  await expect(fieldX()).toHaveValue('state');
  await expect(fieldY()).toHaveValue('group');
  await expect.poll(async () => (await table()).rows.sort()).toEqual((await distinct('group')).sort());
  expect((await table()).total).toBe(310);
});

test('the links dataset crosstabs link variables, and redraws with the visible links', async () => {
  await openPane();
  await pane().locator('label', { hasText: 'Links' }).click();
  await expect.poll(() => fieldX().evaluate(el => Array.from(el.options).map(o => o.value))).toContain('distance');
  await fieldX().selectOption('origin');
  await fieldY().selectOption('contact');
  await expect.poll(async () => (await table()).total).toBe(299);
  await page.evaluate(() => (el => { el.value = 0.005; el.dispatchEvent(new Event('change', { bubbles: true })); })(document.getElementById('link-threshold')));
  await expect.poll(async () => (await table()).total).toBeLessThan(299);
  await page.evaluate(() => (el => { el.value = 0.015; el.dispatchEvent(new Event('change', { bubbles: true })); })(document.getElementById('link-threshold')));
  await expect.poll(async () => (await table()).total).toBe(299);
});

test('exports CSV', async () => {
  const modal = await openExport(page, view(), 'Export crosstab data');
  await modal.getByPlaceholder('Filename').fill('crosstab-test');
  const [download] = await Promise.all([page.waitForEvent('download'), modal.locator('button', { hasText: 'Export' }).click()]);
  expect(download.suggestedFilename()).toBe('crosstab-test.csv');
  expect(errors).toEqual([]);
});

test('clusters can be counted', async () => {
  await openPane();
  await pane().locator('label', { hasText: 'Clusters' }).click();
  await fieldX().selectOption('nodes');
  await fieldY().selectOption('visible');
  await expect.poll(async () => (await table()).total).toBe(await page.evaluate(() => session.data.clusters.filter(c => c.visible).length));
  expect(errors).toEqual([]);
  await pane().locator('label', { hasText: 'Nodes' }).click();
  await expect.poll(async () => (await table()).total).toBe(310);
});

// The frame around the table ends under its last row, not at the foot of the view, unless the
// table scrolls (#553)
test('the frame ends under the last row', async () => {
  await expect.poll(async () => (await table()).total).toBe(310);
  const frame = await view().locator('.crosstab-grid > .mt-table').evaluate(el => {
    const box = el.getBoundingClientRect(), table = el.querySelector('table').getBoundingClientRect();
    return { border: getComputedStyle(el).borderBottomWidth, gap: box.bottom - table.bottom, scrolls: el.scrollHeight > el.clientHeight, below: el.closest('.lm_content').getBoundingClientRect().bottom - box.bottom };
  });
  expect(frame.border).toBe('1px');
  expect(frame.scrolls).toBe(false);
  expect(frame.gap).toBeLessThan(3);
  expect(frame.below).toBeGreaterThan(20);
});

// The Show menu: each cell as its count, its share of everything counted, or both
test('cells show the count, the percentage or both', async () => {
  await openPane();
  await fieldX().selectOption('group');
  await fieldY().selectOption('state');
  await expect.poll(async () => (await table()).total).toBe(310);
  const show = pane().getByLabel('Show');
  await expect(show).toHaveValue('count');
  const cells = () => view().locator('.mt-table tbody td.mt-right').allTextContents();
  const counts = await cells();
  expect(counts.every(text => /^\d+$/.test(text))).toBe(true);
  const percent = n => (n / 310 * 100).toFixed(1) + '%';

  await show.selectOption('percent');
  await expect.poll(cells).toEqual(counts.map(n => percent(+n)));
  const sum = (await cells()).reduce((s, text) => s + parseFloat(text), 0);
  expect(Math.abs(sum - 100)).toBeLessThan(1);

  await show.selectOption('both');
  await expect.poll(cells).toEqual(counts.map(n => `${n} (${percent(+n)})`));
  // Sorting still goes by the count
  expect((await table()).total).toBe(310);

  // The export holds the cells as shown
  const modal = await openExport(page, view(), 'Export crosstab data');
  await modal.getByPlaceholder('Filename').fill('crosstab-both');
  const [download] = await Promise.all([page.waitForEvent('download'), modal.locator('button', { hasText: 'Export' }).click()]);
  const csv = require('fs').readFileSync(await download.path(), 'utf8');
  expect(csv).toContain(`${counts[0]} (${percent(+counts[0])})`);

  await show.selectOption('count');
  await expect.poll(cells).toEqual(counts);
  expect(errors).toEqual([]);
});
