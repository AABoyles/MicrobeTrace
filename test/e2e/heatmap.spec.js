// The heatmap view: its settings, what they draw, restoring them, and export.
const fs = require('fs');
const { test, expect } = require('@playwright/test');
const { watchErrors, loadNetworkFast, launchView, closeView, openExport, untilStill } = require('./helpers');

let page, errors;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await loadNetworkFast(page);
  await launchView(page, 'heatmap');
});
test.afterAll(() => page.close());

const view = () => page.locator('.lm_content:has(.heatmap-plot)').first();
const pane = () => view().locator('.left-pane');
const widget = key => page.evaluate(key => session.style.widgets[key], key);
// The pane starts closed; tests that use it open it themselves, so each can run alone
async function ensurePane() {
  if (!await pane().isVisible()) await view().locator('.view-controls button').first().click();
  await expect(pane()).toBeVisible();
}
async function setToggle(text, on) {
  const box = pane().locator('label', { hasText: text }).locator('input');
  if (await box.isChecked() !== on) await pane().locator('label', { hasText: text }).click();
  await expect(box).toBeChecked({ checked: on });
}
const setHigh = color => pane().locator('input[data-setting="heatmap-color-high"]').evaluate((el, color) => {
  el.value = color;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}, color);
const labels = () => page.evaluate(() => session.data.nodes.map(d => String(d._id)));

// The matrix is worked out in a worker, so the cells can come after the view opens (a slow
// machine shows them): read the plot once it has them, not at a fixed moment, or the reads
// find nothing to read. The cells are a canvas (#620), read from its pixels and its transform.
const plot = async () => {
  await view().locator('.heatmap-svg .cells').waitFor();
  return view().locator('.heatmap-svg').evaluate(el => {
    const canvas = el.querySelector('.cells canvas');
    const m = new DOMMatrix(getComputedStyle(canvas).transform);
    const rect = el.querySelectorAll('.color-scale rect');
    return {
      size: [canvas.width, canvas.height],
      // Turned from its first row at the bottom, and first column at the left
      inverted: [m.a < 0, m.d > 0],
      colors: [rect[0], rect[255]].map(r => d3.color(r.getAttribute('fill')).formatHex()),
      xLabels: Array.from(el.querySelectorAll('.axis--x .tick text'), t => t.textContent),
      width: +el.getAttribute('width'),
      background: getComputedStyle(el.parentElement).backgroundColor
    };
  });
};
// The color of a cell, in the picture
const cell = async (row, column) => view().locator('.heatmap-svg .cells canvas').evaluate((canvas, [row, column]) => {
  const [r, g, b, a] = canvas.getContext('2d').getImageData(column, row, 1, 1).data;
  return a ? d3.rgb(r, g, b).formatHex() : null;
}, [row, column]);

test('draws the distance matrix', async () => {
  await expect.poll(async () => (await plot()).size).toEqual([310, 310]);
  const p = await plot();
  expect(p.inverted).toEqual([false, false]);
  expect(p.colors).toEqual(['#313695', '#a50026']);
  expect(p.xLabels).toEqual([]);
  // A node is at no distance from itself; a pair with no distance is clear, over the grey
  expect(await cell(5, 5)).toBe('#313695');
  expect(await cell(0, 309)).toBe(null);
});

test('pointing at a cell gives its pair and distance', async () => {
  const names = await labels();
  // The view may still be settling into its panel when this starts, and a pointer that lands
  // before the cells are in place is never moved again: so measure and point again until the
  // tooltip shows, stepping off first so each try is a fresh move
  let box;
  await expect.poll(async () => {
    box = await view().locator('.heatmap-svg .cells').boundingBox();
    await page.mouse.move(0, 0);
    // The middle of the bottom left cell
    await page.mouse.move(box.x + box.width / 620, box.y + box.height - box.height / 620);
    return page.locator('#tooltip').textContent();
  }).toBe(`${names[0]} and ${names[0]}: 0`);
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height - 2);
  await expect(page.locator('#tooltip')).toContainText(new RegExp(`^${names[0]} and `));
});

