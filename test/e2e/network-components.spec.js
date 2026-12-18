// The network's clusters-by-size layout (#574): each component laid out on its own and packed with
// the largest at the top, the same small sizes together and the singletons at the bottom; kept
// across a threshold change; held still at once with reduced motion; and the force layout back.
const { test, expect } = require('@playwright/test');
const { watchErrors, loadNetworkFast } = require('./helpers');

let page, errors;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await loadNetworkFast(page);
  await page.waitForFunction(() => temp.network && temp.network.points.length > 0);
});
test.afterAll(() => page.close());
test.afterEach(async () => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.evaluate(() => MT.settings.set('network-layout', 'force'));
  await expect.poll(() => page.evaluate(() => temp.network.arrangement)).toBe(null);
});

const view = () => page.locator('.lm_content:has(button[title="Export Network"])').first();
const pane = () => view().locator('.left-pane');

// Each component's size and where its nodes are: their mean and how far the farthest is from it
const measure = () => page.evaluate(() => {
  const { arrangement, graph } = temp.network;
  const p = graph.getPointPositions();
  return arrangement.components.map(points => {
    let x = 0, y = 0;
    points.forEach(i => { x += p[2 * i]; y += p[2 * i + 1]; });
    x /= points.length;
    y /= points.length;
    const spread = Math.max(...points.map(i => Math.hypot(p[2 * i] - x, p[2 * i + 1] - y)));
    return { size: points.length, x, y, spread, ax: arrangement.attractors[2 * points[0]], ay: arrangement.attractors[2 * points[0] + 1] };
  });
});

test('arranges the clusters by size, the largest first and the singletons at the bottom', async () => {
  if (!await pane().isVisible()) await view().locator('button[title="Network Settings"]').click();
  await pane().locator('.nav-link', { hasText: 'Network' }).click();
  await pane().locator('button[data-bs-target="#network-controls-physics"]').click();
  const select = pane().getByLabel('Layout', { exact: true });
  await expect(select).toBeVisible();
  await select.selectOption({ label: 'Clusters by size' });
  expect(await page.evaluate(() => MT.settings.get('network-layout'))).toBe('components');
  await page.waitForFunction(() => temp.network.arrangement);
  // Let the forces lay out each component in its place, then hold it
  await page.waitForTimeout(3000);
  await page.evaluate(() => temp.network.graph.pause());
  const components = await measure();
  expect(components.length).toBeGreaterThan(1);
  expect(components.reduce((n, c) => n + c.size, 0)).toBe(await page.evaluate(() => temp.network.points.length));
  // Each component sits by its own place (pushed a little outwards by its neighbours)
  const sorted = components.slice().sort((a, b) => b.size - a.size);
  const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  for (const c of components) expect(Math.hypot(c.x - c.ax, c.y - c.ay)).toBeLessThan(150);
  // The largest is at the top left: anything placed higher is beside it, on its row. The
  // singletons are at the bottom, below every larger component. (cosmos.gl's y runs up the screen.)
  const largest = sorted[0];
  for (const c of components) if (c.ay > largest.ay) expect(c.ax).toBeGreaterThan(largest.ax);

  const singles = components.filter(c => c.size === 1), others = components.filter(c => c.size > 1);
  if (singles.length && others.length) {
    expect(Math.max(...singles.map(c => c.ay))).toBeLessThan(Math.min(...others.map(c => c.ay)));
  }
  // Components stay apart: two centres are further apart than the smaller one's nodes reach
  const big = sorted.filter(c => c.size > 2).slice(0, 6);
  for (let a = 0; a < big.length; a++) for (let b = a + 1; b < big.length; b++) {
    expect(gap(big[a], big[b])).toBeGreaterThan(Math.min(big[a].spread, big[b].spread));
  }
  expect(errors).toEqual([]);
});

test('a threshold change arranges the new components, keeping the same nodes on the graph', async () => {
  await page.evaluate(() => MT.settings.set('network-layout', 'components'));
  await page.waitForFunction(() => temp.network.arrangement);
  await page.evaluate(() => temp.network.graph.pause());
  const before = await page.evaluate(() => ({ count: temp.network.arrangement.components.length, p: Array.from(temp.network.graph.getPointPositions()) }));
  const threshold = await page.evaluate(() => MT.settings.get('link-threshold'));
  await page.evaluate(t => MT.settings.set('link-threshold', t / 3), threshold);
  await expect.poll(() => page.evaluate(() => temp.network.arrangement.components.length)).toBeGreaterThan(before.count);
  // The same nodes stay on the graph (their places kept on the GPU): the arrangement pulls them
  await page.evaluate(() => temp.network.graph.pause());
  const after = await page.evaluate(() => Array.from(temp.network.graph.getPointPositions()));
  expect(after.length).toBe(before.p.length);
  await page.evaluate(t => MT.settings.set('link-threshold', t), threshold);
  await expect.poll(() => page.evaluate(() => temp.network.arrangement.components.length)).toBe(before.count);
  expect(errors).toEqual([]);
});

test('with reduced motion the arrangement shows at once', async () => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.evaluate(() => MT.settings.set('network-layout', 'components'));
  await page.waitForFunction(() => temp.network.arrangement);
  // Every node starts in its component's place, and the layout is held still after a moment
  await expect.poll(() => page.evaluate(() => temp.network.graph.isSimulationRunning), { timeout: 5000 }).toBe(false);
  const far = await page.evaluate(() => {
    const { arrangement, graph } = temp.network;
    const p = graph.getPointPositions();
    // How far each node is from its component's place, against the room the component was given
    return arrangement.components.filter(points => {
      const ax = arrangement.attractors[2 * points[0]], ay = arrangement.attractors[2 * points[0] + 1];
      const room = 200 + 60 * Math.sqrt(points.length);
      return points.some(i => Math.hypot(p[2 * i] - ax, p[2 * i + 1] - ay) > room);
    }).length;
  });
  expect(far).toBe(0);
  expect(errors).toEqual([]);
});

test('back to the force layout, nothing pulls the nodes to their places', async () => {
  await page.evaluate(() => MT.settings.set('network-layout', 'components'));
  await page.waitForFunction(() => temp.network.arrangement);
  expect(await page.evaluate(() => temp.network.graph.config.simulationAttractor)).toBeGreaterThan(0);
  await page.evaluate(() => MT.settings.set('network-layout', 'force'));
  await expect.poll(() => page.evaluate(() => temp.network.arrangement)).toBe(null);
  expect(await page.evaluate(() => temp.network.graph.config.simulationAttractor)).toBe(0);
  expect(await page.evaluate(() => temp.network.graph.config.simulationGravity)).toBe(await page.evaluate(() => MT.settings.get('network-gravity')));
  expect(errors).toEqual([]);
});
