// The network and the search box (#575): a found node is brought to the middle of the view and
// ringed by a halo that pulses until the user touches the view (or stays still with reduced
// motion), and the search steps through several matches. Dragging a node warms the layout so its
// neighbours follow, unless every node is pinned or reduced motion is preferred (#556).
const { test, expect } = require('@playwright/test');
const { watchErrors, loadNetworkFast, showSearch } = require('./helpers');

let page, errors;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await loadNetworkFast(page);
  await page.waitForFunction(() => temp.network && temp.network.graph && temp.network.points.length > 0);
});
test.afterAll(() => page.close());

test.afterEach(async () => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.evaluate(() => {
    MT.clearSearch();
    session.data.nodes.forEach(d => { d.selected = false; });
    MT.events.emit('node-selection-change');
  });
});

const halo = () => page.evaluate(() => temp.network.halo);
// How far, in pixels, point i is from the middle of the network's canvas
const offCentre = id => page.evaluate(id => {
  const { graph, points } = temp.network;
  const i = points.findIndex(d => d._id === id);
  const p = graph.getPointPositions();
  const [x, y] = graph.spaceToScreenPosition([p[2 * i], p[2 * i + 1]]);
  const box = document.querySelector('.network-cosmos');
  return Math.hypot(x - box.clientWidth / 2, y - box.clientHeight / 2);
}, id);
// The visible nodes whose ID contains text, in the data's order
const matching = text => page.evaluate(text => session.data.nodes.filter(d => d.visible && d._id.includes(text)).map(d => d._id), text);

// The layout is held still, so that what the view centres on stays put
const holdLayout = () => page.evaluate(() => temp.network.graph.pause());

test('a search brings its first match to the middle and rings it, and steps through the rest', async () => {
  await holdLayout();
  await showSearch(page);
  const ids = await matching('S12');
  expect(ids.length).toBeGreaterThan(2);
  await page.fill('#search', 'S12');
  // The first match, once the user stops typing
  await expect.poll(async () => (await halo()).id).toBe(ids[0]);
  await expect(page.locator('#search-count')).toHaveText(`1 of ${ids.length}`);
  expect((await halo()).animating).toBe(true);
  await expect.poll(() => offCentre(ids[0])).toBeLessThan(20);
  await expect.poll(() => page.evaluate(() => temp.network.drawn.halo)).toBe(1);
  // Next, Enter and Shift+Enter move through them
  await page.getByRole('button', { name: 'Next match' }).click();
  await expect.poll(async () => (await halo()).id).toBe(ids[1]);
  await expect(page.locator('#search-count')).toHaveText(`2 of ${ids.length}`);
  await expect.poll(() => offCentre(ids[1])).toBeLessThan(20);
  await page.locator('#search').press('Enter');
  await expect.poll(async () => (await halo()).id).toBe(ids[2]);
  await page.locator('#search').press('Shift+Enter');
  await expect.poll(async () => (await halo()).id).toBe(ids[1]);
  // Previous from the first goes round to the last
  await page.getByRole('button', { name: 'Previous match' }).click();
  await page.getByRole('button', { name: 'Previous match' }).click();
  await expect.poll(async () => (await halo()).id).toBe(ids[ids.length - 1]);
  // A hand on the view stops the pulse, and the halo stays
  await page.locator('.network-view').dispatchEvent('pointerdown');
  await expect.poll(async () => (await halo()).animating).toBe(false);
  expect((await halo()).index).not.toBeUndefined();
  // Clearing the search takes it away
  await page.fill('#search', '');
  await expect.poll(async () => (await halo()).id).toBeNull();
  await expect(page.locator('#search-count')).toHaveText('');
  await expect(page.getByRole('button', { name: 'Next match' })).toBeDisabled();
  expect(errors).toEqual([]);
});

test('the halo stands out against the node, and goes when the node is no longer selected', async () => {
  await holdLayout();
  await showSearch(page);
  const [id] = await matching('S7');
  await page.evaluate(() => MT.search('S7'));
  await expect.poll(async () => (await halo()).id).toBe(id);
  // Black next to a light fill, white next to a dark one
  const colors = fill => page.evaluate(fill => {
    MT.settings.set('node-color-variable', 'None');
    MT.settings.set('node-color', fill);
    MT.events.emit('node-color-change');
    return new Promise(resolve => requestAnimationFrame(() => resolve(null)));
  }, fill);
  await colors('#ffff00');
  await expect.poll(async () => (await halo()).colors[0]).toBe('#000000');
  await colors('#1f1f7f');
  await expect.poll(async () => (await halo()).colors[0]).toBe('#ffffff');
  // Clicking elsewhere (clearing the selection) takes the halo away with it
  await page.evaluate(() => { session.data.nodes.forEach(d => { d.selected = false; }); MT.events.emit('node-selection-change'); });
  await expect.poll(async () => (await halo()).index).toBeUndefined();
  await expect.poll(() => page.evaluate(() => temp.network.drawn.halo)).toBe(0);
  await page.evaluate(() => MT.settings.set('node-color', MT.defaultWidgets['node-color']));
  expect(errors).toEqual([]);
});

