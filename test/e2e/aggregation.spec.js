// The Aggregation view (once the Crosstab): choosing its variables, either of them None,
// pivoting, datasets, redraws, export, more than one copy, and old layouts' Crosstab.
const { test, expect } = require('@playwright/test');
const { watchErrors, loadNetworkFast, launchView, openExport, tableIn } = require('./helpers');

let page, errors;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await loadNetworkFast(page);
  await launchView(page, 'aggregation');
});
test.afterAll(() => page.close());

const view = () => page.locator('.lm_content:has(button[title="Export aggregation data"])').first();
const pane = () => view().locator('.left-pane');
const fieldX = () => pane().locator('select').nth(0), fieldY = () => pane().locator('select').nth(1);
// The aggregation: its column titles, its first column, and the total count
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
// (A pane sliding shut still counts as visible, so the gear's state says whether it is open)
const openPane = async () => {
  const toggle = view().locator('.settings-toggle');
  if (!(await toggle.evaluate(b => b.classList.contains('active')))) await toggle.click();
  await expect(pane()).toBeVisible();
};
// Each value of a field, as the aggregation labels it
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

test('aggregations two node variables', async () => {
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
  await view().locator('button[title="Pivot Aggregation"]').click();
  await expect(fieldX()).toHaveValue('state');
  await expect(fieldY()).toHaveValue('group');
  await expect.poll(async () => (await table()).rows.sort()).toEqual((await distinct('group')).sort());
  expect((await table()).total).toBe(310);
});

test('the links dataset aggregations link variables, and redraws with the visible links', async () => {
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
  const modal = await openExport(page, view(), 'Export aggregation data');
  await modal.getByPlaceholder('Filename').fill('aggregation-test');
  const [download] = await Promise.all([page.waitForEvent('download'), modal.locator('button', { hasText: 'Export' }).click()]);
  expect(download.suggestedFilename()).toBe('aggregation-test.csv');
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
  const frame = await view().locator('.aggregation-grid > .mt-table').evaluate(el => {
    const box = el.getBoundingClientRect(), table = el.querySelector('table').getBoundingClientRect();
    return { border: getComputedStyle(el).borderBottomWidth, gap: box.bottom - table.bottom, scrolls: el.scrollHeight > el.clientHeight, below: el.closest('.lm_content').getBoundingClientRect().bottom - box.bottom };
  });
  expect(frame.border).toBe('1px');
  expect(frame.scrolls).toBe(false);
  expect(frame.gap).toBeLessThan(3);
  expect(frame.below).toBeGreaterThan(20);
});

// The Show menu: each cell as its count, its share of everything counted, or both (either first)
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

  await show.selectOption('percent-count');
  await expect.poll(cells).toEqual(counts.map(n => `${percent(+n)} (${n})`));

  await show.selectOption('both');
  await expect.poll(cells).toEqual(counts.map(n => `${n} (${percent(+n)})`));
  // Sorting still goes by the count
  expect((await table()).total).toBe(310);

  // The export holds the cells as shown
  const modal = await openExport(page, view(), 'Export aggregation data');
  await modal.getByPlaceholder('Filename').fill('aggregation-both');
  const [download] = await Promise.all([page.waitForEvent('download'), modal.locator('button', { hasText: 'Export' }).click()]);
  const csv = require('fs').readFileSync(await download.path(), 'utf8');
  expect(csv).toContain(`${counts[0]} (${percent(+counts[0])})`);

  await show.selectOption('count');
  await expect.poll(cells).toEqual(counts);
  expect(errors).toEqual([]);
});

