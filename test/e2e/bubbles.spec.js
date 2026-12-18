// The bubbles view: a bubble per node, grouping by variables, size, selection,
// colors, redraws and export.
const { test, expect } = require('@playwright/test');
const { watchErrors, loadNetworkFast, launchView, closeView, openExport, untilStill } = require('./helpers');

let page, errors;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await loadNetworkFast(page);
  await launchView(page, 'bubbles');
});
test.afterAll(() => page.close());

const view = () => page.locator('.lm_content:has(button[title="Export Bubbles"])').first();
const pane = () => view().locator('.left-pane');
const bubbles = () => view().locator('svg circle');
const set = (key, value) => page.evaluate(([key, value]) => MT.settings.set(key, value), [key, value]);
const visible = () => page.evaluate(() => session.data.nodes.filter(d => d.visible).length);

test('draws a bubble per visible node', async () => {
  await expect(bubbles()).toHaveCount(await visible());
});

test('grouping by a variable labels its values', async () => {
  await view().locator('button[title="Bubbles Settings"]').click();
  await expect(pane()).toBeVisible();
  await pane().locator('a', { hasText: 'Layout' }).click();
  await pane().locator('select[data-setting="bubble-x"]').selectOption('state');
  const states = await page.evaluate(() => Array.from(new Set(session.data.nodes.filter(d => d.visible).map(d => d.state == null ? '' : '' + d.state))).sort());
  await expect.poll(() => view().locator('svg .xtitle').allTextContents().then(t => t.sort())).toEqual(states);
  await expect(view().locator('svg .x-label')).toHaveText('State');
  // The bubbles settle into columns, Georgia's left of Utah's
  await expect.poll(() => page.evaluate(() => {
    const x = state => {
      const circles = Array.from(document.querySelectorAll('svg circle')).filter(c => d3.select(c).datum().node.state === state);
      return circles.reduce((s, c) => s + +c.getAttribute('cx'), 0) / circles.length;
    };
    return x('Georgia') < x('Utah');
  }), { timeout: 15000 }).toBe(true);
  await pane().locator('select[data-setting="bubble-x"]').selectOption('None');
  await expect(view().locator('svg .xtitle')).toHaveCount(0);
});

test('the size setting applies', async () => {
  await set('bubble-size', 9);
  await expect(bubbles().first()).toHaveAttribute('r', '9');
});

test('clicking a bubble selects its node', async () => {
  const color = await page.evaluate(() => session.style.widgets['selected-color']);
  await bubbles().first().dispatchEvent('click');
  await expect.poll(() => page.evaluate(() => session.data.nodes.filter(d => d.selected).length)).toBe(1);
  await expect.poll(() => view().locator('svg circle[stroke="' + color + '"]').count()).toBe(1);
  await page.evaluate(() => { session.data.nodes.forEach(d => d.selected = false); MT.events.emit('node-selection-change'); });
  await expect.poll(() => view().locator('svg circle[stroke="' + color + '"]').count()).toBe(0);
});

test('follows the node color', async () => {
  await page.evaluate(() => { session.style.widgets['node-color'] = '#00ff00'; MT.events.emit('node-color-change'); });
  await expect.poll(() => bubbles().first().getAttribute('fill')).toBe('#00ff00');
});

test('redraws when nodes are hidden', async () => {
  await page.evaluate(() => {
    session.data.nodes.forEach((d, i) => { if (i < 50) d.visible = false; });
    MT.events.emit('node-visibility-change');
  });
  await expect(bubbles()).toHaveCount(await visible());
  await page.evaluate(() => {
    session.data.nodes.forEach(d => { d.visible = true; });
    MT.events.emit('node-visibility-change');
  });
  await expect(bubbles()).toHaveCount(await visible());
});

test('reopening the view restores its settings', async () => {
  await set('bubble-size', 9);
  await expect(bubbles().first()).toHaveAttribute('r', '9');
  await closeView(page, 'bubbles');
  await launchView(page, 'bubbles');
  await expect(bubbles()).toHaveCount(await visible());
  await expect(bubbles().first()).toHaveAttribute('r', '9');
});

test('exports a PNG', async () => {
  const modal = await openExport(page, view(), 'Export Bubbles');
  await modal.getByPlaceholder('Filename').fill('bubbles-test');
  const [download] = await Promise.all([page.waitForEvent('download'), modal.locator('button', { hasText: 'Export' }).click()]);
  expect(download.suggestedFilename()).toBe('bubbles-test.png');
  expect(errors).toEqual([]);
});

