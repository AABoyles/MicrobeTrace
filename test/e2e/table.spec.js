// The table view: its settings pane (the dataset and a checkbox per column), selecting rows, row colors and
// export.
const fs = require('fs');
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
// The settings pane, opened (it covers the table in a narrow view, so close it after)
const pane = () => view().locator('.left-pane');
async function settings(open) {
  const toggle = view().locator('.settings-toggle');
  if ((await toggle.evaluate(b => b.classList.contains('active'))) !== open) await toggle.click();
  await (open ? expect(pane()).toBeVisible() : expect(pane()).toBeHidden());
}
const dataset = async name => {
  await settings(true);
  await pane().locator('.btn-group label', { hasText: name }).click();
  await settings(false);
};
// Checks or unchecks the columns named
async function columns(titles, on) {
  await settings(true);
  for (const title of titles) await pane().getByLabel(title, { exact: true }).setChecked(on);
  await settings(false);
}
// The titles of the columns checked, in the pane's order
const checked = () => pane().locator('.table-columns input:checked').evaluateAll(boxes => boxes.map(b => b.parentElement.textContent));

test('shows the nodes with their first fields, less the internal Index', async () => {
  await expect.poll(async () => (await table()).rows).toBe(310);
  expect((await table()).columns).toEqual(['ID', 'Cluster', 'Degree', 'Origin', 'Date']);
});

test('columns can be removed and added, shown in the order of their checkboxes', async () => {
  await columns(['Degree'], false);
  await expect.poll(async () => (await table()).columns).toEqual(['ID', 'Cluster', 'Origin', 'Date']);
  await columns(['Index', 'Group'], true);
  await expect.poll(async () => (await table()).columns).toContain('Group');
  // The internal counter is listed last, however it was checked
  expect((await table()).columns).toEqual(await checked());
  expect((await table()).columns.at(-1)).toBe('Index');
  await columns(['Index', 'Group'], false);
  await expect.poll(async () => (await table()).columns).toEqual(['ID', 'Cluster', 'Origin', 'Date']);
});

test('a dataset keeps its columns when another is shown and it comes back', async () => {
  await dataset('Links');
  await expect.poll(async () => (await table()).columns).toContain('TN93');
  await dataset('Nodes');
  await expect.poll(async () => (await table()).columns).toEqual(['ID', 'Cluster', 'Origin', 'Date']);
  await columns(['Degree'], true);
  await expect.poll(async () => (await table()).columns).toEqual(['ID', 'Cluster', 'Degree', 'Origin', 'Date']);
});