// An X value's column dragged to a new place stays there as the table redraws, keeps its sort,
// and is exported there; the row headings stay first
test('X value columns can be dragged into another order, kept as the table redraws', async () => {
  await openPane();
  await pane().getByLabel('Show').selectOption('count');
  await fieldX().selectOption('group');
  await fieldY().selectOption('state');
  await expect.poll(async () => (await table()).total).toBe(310);
  const start = (await table()).columns;
  expect(start.length).toBeGreaterThan(2);
  // (The pane may cover the table in a narrow view: closed for the drag)
  await view().locator('.settings-toggle').click();
  await expect(pane()).toBeHidden();
  // (The X values' headers, by place: a value's title, like "(Empty)", may hold any character)
  const headers = view().locator('.mt-table thead tr:last-child th');
  const a = await headers.nth(start.length - 1).boundingBox(), b = await headers.nth(0).boundingBox();
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 - 10, a.y + a.height / 2, { steps: 3 });
  await page.mouse.move(b.x + 4, b.y + b.height / 2, { steps: 8 });
  await page.mouse.up();
  const moved = [start.at(-1), ...start.slice(0, -1)];
  await expect.poll(async () => (await table()).columns).toEqual(moved);
  // Redrawn (as a new Show does), the order stays
  await openPane();
  await pane().getByLabel('Show').selectOption('percent');
  await expect.poll(async () => (await table()).columns).toEqual(moved);
  await pane().getByLabel('Show').selectOption('count');
  // The row headings column doesn't move
  expect(await view().locator('.mt-table thead tr:first-child th').first().evaluate(th => th.classList.contains('mt-table-move'))).toBe(false);
  // The export has the columns in the order shown
  const modal = await openExport(page, view(), 'Export aggregation data');
  await modal.getByPlaceholder('Filename').fill('aggregation-moved');
  const [download] = await Promise.all([page.waitForEvent('download'), modal.locator('button', { hasText: 'Export' }).click()]);
  const head = require('fs').readFileSync(await download.path(), 'utf8').split(/\r?\n/)[0];
  expect(head.split(',').slice(1)).toEqual(moved);
  expect(errors).toEqual([]);
});

// With one variable None, the view counts by the other alone, as the old Aggregation view did
test('a None variable counts by the other alone: rows of values, or one row of all', async () => {
  await openPane();
  await pane().getByLabel('Show').selectOption('count');
  await expect(fieldX().locator('option').first()).toHaveText('None');
  await expect(fieldY().locator('option').first()).toHaveText('None');
  // X None: a row for each value, with its count, largest first
  await fieldX().selectOption('None');
  await fieldY().selectOption('group');
  await expect.poll(async () => (await table()).columns).toEqual(['Number of Nodes']);
  expect((await table()).total).toBe(310);
  expect((await table()).rows.sort()).toEqual((await distinct('group')).sort());
  const counts = (await tableIn(view().locator('.mt-table'))).rows.map(r => r.n);
  expect(counts).toEqual(counts.slice().sort((a, b) => b - a));
  await expect(view().locator('.mt-table th[aria-sort="descending"]')).toHaveText('Number of Nodes');
  // Y None: one row of all the nodes, a column for each value
  await fieldX().selectOption('group');
  await fieldY().selectOption('None');
  await expect.poll(async () => (await table()).rows).toEqual(['All']);
  expect((await table()).total).toBe(310);
  expect((await table()).columns.length).toBe((await distinct('group')).length);
  // Both None: a note says what to choose
  await fieldX().selectOption('None');
  await expect(view().locator('.mt-table-placeholder')).toHaveText('Choose a column or a row variable to count by.');
  // The export of one variable's counts
  await fieldY().selectOption('group');
  await expect.poll(async () => (await table()).total).toBe(310);
  const modal = await openExport(page, view(), 'Export aggregation data');
  await modal.getByPlaceholder('Filename').fill('aggregation-one');
  const [download] = await Promise.all([page.waitForEvent('download'), modal.locator('button', { hasText: 'Export' }).click()]);
  const lines = require('fs').readFileSync(await download.path(), 'utf8').trim().split(/\r?\n/);
  expect(lines[0]).toBe('Group,Number of Nodes');
  expect(lines.slice(1).reduce((s, line) => s + +line.split(',').at(-1), 0)).toBe(310);
  expect(errors).toEqual([]);
});