// One big group among small ones (#512): it used to spread over its neighbours' places, and
// their bubbles, starting in the middle, were caught inside it, held there by the bubbles round
// them. Each group now has room for its size, bubbles pass through others on the way to their
// own, and each header follows its group. Large bubbles, as in the report
test('a big group neither covers nor traps its neighbours, and each header stays over its group', { tag: '@slow' }, async ({ browser }) => {
  const fresh = await browser.newPage();
  const freshErrors = watchErrors(fresh);
  await fresh.goto('/index.html');
  await fresh.click('#accept-agreement');
  // The big group second, between two small ones
  const groups = [['B', 8], ['A', 200], ['C', 12], ['D', 6], ['E', 15], ['F', 9], ['G', 7], ['H', 11], ['I', 10]];
  const rows = ['id,group'];
  for (const [g, k] of groups) for (let i = 0; i < k; i++) rows.push(`${g}${i},${g}`);
  await fresh.setInputFiles('#data-files', { name: 'groups.csv', mimeType: 'text/csv', buffer: Buffer.from(rows.join('\n')) });
  await expect(fresh.locator('#file-table .file-table-row')).toHaveCount(1);
  await fresh.click('#launch');
  await fresh.waitForFunction(() => session.data.nodes.length === 278 && document.getElementById('number-of-nodes').textContent !== '', null, { timeout: 60000 });
  await fresh.waitForFunction(() => layout.contentItems.some(i => i.componentType === 'network') && !layout.contentItems.some(i => i.componentType === 'files'));
  // The bubbles alone, so they have the whole window
  await fresh.evaluate(() => { layout.contentItems.filter(i => i.componentType === 'network').forEach(i => i.remove()); MT.launchView('bubbles'); });
  await fresh.waitForFunction(() => document.querySelectorAll('svg.bubbles circle').length === 278 && +document.querySelector('svg.bubbles').getAttribute('width') > 1000);
  await fresh.evaluate(() => { MT.settings.set('bubble-size', 12); MT.settings.set('bubble-x', 'group'); });
  // Along one axis: bubbles well inside another group's span, how far each header is from its
  // group's middle, bubbles partly out of sight, and the groups' order
  const layoutNow = (axis = 'x') => fresh.evaluate(axis => {
    const svg = document.querySelector('svg.bubbles');
    const at = axis === 'x' ? 'cx' : 'cy';
    const circles = Array.from(svg.querySelectorAll('circle')).map(c => ({ g: d3.select(c).datum().node.group, p: +c.getAttribute(at), x: +c.getAttribute('cx'), y: +c.getAttribute('cy'), r: +c.getAttribute('r') }));
    const spans = {}, sums = {}, counts = {};
    for (const { g, p } of circles) {
      const s = spans[g] || (spans[g] = [Infinity, -Infinity]);
      s[0] = Math.min(s[0], p);
      s[1] = Math.max(s[1], p);
      sums[g] = (sums[g] || 0) + p;
      counts[g] = (counts[g] || 0) + 1;
    }
    const caught = circles.filter(({ g, p, r }) => Object.entries(spans).some(([h, [lo, hi]]) => h !== g && p > lo + r && p < hi - r)).length;
    const off = Array.from(svg.querySelectorAll('.' + axis + 'title')).map(t => Math.abs(+t.getAttribute(axis) - sums[t.textContent] / counts[t.textContent]));
    const [width, height] = ['width', 'height'].map(a => +svg.getAttribute(a));
    const outside = circles.filter(({ x, y, r }) => x < r - 0.5 || x > width - r + 0.5 || y < r - 0.5 || y > height - r + 0.5).length;
    return { caught, off: Math.max(...off), outside, order: Object.keys(spans).sort((a, b) => spans[a][0] - spans[b][0]).join(''), at: circles.map(c => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ') };
  }, axis);
  const settles = async (axis, order) => {
    // (It settles within a few seconds)
    await expect.poll(async () => (await layoutNow(axis)).caught, { timeout: 20000 }).toBe(0);
    // Read until the layout stops moving (the positions are part of the reading)
    const settled = await untilStill(fresh, () => layoutNow(axis));
    expect(settled.caught, axis).toBe(0);
    expect(settled.off, axis).toBeLessThan(1);
    expect(settled.outside, axis).toBe(0);
    expect(settled.order, axis).toBe(order);
  };
  await settles('x', 'ABCDEFGHI');
  // Bigger still, there isn't room for them round: each is a band, still apart and in sight
  await fresh.evaluate(() => MT.settings.set('bubble-size', 15));
  await settles('x', 'ABCDEFGHI');
  // Down the y axis (numbers go up it, but these are names, in order down it)
  await fresh.evaluate(() => { MT.settings.set('bubble-x', 'None'); MT.settings.set('bubble-size', 12); MT.settings.set('bubble-y', 'group'); });
  await settles('y', 'ABCDEFGHI');
  // With reduced motion it is laid out at once, the same way
  await fresh.emulateMedia({ reducedMotion: 'reduce' });
  await fresh.evaluate(() => { MT.settings.set('bubble-y', 'None'); MT.settings.set('bubble-x', 'group'); });
  const still = await layoutNow('x');
  expect(still.caught).toBe(0);
  expect(still.off).toBeLessThan(1);
  expect(still.outside).toBe(0);
  expect(freshErrors).toEqual([]);
  await fresh.close();
});