test('the settings pane opens and closes', async () => {
  const toggle = view().locator('.view-controls button').first();
  await toggle.click();
  await expect.poll(() => pane().evaluate(el => getComputedStyle(el).left)).toBe('0px');
  await toggle.click();
  await expect(pane()).toBeHidden();
  await toggle.click();
  await expect(pane()).toBeVisible();
});

test('inverting an axis reverses it', async () => {
  await ensurePane();
  await pane().locator('label', { hasText: 'X-Axis' }).click();
  await expect.poll(async () => (await plot()).inverted).toEqual([true, false]);
  expect(await widget('heatmap-invertX')).toBe(true);
  await expect(pane().locator('label', { hasText: 'X-Axis' }).locator('input')).toBeChecked();
  await pane().locator('label', { hasText: 'Y-Axis' }).click();
  await expect.poll(async () => (await plot()).inverted).toEqual([true, true]);
  await pane().locator('label', { hasText: 'Y-Axis' }).click();
  await expect.poll(async () => (await plot()).inverted).toEqual([true, false]);
  expect(await widget('heatmap-invertY')).toBe(false);
});

test('axis labels can be shown', async () => {
  await ensurePane();
  // The X axis is inverted, as the test above leaves it
  await setToggle('X-Axis', true);
  await setToggle('Y-Axis', false);
  await setToggle('Show', false);
  await pane().locator('label', { hasText: 'Show' }).click();
  const names = await labels();
  // (The X axis is inverted: its labels are written in order, and placed from the right)
  await expect.poll(async () => (await plot()).xLabels[0]).toBe(names[0]);
  expect(await widget('heatmap-axislabels-show')).toBe(true);
});

test('the color scheme applies', async () => {
  await ensurePane();
  await setHigh('#00ff00');
  await expect.poll(async () => (await plot()).colors[1]).toBe('#00ff00');
  expect(await widget('heatmap-color-high')).toBe('#00ff00');
});

test('the background color applies', async () => {
  await page.evaluate(() => (el => { el.value = '#000000'; el.dispatchEvent(new Event('change', { bubbles: true })); })(document.getElementById('background-color')));
  await expect.poll(async () => (await plot()).background).toBe('rgb(0, 0, 0)');
  await page.evaluate(() => (el => { el.value = '#ffffff'; el.dispatchEvent(new Event('change', { bubbles: true })); })(document.getElementById('background-color')));
});

test('reopening the view restores its settings', async () => {
  // The settings the tests above leave: X inverted, Y not, labels shown, a green high color
  await ensurePane();
  await setToggle('X-Axis', true);
  await setToggle('Y-Axis', false);
  await setToggle('Show', true);
  await setHigh('#00ff00');
  await expect.poll(async () => (await plot()).colors[1]).toBe('#00ff00');
  await closeView(page, 'heatmap');
  await launchView(page, 'heatmap');
  await expect.poll(async () => (await plot()).inverted).toEqual([true, false]);
  const p = await plot();
  expect(p.xLabels.length).toBeGreaterThan(10);
  expect(p.colors[1]).toBe('#00ff00');
  await expect(pane().locator('label', { hasText: 'X-Axis' }).locator('input')).toBeChecked();
  await expect(pane().locator('label', { hasText: 'Y-Axis' }).locator('input')).not.toBeChecked();
  await expect(pane().locator('label', { hasText: 'Show' }).locator('input')).toBeChecked();
  await expect(pane().locator('input[data-setting="heatmap-color-high"]')).toHaveValue('#00ff00');
});