// Several aggregations at once are several copies of the view, each with its own variables
test('a second copy counts by its own variables', async () => {
  await openPane();
  await fieldX().selectOption('state');
  await fieldY().selectOption('group');
  await page.evaluate(() => MT.launchView('aggregation', undefined, { another: true }));
  const second = page.locator('.lm_content:has(.aggregation-grid)').nth(1);
  await expect(second.locator('.mt-table tbody tr').first()).toBeVisible();
  if (!(await second.locator('.left-pane').isVisible())) await second.locator('.settings-toggle').click();
  await second.locator('.aggregation-x').selectOption('None');
  await second.locator('.aggregation-y').selectOption('cluster');
  await expect.poll(async () => (await tableIn(second.locator('.mt-table'))).columns).toEqual(['Cluster', 'Number of Nodes']);
  // The first is as it was
  await expect(fieldX()).toHaveValue('state');
  await expect(fieldY()).toHaveValue('group');
  await page.evaluate(() => { const item = layout.contentItems.filter(i => i.componentType === 'aggregation')[1]; item.remove(); });
  expect(errors).toEqual([]);
});

// The Crosstab became the Aggregation: a layout that has it opens the Aggregation
test('a saved layout with the old Crosstab opens the Aggregation', async () => {
  await page.evaluate(() => MT.loadLayout({ type: 'stack', content: [{ type: 'crosstab' }] }));
  await expect.poll(() => page.evaluate(() => layout.contentItems.map(i => i.componentType))).toEqual(['aggregation']);
  await expect(view().locator('.mt-table tbody tr').first()).toBeVisible();
  expect(errors).toEqual([]);
});

// Totals: a column adding up each row, and a row (staying last, whatever the sort) adding up
// each column and the whole; both shown as the cells are, and exported
test('a Total column and a Total row add the counts up', async () => {
  await page.evaluate(() => { if (!layout.contentItems.some(i => i.componentType === 'aggregation')) MT.launchView('aggregation'); });
  await expect(view().locator('.mt-table')).toBeVisible();
  await openPane();
  await pane().getByLabel('Show').selectOption('count');
  await fieldX().selectOption('state');
  await fieldY().selectOption('group');
  await expect.poll(async () => (await table()).total).toBe(310);
  const totalColumn = pane().getByLabel('Total column'), totalRow = pane().getByLabel('Total row');
  await expect(totalColumn).not.toBeChecked();
  await expect(totalRow).not.toBeChecked();
  await expect(view().locator('.mt-table tfoot tr')).toHaveCount(0);

  await totalColumn.check();
  await expect.poll(async () => (await tableIn(view().locator('.mt-table'))).columns.at(-1)).toBe('Total');
  const t = await tableIn(view().locator('.mt-table'));
  const states = t.fields.slice(1, -1);
  for (const row of t.rows) expect(row.total).toBe(states.reduce((s, f) => s + row[f], 0));

  await totalRow.check();
  const foot = view().locator('.mt-table tfoot tr');
  await expect(foot).toHaveCount(1);
  const footCells = () => foot.locator('td').allTextContents();
  await expect.poll(async () => (await footCells())[0]).toBe('Total');
  const sums = states.map(f => String(t.rows.reduce((s, r) => s + r[f], 0)));
  expect(await footCells()).toEqual(['Total', ...sums, '310']);
  // Sorted by a column, the total stays last
  await view().locator('.settings-toggle').click();
  await view().locator('.mt-table thead tr:last-child th button').first().click();
  await expect(view().locator('.mt-table table > :last-child > tr:last-child > td').first()).toHaveText('Total');
  await openPane();
  // As percentages, the whole is 100%
  await pane().getByLabel('Show').selectOption('percent');
  await expect.poll(async () => (await footCells()).at(-1)).toBe('100.0%');
  await pane().getByLabel('Show').selectOption('count');
  // The export has both
  const modal = await openExport(page, view(), 'Export aggregation data');
  await modal.getByPlaceholder('Filename').fill('aggregation-totals');
  const [download] = await Promise.all([page.waitForEvent('download'), modal.locator('button', { hasText: 'Export' }).click()]);
  const lines = require('fs').readFileSync(await download.path(), 'utf8').trim().split(/\r?\n/);
  expect(lines[0].split(',').at(-1)).toBe('Total');
  expect(lines.at(-1)).toBe(['Total', ...sums, '310'].join(','));

  await openPane();
  await totalColumn.uncheck();
  await totalRow.uncheck();
  await expect(foot).toHaveCount(0);
  await expect.poll(async () => (await tableIn(view().locator('.mt-table'))).columns).not.toContain('Total');
  expect(errors).toEqual([]);
});

