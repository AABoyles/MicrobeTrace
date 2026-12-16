// The table view: datasets, the column picker, selecting rows, text size and
// export.
const { test, expect } = require('@playwright/test');
const { watchErrors, loadNetwork, launchView, openExport, tableIn } = require('./helpers');

let page, errors;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await loadNetwork(page);
  await launchView(page, 'table');
});
test.afterAll(() => page.close());

const view = () => page.locator('.lm_content:has(button[title="Export table data"])').first();
// What the table holds: the column titles and the number of rows
const table = async () => {
  const t = await tableIn(view().locator('.mt-table'));
  return { columns: t.columns, rows: t.rows.length };
};
const dataset = name => view().locator('.view-controls label', { hasText: name }).click();
// The column picker, whichever multi-select draws it
const picker = () => view().locator('.chosen-container, .ts-wrapper').first();
const removeColumn = title => picker().locator(`.search-choice:has-text("${title}") .search-choice-close, .item:has-text("${title}") .remove`).first().click();
async function addColumn(title) {
  const input = picker().locator('input').first();
  await input.click();
  await input.fill(title);
  // Enter picks the highlighted option, so wait for the menu to filter
  // (Its menu opens in the page body)
  await expect(page.locator('body > .ts-dropdown:visible .option.active').first()).toHaveText(title);
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
}

test('shows the nodes with their first fields, less the internal Index', async () => {
  await expect.poll(async () => (await table()).rows).toBe(310);
  expect((await table()).columns).toEqual(['ID', 'Cluster', 'Degree', 'Origin', 'Date']);
});

test('columns can be removed and added', async () => {
  await removeColumn('Degree');
  await expect.poll(async () => (await table()).columns).toEqual(['ID', 'Cluster', 'Origin', 'Date']);
  await addColumn('Group');
  await expect.poll(async () => (await table()).columns).toEqual(['ID', 'Cluster', 'Origin', 'Date', 'Group']);
});

test('the table starts below its toolbar, however many columns are chosen', async () => {
  const gap = () => view().evaluate(root => root.querySelector('.mt-table thead').getBoundingClientRect().top - root.querySelector('.view-controls').getBoundingClientRect().bottom);
  await expect.poll(gap).toBeGreaterThanOrEqual(0);
  const height = () => view().locator('.view-controls').evaluate(el => el.offsetHeight);
  const before = await height();
  const start = (await table()).columns;
  // More columns in a narrow window, so the picker wraps onto more lines
  await page.setViewportSize({ width: 700, height: 900 });
  const extra = ['Lat', 'Lon', 'State', 'Index'];
  for (const title of extra) await addColumn(title);
  await expect.poll(height).toBeGreaterThan(before);
  await expect.poll(gap).toBeGreaterThanOrEqual(0);
  for (const title of extra) await removeColumn(title);
  await page.setViewportSize({ width: 1400, height: 900 });
  await expect.poll(async () => (await table()).columns).toEqual(start);
  await expect.poll(gap).toBeGreaterThanOrEqual(0);
});

test('shows links and clusters', async () => {
  await dataset('Links');
  await expect.poll(async () => (await table()).rows).toBe(299);
  expect((await table()).columns).toContain('TN93');
  await dataset('Clusters');
  const clusters = await page.evaluate(() => session.data.clusters.length);
  await expect.poll(async () => (await table()).rows).toBe(clusters);
  await dataset('Nodes');
  await expect.poll(async () => (await table()).rows).toBe(310);
});

test('clicking a row selects its node', async () => {
  const row = view().locator('.mt-table tbody tr').first();
  await row.click();
  await expect.poll(() => page.evaluate(() => session.data.nodes.filter(d => d.selected).length)).toBe(1);
  const color = await page.evaluate(() => session.style.widgets['selected-color']);
  await expect.poll(() => view().locator('.mt-table tbody tr').first().evaluate(el => el.style.backgroundColor)).not.toBe('');
  expect(await view().locator('.mt-table tbody tr').first().evaluate((el, color) => {
    const probe = document.createElement('div');
    probe.style.backgroundColor = color;
    return el.style.backgroundColor === probe.style.backgroundColor;
  }, color)).toBe(true);
  await view().locator('.mt-table tbody tr').first().click();
  await expect.poll(() => page.evaluate(() => session.data.nodes.filter(d => d.selected).length)).toBe(0);
});

