// The Gantt view: adding, changing and removing dates, their colors, redraws,
// restoring and export, and its key (#555).
const { test, expect } = require('@playwright/test');
const { watchErrors, loadNetworkFast, launchView, closeView, openExport } = require('./helpers');

let page, errors;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await loadNetworkFast(page);
  await launchView(page, 'gantt');
});
test.afterAll(() => page.close());

const view = () => page.locator('.lm_content:has(button[title="Export Gantt"])').first();
const pane = () => view().locator('.left-pane');
const rows = () => pane().locator('.gantt-date');
const bars = () => view().locator('svg .gantt-chart rect');
// Each test gets a fresh view: reopened with no dates chosen (so it picks the first field of
// dates), every node visible, and its settings pane closed. So a test passes alone, and does
// its own setup instead of relying on the tests before it.
test.beforeEach(async () => {
  await closeView(page, 'gantt');
  await page.evaluate(() => {
    MT.settings.set('gantt-dates', undefined);
    MT.settings.set('gantt-key-show', true);
    MT.settings.set('gantt-key-counts', true);
    session.data.nodes.forEach(d => { d.visible = true; });
  });
  await launchView(page, 'gantt');
  await expect(rows().first()).toBeAttached();
});
const openPane = async () => {
  await view().locator('.settings-toggle').click();
  await expect(pane()).toBeVisible();
};

const visibleDated = () => page.evaluate(() => session.data.nodes.filter(d => d.visible && d.date).length);

test('opens on the first field of dates, drawn', async () => {
  await expect(rows()).toHaveCount(1);
  await expect(bars()).toHaveCount(await visibleDated());
  await expect(pane()).toBeHidden();
  await expect(view().locator('.view-message')).toBeHidden();
});

test('row labels stay readable, and rows scroll rather than shrink (#429)', async () => {
  const labels = view().locator('.y-axis .tick text');
  await expect.poll(() => labels.count()).toBeGreaterThan(20);
  const size = await labels.first().evaluate(el => parseFloat(getComputedStyle(el).fontSize));
  expect(size).toBeGreaterThanOrEqual(11);
  // Neighbouring labels are at least a label's height apart, so none overlap
  const boxes = await labels.evaluateAll(els => els.slice(0, 20).map(el => el.getBoundingClientRect().top));
  for (let i = 1; i < boxes.length; i++) expect(boxes[i] - boxes[i - 1]).toBeGreaterThanOrEqual(11);
  // There are more rows than fit, and the view scrolls to the rest
  const scroll = await view().locator('.gantt').evaluate(el => [el.scrollHeight, el.clientHeight]);
  expect(scroll[0]).toBeGreaterThan(scroll[1]);
});

test('without dates it says what to choose, and adding a date draws a bar per node that has it', async () => {
  await openPane();
  await rows().first().locator('a[title="Remove this date"]').click();
  await expect(rows()).toHaveCount(0);
  await expect(bars()).toHaveCount(0);
  await expect(view().locator('.view-message')).toBeVisible();
  await pane().locator('button', { hasText: 'Add Date' }).click();
  await expect(rows()).toHaveCount(1);
  await rows().first().locator('select').first().selectOption('date');
  await expect(bars()).toHaveCount(await visibleDated());
});

test('dates take their colours from the colour-blind-safe palette (#294)', async () => {
  await openPane();
  const colour = () => rows().last().locator('input[type=color]').inputValue();
  expect(await rows().first().locator('input[type=color]').inputValue()).toBe('#0072b2');
  await pane().locator('button', { hasText: 'Add Date' }).click();
  expect(await colour()).toBe('#e69f00');
  await rows().last().locator('a[title="Remove this date"]').click();
  await expect(rows()).toHaveCount(1);
});

test('a date\'s color and transparency apply to its bars', async () => {
  await openPane();
  await rows().first().locator('input[type=color]').evaluate(el => { el.value = '#ff0000'; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); });
  await expect(bars().first()).toHaveAttribute('fill', '#ff0000');
  await rows().first().locator('input[type=range]').fill('0.2');
  await expect.poll(() => bars().first().getAttribute('fill-opacity')).toBe('0.8');
});

test('redraws when nodes are hidden', async () => {
  await page.evaluate(() => {
    session.data.nodes.forEach((d, i) => { if (i < 50) d.visible = false; });
    MT.events.emit('node-visibility-change');
  });
  await expect(bars()).toHaveCount(await visibleDated());
  await page.evaluate(() => {
    session.data.nodes.forEach(d => { d.visible = true; });
    MT.events.emit('node-visibility-change');
  });
  await expect(bars()).toHaveCount(await visibleDated());
});

test('reopening the view restores the dates', async () => {
  await openPane();
  await rows().first().locator('input[type=color]').evaluate(el => { el.value = '#ff0000'; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); });
  await expect(bars().first()).toHaveAttribute('fill', '#ff0000');
  await closeView(page, 'gantt');
  await launchView(page, 'gantt');
  await expect(rows()).toHaveCount(1);
  await expect(bars()).toHaveCount(await visibleDated());
  await expect(bars().first()).toHaveAttribute('fill', '#ff0000');
});