test('the table starts below its toolbar', async () => {
  const gap = () => view().evaluate(root => root.querySelector('.mt-table thead').getBoundingClientRect().top - root.querySelector('.view-controls').getBoundingClientRect().bottom);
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

// A row's outline: the selected color, or none
const outline = row => row.evaluate(el => el.classList.contains('mt-table-outlined') ? el.style.getPropertyValue('--mt-table-outline') : null);

test('clicking a row selects its node, outlined in the selected color', async () => {
  const row = view().locator('.mt-table tbody tr').first();
  await row.click();
  await expect.poll(() => page.evaluate(() => session.data.nodes.filter(d => d.selected).length)).toBe(1);
  const color = await page.evaluate(() => session.style.widgets['selected-color']);
  await expect.poll(() => outline(view().locator('.mt-table tbody tr').first())).toBe(color);
  await view().locator('.mt-table tbody tr').first().click();
  await expect.poll(() => page.evaluate(() => session.data.nodes.filter(d => d.selected).length)).toBe(0);
  await expect.poll(() => outline(view().locator('.mt-table tbody tr').first())).toBe(null);
});

test('rows take their node’s color by the network’s color variable, and none without one', async () => {
  const before = await page.evaluate(() => MT.settings.get('node-color-variable'));
  // Each row's background, and the color its node's cluster has
  const colors = () => view().locator('.mt-table').evaluate(el => Array.from(el.querySelectorAll('tbody tr:not(.mt-table-spacer)')).slice(0, 10).map(tr => {
    const node = session.data.nodes.find(d => String(d._id) === tr.querySelector('td[data-field="_id"]').textContent);
    const probe = document.createElement('div');
    probe.style.backgroundColor = temp.style.nodeColorMap(node.cluster);
    return [tr.style.backgroundColor, probe.style.backgroundColor];
  }));
  await page.evaluate(() => MT.settings.set('node-color-variable', 'cluster'));
  await expect.poll(async () => (await colors()).every(([shown, wanted]) => shown && shown === wanted)).toBe(true);
  await page.evaluate(() => MT.settings.set('node-color-variable', 'None'));
  await expect.poll(async () => (await colors()).every(([shown]) => shown === '')).toBe(true);
  await page.evaluate(variable => MT.settings.set('node-color-variable', variable), before);
});

test('selections made elsewhere show', async () => {
  // The row of the second node (selected rows move to the top)
  const background = () => view().locator('.mt-table').evaluate(el => {
    const row = Array.from(el.querySelectorAll('tbody tr')).find(tr => {
      const id = tr.querySelector('td[data-field="_id"]');
      return id && id.textContent === String(session.data.nodes[1]._id);
    });
    return row && row.classList.contains('mt-table-outlined');
  });
  await page.evaluate(() => { session.data.nodes[1].selected = true; MT.events.emit('node-selected'); });
  await expect.poll(background).toBe(true);
  await page.evaluate(() => { session.data.nodes[1].selected = false; MT.events.emit('node-selected'); });
  await expect.poll(background).toBe(false);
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

test('the dataset and columns are in the settings pane, with no text size control and no multi-select', async () => {
  await expect(view().locator('.view-controls input, .view-controls select')).toHaveCount(0);
  await settings(true);
  await expect(pane().getByRole('group', { name: 'Dataset' }).getByRole('radio')).toHaveCount(3);
  await expect(pane().getByRole('group', { name: 'Columns' }).getByRole('checkbox').first()).toBeVisible();
  await settings(false);
  await expect(view().locator('.ts-wrapper, button[title="Text Size"]')).toHaveCount(0);
});

// Exports the table as CSV, as shown or with all its columns, and gives the file's lines
async function exportCSV(name, columns) {
  const modal = await openExport(page, view(), 'Export table data');
  await modal.getByPlaceholder('Filename').fill(name);
  await modal.getByLabel('Columns').selectOption(columns);
  const [download] = await Promise.all([page.waitForEvent('download'), modal.locator('button', { hasText: 'Export' }).click()]);
  expect(download.suggestedFilename()).toBe(name + '.csv');
  return fs.readFileSync(await download.path(), 'utf8').trim().split(/\r?\n/);
}

test('exports CSV as shown: the columns chosen, the rows in the order shown', async () => {
  const shown = await tableIn(view().locator('.mt-table'));
  const lines = await exportCSV('table-test', 'shown');
  expect(lines[0]).toBe(shown.fields.join(','));
  expect(lines.length).toBe(shown.rows.length + 1);
  expect(lines[1].split(',')[0]).toBe(String(shown.rows[0][shown.fields[0]]));
  expect(errors).toEqual([]);
});

test('exports CSV with all columns', async () => {
  const fields = await page.evaluate(() => session.data.nodeFields);
  const lines = await exportCSV('table-all', 'all');
  const header = lines[0].split(',');
  expect(header.length).toBeGreaterThan(5);
  expect(fields.filter(f => header.includes(f)).length).toBeGreaterThan(5);
  expect(lines.length).toBe(311);
  expect(errors).toEqual([]);
});

// Drags a header by the mouse to the left edge of another
async function dragHeader(from, to) {
  const a = await from.boundingBox(), b = await to.boundingBox();
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 - 10, a.y + a.height / 2, { steps: 3 });
  await page.mouse.move(b.x + 4, b.y + b.height / 2, { steps: 8 });
  await page.mouse.up();
}

test('a column dragged to a new place moves its checkbox, and Alt+arrows move it back', async () => {
  await dataset('Nodes');
  const start = (await table()).columns;
  const last = start.at(-1);
  const header = title => view().locator('.mt-table thead th', { hasText: title }).first();
  const sorted = await view().locator('.mt-table th[aria-sort]').count();
  await dragHeader(header(last), header(start[0]));
  await expect.poll(async () => (await table()).columns).toEqual([last, ...start.slice(0, -1)]);
  // The drag didn't sort
  expect(await view().locator('.mt-table th[aria-sort]').count()).toBe(sorted);
  // The checkboxes follow: the shown ones in the table's order
  await settings(true);
  expect(await checked()).toEqual([last, ...start.slice(0, -1)]);
  await settings(false);
  // The keys move it back, one place at a time
  await header(last).locator('button').focus();
  for (let i = 1; i < start.length; i++) await page.keyboard.press('Alt+ArrowRight');
  await expect.poll(async () => (await table()).columns).toEqual(start);
  await expect(header(last).locator('button')).toBeFocused();
  await settings(true);
  expect(await checked()).toEqual(start);
  await settings(false);
  expect(errors).toEqual([]);
});

test('the column checkboxes are in two columns', async () => {
  await settings(true);
  await expect(pane().locator('.table-columns')).toHaveCSS('column-count', '2');
  await settings(false);
});