// When one of the variables is the one nodes are colored by, its rows (or columns) take their
// values' colors, as the legend shows them; the totals stay plain (#553)
test('rows or columns of the color variable take its colors', async () => {
  await page.evaluate(() => { if (!layout.contentItems.some(i => i.componentType === 'aggregation')) MT.launchView('aggregation'); });
  await openPane();
  await pane().getByLabel('Show').selectOption('count');
  await fieldX().selectOption('state');
  await fieldY().selectOption('group');
  await pane().getByLabel('Total row').check();
  await expect.poll(async () => (await table()).total).toBe(310);
  const before = await page.evaluate(() => MT.settings.get('node-color-variable'));
  // The color a value gets, as a hex code
  const colorOf = value => page.evaluate(value => {
    const node = session.data.nodes.find(d => MT.valueLabel(d[value.field]) === value.label);
    return d3.color(temp.style.nodeColorMap(node[value.field])).formatHex();
  }, value);
  // (A cell read just as the table draws again has no color: '' then, and the polls try again)
  const hex = rgb => /\d/.test(rgb) ? '#' + rgb.match(/\d+/g).slice(0, 3).map(n => (+n).toString(16).padStart(2, '0')).join('') : '';
  const rows = view().locator('.mt-table tbody:not(.mt-table-pinned) tr');
  const columnHeaders = view().locator('.mt-table thead tr:last-child th');

  // Colored by group, the Y variable: each row in its group's color, with readable text
  await page.evaluate(() => MT.settings.set('node-color-variable', 'group'));
  const g0 = rows.filter({ has: page.locator('td.aggregation-row', { hasText: /^g0$/ }) });
  await expect.poll(async () => hex(await g0.evaluate(tr => getComputedStyle(tr).backgroundColor))).toBe(await colorOf({ field: 'group', label: 'g0' }));
  await expect.poll(() => g0.evaluate(tr => getComputedStyle(tr).color)).toMatch(/^rgb\((0, 0, 0|255, 255, 255)\)$/);
  await expect.poll(() => columnHeaders.first().evaluate(th => th.style.backgroundColor)).toBe('');
  // The total row stays plain
  expect(await view().locator('.mt-table tfoot tr').evaluate(tr => tr.style.backgroundColor)).toBe('');

  // Colored by state, the X variable: each state's header and cells in its color
  await page.evaluate(() => MT.settings.set('node-color-variable', 'state'));
  const firstState = (await table()).columns[0];
  await expect.poll(async () => hex(await columnHeaders.first().evaluate(th => getComputedStyle(th).backgroundColor))).toBe(await colorOf({ field: 'state', label: firstState }));
  const cell = rows.first().locator('td').nth(1);
  await expect.poll(async () => hex(await cell.evaluate(td => getComputedStyle(td).backgroundColor))).toBe(await colorOf({ field: 'state', label: firstState }));
  await expect.poll(() => rows.first().evaluate(tr => tr.style.backgroundColor)).toBe('');
  expect(await view().locator('.mt-table tfoot td').nth(1).evaluate(td => td.style.backgroundColor)).toBe('');

  // Colored by neither: plain
  await page.evaluate(() => MT.settings.set('node-color-variable', 'None'));
  await expect.poll(() => columnHeaders.first().evaluate(th => th.style.backgroundColor)).toBe('');
  await expect.poll(() => rows.first().evaluate(tr => tr.style.backgroundColor)).toBe('');

  await page.evaluate(before => MT.settings.set('node-color-variable', before), before);
  await openPane();
  await pane().getByLabel('Total row').uncheck();
  expect(errors).toEqual([]);
});