test('selections made elsewhere show', async () => {
  // The row of the second node (selected rows move to the top)
  const background = () => view().locator('.mt-table').evaluate(el => {
    const row = Array.from(el.querySelectorAll('tbody tr')).find(tr => {
      const id = tr.querySelector('td[data-field="_id"]');
      return id && id.textContent === String(session.data.nodes[1]._id);
    });
    return row ? row.style.backgroundColor : null;
  });
  await page.evaluate(() => { session.data.nodes[1].selected = true; MT.events.emit('node-selected'); });
  await expect.poll(background).not.toBe('');
  await page.evaluate(() => { session.data.nodes[1].selected = false; MT.events.emit('node-selected'); });
  await expect.poll(background).toBe('');
});

test('a column header sorts by it, ascending and then descending, numbers as numbers', async () => {
  const header = view().locator('.mt-table th', { hasText: /^Degree$/ });
  const degrees = async () => (await tableIn(view().locator('.mt-table'))).rows.map(r => r.degree);
  await header.locator('button').click();
  await expect(header).toHaveAttribute('aria-sort', 'ascending');
  const up = await degrees();
  expect(up).toEqual(up.slice().sort((a, b) => a - b));
  await header.locator('button').click();
  await expect(header).toHaveAttribute('aria-sort', 'descending');
  const down = await degrees();
  expect(down).toEqual(down.slice().sort((a, b) => b - a));
  // One column is sorted at a time
  await expect(view().locator('.mt-table th[aria-sort]')).toHaveCount(1);
  await page.evaluate(async () => (await import('/src/table.js')).tableOf(document.querySelector('.table-grid .mt-table')).sort());
});

test('a long table draws only the rows in sight, and the rest as they scroll in', async () => {
  const scroller = view().locator('.mt-table');
  await expect.poll(async () => (await table()).rows).toBe(310);
  const drawn = () => scroller.locator('tbody tr:not(.mt-table-spacer)').count();
  expect(await drawn()).toBeLessThan(310);
  await expect(scroller.locator('table')).toHaveAttribute('aria-rowcount', '311');
  const last = await page.evaluate(() => String(session.data.nodes[session.data.nodes.length - 1]._id));
  await scroller.evaluate(el => { el.scrollTop = el.scrollHeight; });
  await expect(scroller.locator('tbody tr td[data-field="_id"]', { hasText: new RegExp('^' + last + '$') })).toBeVisible();
  expect(await drawn()).toBeLessThan(310);
  // (Back at the top, the first rows are drawn again, on the next frame)
  await scroller.evaluate(el => { el.scrollTop = 0; });
  await expect(scroller.locator('tbody:not(.mt-table-pinned) > tr').first()).not.toHaveClass(/mt-table-spacer/);
});

test('a selected row is kept at the top, and rows can be chosen with the keys', async () => {
  const scroller = view().locator('.mt-table');
  const selected = () => page.evaluate(() => session.data.nodes.filter(d => d.selected).map(d => String(d._id)));
  // The fifth row, chosen by the keys: Tab to the rows, down four, and Space
  const rows = scroller.locator('tbody tr:not(.mt-table-spacer)');
  await expect(rows.first()).toHaveAttribute('tabindex', '0');
  const fifth = await rows.nth(4).locator('td[data-field="_id"]').textContent();
  await rows.first().focus();
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Space');
  await expect.poll(selected).toEqual([fifth]);
  // It is pinned under the header, and marked selected
  const pinned = scroller.locator('tbody.mt-table-pinned tr');
  await expect(pinned).toHaveCount(1);
  await expect(pinned.locator('td[data-field="_id"]')).toHaveText(fifth);
  await expect(pinned).toHaveAttribute('aria-selected', 'true');
  await pinned.click();
  await expect.poll(selected).toEqual([]);
  await expect(pinned).toHaveCount(0);
});

test('the text size setting applies', async () => {
  await view().locator('button[title="Text Size"]').click();
  const slider = view().locator('.table-text-size input[type=range]');
  await expect(slider).toBeVisible();
  await slider.fill('20');
  await expect.poll(() => view().locator('.mt-table').evaluate(el => el.closest('[style*="font-size"]') && el.closest('[style*="font-size"]').style.fontSize)).toBe('20px');
  await page.keyboard.press('Escape');
  await expect(slider).toBeHidden();
});

test('exports CSV', async () => {
  const modal = await openExport(page, view(), 'Export table data');
  await modal.getByPlaceholder('Filename').fill('table-test');
  const [download] = await Promise.all([page.waitForEvent('download'), modal.locator('button', { hasText: 'Export' }).click()]);
  expect(download.suggestedFilename()).toBe('table-test.csv');
  expect(errors).toEqual([]);
});
