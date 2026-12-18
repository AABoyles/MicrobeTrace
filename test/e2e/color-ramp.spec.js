// Coloring nodes by a numeric field with a continuous ramp (#571): the colors run along the
// field's range, the legend is a gradient with its values labelled, nodes with no value get a
// color of their own, the ramp's settings show only for a numeric field, and numbers that are
// codes can still be categories.
const { test, expect } = require('@playwright/test');
const { watchErrors, loadNetworkFast } = require('./helpers');

let page, errors;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await loadNetworkFast(page);
});
test.afterAll(() => page.close());

const legend = '#node-color-table';
const reset = () => page.evaluate(() => {
  ['node-color-numeric', 'node-color-scheme', 'node-color-ramp-scale', 'node-color-missing'].forEach(key => MT.settings.set(key, MT.defaultWidgets[key]));
  MT.settings.set('node-color-variable', 'None');
});

test('a numeric field colors the nodes along a ramp, and its legend is a gradient with labelled ends (#571)', async () => {
  await reset();
  await page.evaluate(() => MT.settings.set('node-color-variable', 'lat'));
  const bar = page.locator(`${legend} .legend-ramp`);
  await expect(bar).toHaveCount(1);
  await expect(bar).toHaveAttribute('role', 'img');
  await expect(bar).toHaveAttribute('aria-label', /^Viridis ramp, linear, from .+ to .+/);
  expect(await bar.evaluate(el => getComputedStyle(el).backgroundImage)).toContain('linear-gradient');
  // One row for the ramp (and one for nodes with no value, if any), not one per value
  expect(await page.locator(`${legend} tbody tr`).count()).toBeLessThanOrEqual(2);
  const ticks = await page.locator(`${legend} .legend-ramp-ticks span`).allTextContents();
  expect(ticks.length).toBeGreaterThanOrEqual(2);
  // The least and greatest values get the ramp's ends, and every view reads them from nodeColorMap
  const ends = await page.evaluate(() => {
    const values = session.data.nodes.map(d => d.lat).filter(v => typeof v === 'number');
    const min = Math.min(...values), max = Math.max(...values);
    return { low: temp.style.nodeColorMap(min), high: temp.style.nodeColorMap(max), ramp: !!temp.style.nodeColorRamp };
  });
  expect(ends).toEqual({ low: '#440154', high: '#fde725', ramp: true });
  // The ramp's settings show; the colors of the stops only for that scheme
  await expect(page.locator('.node-color-numeric-row')).toHaveJSProperty('hidden', false);
  expect(await page.locator('.node-color-ramp-row').evaluateAll(rows => rows.every(r => !r.hidden))).toBe(true);
  expect(await page.locator('.node-color-stops-row').evaluateAll(rows => rows.every(r => r.hidden))).toBe(true);
  await page.evaluate(() => MT.settings.set('node-color-scheme', 'stops'));
  expect(await page.locator('.node-color-stops-row').evaluateAll(rows => rows.every(r => !r.hidden))).toBe(true);
  await expect(bar).toHaveAttribute('aria-label', /^Low, medium and high ramp/);
  expect(await page.evaluate(() => temp.style.nodeColorMap(Math.max(...session.data.nodes.map(d => d.lat).filter(v => typeof v === 'number'))))).toBe('#a50026');
  expect(errors).toEqual([]);
});

test('the ramp can be by rank or on a log scale, and changes with its settings (#571)', async () => {
  await reset();
  await page.evaluate(() => { MT.settings.set('node-color-variable', 'lat'); MT.settings.set('node-color-ramp-scale', 'quantile'); });
  await expect(page.locator(`${legend} .legend-ramp`)).toHaveAttribute('aria-label', /by rank/);
  expect(await page.evaluate(() => temp.style.nodeColorRamp.scale)).toBe('quantile');
  await page.evaluate(() => MT.settings.set('node-color-ramp-scale', 'log'));
  await expect(page.locator(`${legend} .legend-ramp`)).toHaveAttribute('aria-label', /log scale/);
  expect(errors).toEqual([]);
});

test('nodes with no value get the missing color, which their legend row sets (#571)', async () => {
  await reset();
  await page.evaluate(() => {
    // A field of the user's own, with values for some nodes only
    session.data.nodes.forEach((d, i) => { d.score = i % 4 === 0 ? '' : i; });
    MT.settings.set('node-color-variable', 'score');
  });
  const empty = page.locator(`${legend} tbody tr`).filter({ hasText: '(Empty)' });
  await expect(empty).toHaveCount(1);
  expect(await page.evaluate(() => temp.style.nodeColorMap(''))).toBe('#bdbdbd');
  await page.evaluate(() => MT.settings.set('node-color-missing', '#ff0000'));
  await expect(page.locator(`${legend} tbody tr`).filter({ hasText: '(Empty)' })).toHaveCount(1);
  expect(await page.evaluate(() => temp.style.nodeColorMap(''))).toBe('#ff0000');
  // Its swatch opens the color popover, as the other legends' do
  await page.locator(`${legend} tbody tr`).filter({ hasText: '(Empty)' }).locator('.legend-swatch').click();
  await expect(page.locator('.legend-popover')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.evaluate(() => { MT.settings.set('node-color-variable', 'None'); session.data.nodes.forEach(d => { delete d.score; }); });
  expect(errors).toEqual([]);
});

test('numbers that are codes can be categories, and text fields never show the ramp settings (#571)', async () => {
  await reset();
  await page.evaluate(() => { MT.settings.set('node-color-numeric', 'categories'); MT.settings.set('node-color-variable', 'lat'); });
  await expect(page.locator(`${legend} .legend-ramp`)).toHaveCount(0);
  expect(await page.locator(`${legend} tbody td[data-value]`).count()).toBeGreaterThan(2);
  await expect(page.locator('.node-color-numeric-row')).toHaveJSProperty('hidden', false);
  expect(await page.locator('.node-color-ramp-row').evaluateAll(rows => rows.every(r => r.hidden))).toBe(true);
  await page.evaluate(() => { MT.settings.set('node-color-numeric', 'ramp'); MT.settings.set('node-color-variable', 'state'); });
  await expect(page.locator(`${legend} tbody td[data-value]`).first()).toBeAttached();
  await expect(page.locator('.node-color-numeric-row')).toHaveJSProperty('hidden', true);
  await reset();
  expect(errors).toEqual([]);
});