// The variables are named for what they count by: columns and rows. A total of one column or one
// row adds nothing, so its checkbox is hidden while its variable is None (and kept as it was)
test('Column and Row Variables, each total hidden while its variable is None', async () => {
  await page.evaluate(() => { if (!layout.contentItems.some(i => i.componentType === 'aggregation')) MT.launchView('aggregation'); });
  await openPane();
  const column = pane().getByLabel('Column Variable'), row = pane().getByLabel('Row Variable');
  await expect(column).toBeVisible();
  await expect(row).toBeVisible();
  await expect(pane().getByText('X Variable')).toHaveCount(0);
  const totalColumn = pane().getByLabel('Total column'), totalRow = pane().getByLabel('Total row');
  await column.selectOption('state');
  await row.selectOption('group');
  await expect(totalColumn).toBeVisible();
  await expect(totalRow).toBeVisible();
  await totalColumn.check();
  await expect.poll(async () => (await tableIn(view().locator('.mt-table'))).columns.at(-1)).toBe('Total');
  // Column Variable None: no Total column, nor its checkbox
  await column.selectOption('None');
  await expect(totalColumn).toBeHidden();
  await expect(totalRow).toBeVisible();
  await expect.poll(async () => (await tableIn(view().locator('.mt-table'))).columns).toEqual(['Group', 'Number of Nodes']);
  // Row Variable None too: no Totals at all
  await column.selectOption('state');
  await row.selectOption('None');
  await expect(totalRow).toBeHidden();
  await expect(totalColumn).toBeVisible();
  await column.selectOption('None');
  await expect(pane().getByRole('group', { name: 'Totals' })).toBeHidden();
  // Back, the Total column is as it was
  await column.selectOption('state');
  await row.selectOption('group');
  await expect(totalColumn).toBeChecked();
  await expect.poll(async () => (await tableIn(view().locator('.mt-table'))).columns.at(-1)).toBe('Total');
  await totalColumn.uncheck();
  expect(errors).toEqual([]);
});

// The view's choices are settings (#553): saved with the session, each copy its own, and followed
// whoever sets them (a WebMCP agent does it through MT.settings)
const saved = () => page.evaluate(() => { MT.syncLayout(); return JSON.parse(JSON.stringify(session)); });
const reopen = session => page.evaluate(session => MT.applySession(session), session);

test('its choices follow its settings, and a saved session keeps them', async () => {
  await openPane();
  const states = (await distinct('state')).filter(s => s !== '(Empty)');
  await page.evaluate(states => {
    MT.settings.set('aggregation-column-variable', 'state');
    MT.settings.set('aggregation-row-variable', 'group');
    MT.settings.set('aggregation-show', 'percent');
    MT.settings.set('aggregation-total-column', true);
    MT.settings.set('aggregation-order', { state: states.slice().reverse() });
  }, states);
  await expect(fieldX()).toHaveValue('state');
  await expect(pane().locator('.aggregation-show')).toHaveValue('percent');
  await expect(pane().locator('.aggregation-total-column')).toBeChecked();
  const expected = states.slice().reverse().concat('Total');
  await expect.poll(async () => (await table()).columns.filter(c => c !== '(Empty)')).toEqual(expected);
  const session = await saved();
  // Changed, and then the saved session reopened
  await page.evaluate(() => {
    MT.settings.set('aggregation-column-variable', 'None');
    MT.settings.set('aggregation-show', 'count');
    MT.settings.set('aggregation-total-column', false);
  });
  await expect.poll(async () => (await table()).columns).toEqual(['Number of Nodes']);
  await reopen(session);
  await expect.poll(async () => (await table()).columns.filter(c => c !== '(Empty)')).toEqual(expected);
  await expect(fieldX()).toHaveValue('state');
  await expect(fieldY()).toHaveValue('group');
  await openPane();
  await expect(pane().locator('.aggregation-show')).toHaveValue('percent');
  await expect(view().locator('.mt-table tbody td').nth(1)).toHaveText(/%$/);
  await page.evaluate(() => {
    MT.settings.set('aggregation-show', 'count');
    MT.settings.set('aggregation-total-column', false);
    MT.settings.set('aggregation-order', {});
  });
  expect(errors).toEqual([]);
});