// Its summary for screen readers counted the visible links by building an
// object for every pair of nodes (session.data.links), which crashed the tab
// at 10,000 sequences (#460); large-heatmap.spec.js opens it at that size
test('opening it builds no object for every link', async () => {
  await closeView(page, 'heatmap');
  await page.evaluate(() => {
    window.allLinksBuilt = 0;
    const getAllLinks = MT.getAllLinks;
    MT.getAllLinks = (...args) => { window.allLinksBuilt++; return getAllLinks(...args); };
  });
  await launchView(page, 'heatmap');
  await expect.poll(async () => (await plot()).size[0]).toBeGreaterThan(0);
  // The summary still counts the visible links' nodes, and is written again as they change
  await page.evaluate(() => MT.events.emit('link-visibility-change'));
  expect(await page.evaluate(() => window.allLinksBuilt)).toBe(0);
  await expect(view().locator('.view-summary')).toHaveText(/^Heatmap of the distances between [\d,]+ nodes\./);
});

test('the plot follows the panel size', async () => {
  const before = (await plot()).width;
  await page.setViewportSize({ width: 1000, height: 900 });
  await expect.poll(async () => (await plot()).width).toBeLessThan(before - 200);
  await page.setViewportSize({ width: 1400, height: 900 });
  await expect.poll(async () => (await plot()).width).toBe(before);
});

for (const filetype of ['png', 'csv']) {
  test(`exports ${filetype.toUpperCase()}`, async () => {
    const modal = await openExport(page, view(), 'Export Heatmap');
    await modal.getByPlaceholder('Filename').fill('heatmap-test');
    await modal.locator('select[name="export-filetype"]').selectOption(filetype);
    const [download] = await Promise.all([page.waitForEvent('download'), modal.locator('button', { hasText: 'Export' }).click()]);
    expect(download.suggestedFilename()).toBe('heatmap-test.' + filetype);
    await expect(modal).toBeHidden();
    expect(errors).toEqual([]);
  });
}