test('with reduced motion the halo is still, and the view still moves to the match', async () => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await holdLayout();
  await showSearch(page);
  const ids = await matching('S13');
  await page.evaluate(() => MT.search('S13'));
  await expect.poll(async () => (await halo()).id).toBe(ids[0]);
  expect((await halo()).animating).toBe(false);
  await expect.poll(() => page.evaluate(() => temp.network.drawn.halo)).toBe(1);
  await expect.poll(() => offCentre(ids[0])).toBeLessThan(20);
  expect(errors).toEqual([]);
});

// Drags point i by (dx, dy) on the page, calling during() while the button is down
async function drag(i, dx, dy, during) {
  const [x, y] = await page.evaluate(i => {
    const { graph } = temp.network;
    const p = graph.getPointPositions();
    const [sx, sy] = graph.spaceToScreenPosition([p[2 * i], p[2 * i + 1]]);
    const box = document.querySelector('.network-cosmos').getBoundingClientRect();
    return [box.left + sx, box.top + sy];
  }, i);
  await page.mouse.move(x, y);
  // (cosmos.gl finds the point under the pointer on its next frames)
  await expect.poll(() => page.evaluate(() => temp.network.graph.store.hoveredPoint !== undefined)).toBe(true);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 5 });
  await page.mouse.move(x + dx, y + dy, { steps: 5 });
  if (during) await during();
  await page.mouse.up();
}

// A point with links, inside the view
const linkedPoint = () => page.evaluate(() => {
  const { graph, points, links } = temp.network;
  const box = document.querySelector('.network-cosmos');
  const p = graph.getPointPositions();
  const linked = new Set(links.flatMap(l => [l.source, l.target]));
  return points.findIndex((d, i) => {
    if (!linked.has(d._id)) return false;
    const [x, y] = graph.spaceToScreenPosition([p[2 * i], p[2 * i + 1]]);
    return x > 80 && y > 80 && x < box.clientWidth - 80 && y < box.clientHeight - 80;
  });
});

test('dragging a node warms the layout, so its neighbours follow, and lets it settle after', async () => {
  await page.evaluate(() => temp.network.fit(0));
  await holdLayout();
  expect(await page.evaluate(() => temp.network.graph.isSimulationRunning)).toBe(false);
  const i = await linkedPoint();
  expect(i).toBeGreaterThanOrEqual(0);
  await drag(i, 60, 40, async () => {
    expect(await page.evaluate(() => temp.network.dragging)).toBe(true);
    await expect.poll(() => page.evaluate(() => temp.network.graph.isSimulationRunning)).toBe(true);
  });
  expect(await page.evaluate(() => temp.network.dragging)).toBe(false);
  // The layout runs on after the drag, to settle in its own time
  expect(await page.evaluate(() => temp.network.graph.isSimulationRunning)).toBe(true);
  await holdLayout();
  expect(errors).toEqual([]);
});

test('dragging leaves the layout still when every node is pinned', async () => {
  await page.evaluate(() => temp.network.fit(0));
  await holdLayout();
  await page.evaluate(() => temp.network.pinAll());
  await expect.poll(() => page.evaluate(() => temp.network.points.every(d => d.fixed))).toBe(true);
  await holdLayout();
  const i = await linkedPoint();
  await drag(i, 60, 40, async () => {
    expect(await page.evaluate(() => temp.network.dragging)).toBe(false);
    expect(await page.evaluate(() => temp.network.graph.isSimulationRunning)).toBe(false);
  });
  // The dragged node stays pinned, where it was dropped
  expect(await page.evaluate(i => temp.network.points[i].fixed, i)).toBe(true);
  await page.evaluate(() => temp.network.pinAll());
  await expect.poll(() => page.evaluate(() => temp.network.points.some(d => d.fixed))).toBe(false);
  await holdLayout();
  expect(errors).toEqual([]);
});
