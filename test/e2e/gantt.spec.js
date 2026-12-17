// The Gantt view: adding, changing and removing dates, their colors, redraws,
// restoring and export.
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

test('removing a date removes its bars', async () => {
  // With dates to draw, the reopened view starts with its settings closed
  await expect(pane()).toBeHidden();
  await openPane();
  await rows().first().locator('a[title="Remove this date"]').click();
  await expect(rows()).toHaveCount(0);
  await expect(bars()).toHaveCount(0);
  expect(errors).toEqual([]);
});