// The cells are a canvas on screen (#620), which an SVG file can't hold: the SVG export writes
// them as a picture, and the view keeps its own cells afterwards
test('the SVG export holds the cells as a picture, and the view keeps its own', async () => {
  const modal = await openExport(page, view(), 'Export Heatmap');
  await modal.getByPlaceholder('Filename').fill('heatmap-svg-test');
  await modal.locator('select[name="export-filetype"]').selectOption('svg');
  const [download] = await Promise.all([page.waitForEvent('download'), modal.locator('button', { hasText: 'Export' }).click()]);
  expect(download.suggestedFilename()).toBe('heatmap-svg-test.svg');
  const text = fs.readFileSync(await download.path(), 'utf8');
  expect(text).toMatch(/<image[^>]* href="data:image\/png;base64,/);
  expect(text).not.toContain('<canvas');
  await expect(modal).toBeHidden();
  await expect(view().locator('.heatmap-svg .cells canvas')).toBeVisible();
  await expect(view().locator('.heatmap-svg .export-cells')).toHaveCount(0);
  expect(errors).toEqual([]);
});

// A PHYLIP export read back by the PHYLIP reader gives the CSV export's distances (#313)
test('exports PHYLIP, square and lower, with the same distances as the CSV', async () => {
  const { read } = await import('../../src/formats/phylip.js');
  const save = async (filetype, extra) => {
    const modal = await openExport(page, view(), 'Export Heatmap');
    await modal.getByPlaceholder('Filename').fill('heatmap-test');
    await modal.locator('select[name="export-filetype"]').selectOption(filetype);
    if (extra) await modal.locator(`select[name="${extra[0]}"]`).selectOption(extra[1]);
    const [download] = await Promise.all([page.waitForEvent('download'), modal.locator('button', { hasText: 'Export' }).click()]);
    await expect(modal).toBeHidden();
    return [download.suggestedFilename(), fs.readFileSync(await download.path(), 'utf8')];
  };
  const [, csv] = await save('csv');
  const grid = csv.trim().split(/\r?\n/).slice(1).map(line => line.split(',').slice(1).map(v => v === '' ? null : Number(v)));
  const names = await labels();
  const [name, square] = await save('phylip');
  expect(name).toBe('heatmap-test.phy');
  const full = read(square);
  expect(full.shape).toBe('square');
  expect(full.names).toEqual(names);
  expect(full.rows.map(r => r.map(v => v === null ? null : v))).toEqual(grid.map(r => r.map(v => v === null ? null : v)));
  const [, lower] = await save('phylip', ['phylip-layout', 'lower']);
  const half = read(lower);
  expect(half.shape).toBe('lower');
  expect(half.rows.every((r, i) => r.every((v, j) => v === grid[i][j]))).toBe(true);
  expect(errors).toEqual([]);
});

// What the CSV export holds: the labels down the side, and the numbers (#375, #376)
const csvGrid = async () => {
  const modal = await openExport(page, view(), 'Export Heatmap');
  await modal.getByPlaceholder('Filename').fill('heatmap-test');
  await modal.locator('select[name="export-filetype"]').selectOption('csv');
  const [download] = await Promise.all([page.waitForEvent('download'), modal.locator('button', { hasText: 'Export' }).click()]);
  await expect(modal).toBeHidden();
  const rows = fs.readFileSync(await download.path(), 'utf8').trim().split(/\r?\n/).map(line => line.split(','));
  return { names: rows.slice(1).map(r => r[0]), values: rows.slice(1).map(r => r.slice(1).map(v => v === '' ? null : Number(v))) };
};

test('the Variable setting lists the numeric link fields and changes what is drawn', async () => {
  await ensurePane();
  const select = pane().locator('select[data-setting="heatmap-variable"]');
  await expect(pane().getByLabel('Variable')).toBeVisible();
  const options = await select.locator('option').evaluateAll(list => list.map(o => o.value));
  expect(options).toEqual(['', ...await page.evaluate(() => MT.numericLinkFields())]);
  expect(options).toContain('distance');
  // Another field than the network's distance metric
  const other = options.find(v => v && v !== 'tn93');
  const expected = await page.evaluate(async other => {
    const dm = await MT.getDM(undefined, { metric: other });
    const n = Math.sqrt(dm.length);
    return Array.from(dm.subarray(0, n), v => v === v ? v : null);
  }, other);
  await select.selectOption(other);
  expect(await widget('heatmap-variable')).toBe(other);
  await expect(view().locator('.color-scale > text')).toHaveText(await page.evaluate(f => MT.titleize(f), other));
  await expect.poll(async () => (await csvGrid()).values[0]).toEqual(expected);
  expect(errors).toEqual([]);
  await select.selectOption('');
  expect(await widget('heatmap-variable')).toBe('');
  await expect(view().locator('.color-scale > text')).toHaveText(await page.evaluate(() => MT.titleize(MT.settings.get('link-sort-variable'))));
});

test('the Order setting changes the row order, and exports follow it', async () => {
  await ensurePane();
  const select = pane().locator('select[data-setting="heatmap-order"]');
  await expect(pane().getByLabel('Order')).toBeVisible();
  const loaded = await labels();
  expect((await csvGrid()).names).toEqual(loaded);
  const clusters = await page.evaluate(() => Object.fromEntries(session.data.nodes.map(d => [String(d._id), d.cluster])));
  for (const method of ['cluster', 'similarity', 'tree']) {
    await select.selectOption(method);
    expect(await widget('heatmap-order')).toBe(method);
    // (The tree is built the first time it is asked for. Clusters of one may leave the order as loaded.)
    if (method !== 'cluster') await expect.poll(async () => (await csvGrid()).names, { timeout: 60000 }).not.toEqual(loaded);
    // (Read until the grid stops changing, so the cluster order is read after it is applied)
    else await untilStill(page, async () => (await csvGrid()).names);
    const { names, values } = await csvGrid();
    expect([...names].sort()).toEqual([...loaded].sort());
    // The matrix was reordered with the labels: the diagonal is still zero
    expect(values.every((row, i) => row[i] === 0)).toBe(true);
    if (method === 'cluster') {
      // Each cluster's nodes run together
      const seen = [];
      names.forEach(name => { if (seen[seen.length - 1] !== clusters[name]) seen.push(clusters[name]); });
      expect(seen.length).toBe(new Set(seen).size);
    }
  }
  await select.selectOption('loaded');
  await expect.poll(async () => (await csvGrid()).names).toEqual(loaded);
  expect(errors).toEqual([]);
});