test('exports a PNG', async () => {
  const modal = await openExport(page, view(), 'Export Gantt');
  await modal.getByPlaceholder('Filename').fill('gantt-test');
  const [download] = await Promise.all([page.waitForEvent('download'), modal.locator('button', { hasText: 'Export' }).click()]);
  expect(download.suggestedFilename()).toBe('gantt-test.png');
});

// The key (#555)
const key = () => view().locator('.gantt-key-wrapper');
const keyRows = () => key().locator('tbody tr');

test('the key names each date, its colour and how many nodes it draws, and follows the settings', async () => {
  await expect(key()).toBeVisible();
  await expect(key().locator('.legend-title')).toHaveText('Gantt Key');
  await expect(keyRows()).toHaveCount(1);
  await expect(keyRows().first().locator('td[data-value]')).toHaveText('Date');
  await expect(keyRows().first().locator('.legend-number')).toHaveText(String(await visibleDated()));
  await expect(keyRows().first().locator('.legend-swatch')).toHaveCSS('background-color', 'rgb(0, 114, 178)');
  await expect(keyRows().first().locator('.legend-swatch')).toHaveAttribute('aria-label', 'Date color');
  // It explains the bars and the dots
  await expect(key()).toContainText('a dot is a single day');
  // A second date gets a row; a range is named by both its fields
  await openPane();
  await pane().locator('button', { hasText: 'Add Date' }).click();
  await rows().last().locator('select[name="start"]').selectOption('date');
  await rows().last().locator('select[name="end"]').selectOption('date');
  await expect(keyRows()).toHaveCount(2);
  const fields = await page.evaluate(() => session.data.nodeFields.filter(f => !f.startsWith('_') && f !== 'date'));
  await rows().last().locator('select[name="end"]').selectOption(fields[0]);
  await expect(keyRows().last().locator('td[data-value]')).toHaveText(new RegExp('^Date to '));
  // The bars are drawn clear of the key
  const keyBox = await key().boundingBox();
  const right = await bars().evaluateAll(els => Math.max(...els.map(el => el.getBoundingClientRect().right)));
  expect(right).toBeLessThanOrEqual(keyBox.x + 1);
});

test('the key changes a date\'s colour and transparency without the settings, and the pane follows', async () => {
  await expect(pane()).toBeHidden();
  await keyRows().first().locator('.legend-swatch').click();
  const popover = page.locator('.legend-popover');
  await expect(popover).toBeVisible();
  await popover.locator('button[data-color="#e69f00"]').click();
  await expect(bars().first()).toHaveAttribute('fill', '#e69f00');
  await popover.locator('input[type=range]').evaluate(el => { el.value = '0.5'; el.dispatchEvent(new Event('change', { bubbles: true })); });
  await expect.poll(() => bars().first().getAttribute('fill-opacity')).toBe('0.5');
  await page.keyboard.press('Escape');
  await expect(keyRows().first().locator('.legend-swatch')).toHaveCSS('background-color', 'rgb(230, 159, 0)');
  await openPane();
  await expect(rows().first().locator('input[type=color]')).toHaveValue('#e69f00');
  await expect(rows().first().locator('input[type=range]')).toHaveValue('0.5');
});

test('a date renamed in the key keeps its name, and the key can be hidden and shown again', async () => {
  const name = keyRows().first().locator('td[data-value]');
  await name.dblclick();
  await page.keyboard.type('Onset');
  await page.keyboard.press('Tab');
  await expect(name).toHaveText('Onset');
  expect(await page.evaluate(() => MT.settings.get('gantt-dates')[0].label)).toBe('Onset');
  // Counts can be turned off from its menu
  await key().locator('.floater-menu-button').click();
  await key().locator('[data-action="counts"]').click();
  await expect(keyRows().first().locator('.legend-number')).toHaveCount(0);
  await page.evaluate(() => MT.settings.set('gantt-key-counts', true));
  // Hidden from its menu, it comes back from the settings pane
  await key().locator('.floater-menu-button').click();
  await key().locator('[data-action="hide"]').click();
  await expect(key()).toBeHidden();
  await openPane();
  const show = pane().getByLabel('Show the key');
  await expect(show).not.toBeChecked();
  await show.check();
  await expect(key()).toBeVisible();
  await expect(keyRows().first().locator('td[data-value]')).toHaveText('Onset');
});

test('an exported SVG carries the key', async () => {
  const modal = await openExport(page, view(), 'Export Gantt');
  await modal.getByPlaceholder('Filename').fill('gantt-key');
  await modal.locator('select').selectOption('svg');
  const [download] = await Promise.all([page.waitForEvent('download'), modal.locator('button', { hasText: 'Export' }).click()]);
  const text = require('fs').readFileSync(await download.path(), 'utf8');
  expect(text).toContain('gantt-key-export');
  expect(text).toMatch(/>Date<\/text>/);
  // And it's gone from the view once copied
  await expect(view().locator('svg .gantt-key-export')).toHaveCount(0);
});

test('removing a date removes its bars', async () => {
  // With dates to draw, the reopened view starts with its settings closed
  await expect(pane()).toBeHidden();
  await openPane();
  await rows().first().locator('a[title="Remove this date"]').click();
  await expect(rows()).toHaveCount(0);
  await expect(bars()).toHaveCount(0);
  expect(errors).toEqual([]);
});