test('a saved session keeps each copy’s own choices', async () => {
  await page.evaluate(() => {
    MT.settings.set('aggregation-column-variable', 'state');
    MT.settings.set('aggregation-row-variable', 'group');
  });
  await page.evaluate(() => MT.launchView('aggregation', undefined, { another: true }));
  const second = () => page.locator('.lm_content:has(.aggregation-grid)').nth(1);
  await expect(second().locator('.mt-table tbody tr').first()).toBeVisible();
  await page.evaluate(() => {
    MT.settings.set('aggregation-column-variable@2', 'None');
    MT.settings.set('aggregation-row-variable@2', 'cluster');
  });
  await expect.poll(async () => (await tableIn(second().locator('.mt-table'))).columns).toEqual(['Cluster', 'Number of Nodes']);
  const session = await saved();
  await page.evaluate(() => layout.contentItems.filter(i => i.componentType === 'aggregation')[1].remove());
  await reopen(session);
  await expect.poll(() => page.evaluate(() => layout.contentItems.filter(i => i.componentType === 'aggregation').length)).toBe(2);
  await expect.poll(async () => (await tableIn(second().locator('.mt-table'))).columns).toEqual(['Cluster', 'Number of Nodes']);
  await expect(fieldX()).toHaveValue('state');
  await expect(fieldY()).toHaveValue('group');
  await page.evaluate(() => layout.contentItems.filter(i => i.componentType === 'aggregation')[1].remove());
  expect(errors).toEqual([]);
});

test('an Aggregation saved before it had settings reopens counting the nodes by cluster', async () => {
  const session = await saved();
  Object.keys(session.style.widgets).filter(k => k.startsWith('aggregation-')).forEach(k => delete session.style.widgets[k]);
  session.layout = { type: 'stack', content: [{ type: 'aggregation' }] };
  await reopen(session);
  await expect.poll(async () => (await table()).columns).toEqual(['Number of Nodes']);
  await expect(fieldX()).toHaveValue('None');
  await expect(fieldY()).toHaveValue('cluster');
  expect(errors).toEqual([]);
});

test('hostile settings in a session are read safely', async () => {
  const session = await saved();
  Object.assign(session.style.widgets, {
    'aggregation-data': '__proto__', 'aggregation-column-variable': '<img src=x>', 'aggregation-row-variable': 7,
    'aggregation-show': { toString: null }, 'aggregation-order': { state: [{}, '<b>', null], constructor: 'x' }
  });
  session.layout = { type: 'stack', content: [{ type: 'aggregation' }] };
  await reopen(session);
  await expect(fieldX()).toHaveValue('None');
  await expect(fieldY()).toHaveValue('None');
  await expect(view().locator('img')).toHaveCount(0);
  await page.evaluate(() => {
    MT.settings.set('aggregation-column-variable', 'state');
    MT.settings.set('aggregation-row-variable', 'group');
  });
  await expect.poll(async () => (await table()).total).toBe(310);
  expect(errors).toEqual([]);
});
