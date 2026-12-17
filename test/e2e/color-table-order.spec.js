// A color table's order (#623): the values are listed, and given their colors and transparencies,
// in one order, which the headings' sort sets. A transparency set from a sorted table goes to the
// value its row shows, and still does after the color maps are rebuilt.
const { test, expect } = require('@playwright/test');
const { watchErrors, loadNetwork } = require('./helpers');

let page, errors;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await loadNetwork(page);
});
test.afterAll(() => page.close());

const rows = () => page.evaluate(() => Array.from(document.querySelectorAll('#node-color-table tbody tr'), tr => ({
  value: tr.querySelector('td[data-value]').dataset.value,
  count: tr.cells[tr.cells.length - 1].textContent
})));

test('a color table lists its values by count, and a sort by name lists them by name (#623)', async () => {
  await page.evaluate(() => MT.settings.set('node-color-variable', 'state'));
  await expect.poll(async () => (await rows()).length).toBeGreaterThan(1);
  // The default sorts by name and then by count, so the count decides
  const byCount = await rows();
  const counts = byCount.map(r => Number(r.count.replace(/,/g, '')));
  expect(counts).toEqual([...counts].sort((a, b) => b - a));
  // Sorted by name alone, the names are in order
  await page.evaluate(() => { MT.settings.set('node-color-table-counts-sort', ''); MT.settings.set('node-color-table-name-sort', 'ASC'); MT.settings.set('node-color-variable', 'state'); });
  await expect.poll(async () => {
    const values = (await rows()).map(r => r.value);
    return JSON.stringify(values) === JSON.stringify([...values].sort());
  }).toBe(true);
  await page.evaluate(() => { MT.settings.set('node-color-table-name-sort', 'ASC'); MT.settings.set('node-color-table-counts-sort', 'DESC'); });
  expect(errors).toEqual([]);
});

test('a transparency set from a name-sorted table is the value its row shows (#623)', async () => {
  await page.evaluate(() => { MT.settings.set('node-color-table-counts-sort', ''); MT.settings.set('node-color-table-name-sort', 'ASC'); MT.settings.set('node-color-variable', 'state'); });
  await expect.poll(async () => (await rows()).length).toBeGreaterThan(1);
  // The row whose place in the table differs from its place in the color map
  const target = await page.evaluate(() => {
    const order = Object.keys(MT.createNodeColorMap());
    const tr = Array.from(document.querySelectorAll('#node-color-table tbody tr')).find(row => {
      const value = row.querySelector('td[data-value]').dataset.value;
      return order.indexOf(value) !== Array.from(document.querySelectorAll('#node-color-table tbody tr')).indexOf(row);
    });
    return tr ? tr.querySelector('td[data-value]').dataset.value : null;
  });
  expect(target).not.toBeNull();
  await page.locator(`#node-color-table tbody td[data-value="${target}"]`).locator('xpath=ancestor::tr').locator('.legend-swatch').click();
  const opacity = page.locator('input[type="range"][aria-label="Opacity"]');
  await opacity.fill('0.5');
  await opacity.dispatchEvent('change');
  // The color map is rebuilt from the session, as it is when the data changes
  const alpha = await page.evaluate(value => { MT.createNodeColorMap(); return temp.style.nodeAlphaMap(value); }, target);
  expect(alpha).toBe(0.5);
  const others = await page.evaluate(value => Object.keys(MT.createNodeColorMap()).filter(v => v !== value).map(v => temp.style.nodeAlphaMap(v)), target);
  expect(others.every(a => a === 1)).toBe(true);
  await page.evaluate(() => { MT.settings.set('node-color-table-name-sort', 'ASC'); MT.settings.set('node-color-table-counts-sort', 'DESC'); });
  expect(errors).toEqual([]);
});
