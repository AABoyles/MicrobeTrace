// The search's current match in the views other than the network (#654): the tree pans its leaf
// to the middle and rings it, the map pans (or turns the globe) to the node's place and rings it,
// the table scrolls its row into sight and marks it, the bubbles and the scatterplot ring it, and
// the Gantt chart scrolls to its row and marks it. Reduced motion moves at once (#191), and a
// match a view doesn't draw (no place) moves nothing.
const { test, expect } = require('@playwright/test');
const { watchErrors, loadNetworkFast, launchView, closeView } = require('./helpers');

let page, errors;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  await page.setViewportSize({ width: 1400, height: 900 });
  errors = watchErrors(page);
  await loadNetworkFast(page);
  await page.evaluate(() => temp.network && temp.network.graph && temp.network.graph.pause());
});
test.afterAll(() => page.close());

test.afterEach(async () => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.evaluate(() => {
    MT.clearSearch();
    session.data.nodes.forEach(d => { d.selected = false; d.visible = true; });
    MT.events.emit('node-selection-change');
  });
  for (const view of ['phylogenetic_tree', 'geo_map', 'table', 'bubbles', 'graph', 'gantt']) await closeView(page, view);
  expect(errors).toEqual([]);
});

// Searches for text, and returns the matches' IDs in the order the search steps through them
const search = text => page.evaluate(text => {
  MT.search(text);
  return session.data.nodes.filter(d => d.selected && d.visible).map(d => d._id);
}, text);
const step = by => page.evaluate(by => MT.searchStep(by), by);
const view = selector => page.locator(`.lm_content:has(${selector})`).first();
// How far a box's middle is from another's, in pixels
const apart = (a, b) => Math.hypot(a.x + a.width / 2 - (b.x + b.width / 2), a.y + a.height / 2 - (b.y + b.height / 2));
const inside = (inner, outer) => inner.y >= outer.y - 1 && inner.y + inner.height <= outer.y + outer.height + 1;

test('the tree pans the current leaf to the middle and rings it, at once with reduced motion', async () => {
  await launchView(page, 'phylogenetic_tree');
  const tree = view('.tree');
  const leaf = id => tree.locator(`circle[aria-label="Tree branch ${id}, press Enter for its menu"]`);
  await expect.poll(() => tree.locator('g.tidytree-node-leaf circle').count(), { timeout: 60000 }).toBeGreaterThan(0);
  const ids = await search('S12');
  expect(ids.length).toBeGreaterThan(2);
  const svg = tree.locator('.tree svg');
  const ring = tree.locator('.search-halo');
  // The last match: likely far from the middle the tree opened on
  await step(-1);
  const last = ids[ids.length - 1];
  await expect(ring).toHaveCount(1);
  await expect.poll(async () => apart(await leaf(last).boundingBox(), await svg.boundingBox())).toBeLessThan(20);
  await expect.poll(async () => apart(await ring.boundingBox(), await leaf(last).boundingBox())).toBeLessThan(3);

  // Back to the match before that has a leaf (a node with no sequence has none, and moves nothing)
  await page.emulateMedia({ reducedMotion: 'reduce' });
  let at = ids.length - 1;
  do {
    await step(-1);
    at--;
  } while (!(await page.evaluate(([id]) => temp.tree.getLeaves().some(l => l.id === id), [ids[at]])));
  const before = ids[at];
  // (Moved at once: no transition to wait for)
  expect(apart(await leaf(before).boundingBox(), await svg.boundingBox())).toBeLessThan(20);
  await expect.poll(async () => apart(await ring.boundingBox(), await leaf(before).boundingBox())).toBeLessThan(3);

  // Cleared, the ring goes
  await page.evaluate(() => MT.clearSearch());
  await expect(ring).toHaveCount(0);
});

test('the map pans to the current node and rings it, the globe turns to face it, and a node with no place moves nothing', async () => {
  await launchView(page, 'geo_map');
  await page.evaluate(() => MT.settings.set('map-projection', 'mercator'));
  await page.waitForFunction(() => temp.geoMap && temp.geoMap.drawn && temp.geoMap.drawn.nodes.length > 0, null, { timeout: 60000 });
  const halo = () => page.evaluate(() => temp.geoMap.drawn.halo || null);
  // Where the middle of the map is (clear of the docked tables), and how far the halo is from it
  const offMiddle = () => page.evaluate(() => {
    const { drawn, projection } = temp.geoMap;
    if (!drawn.halo) return Infinity;
    const canvas = document.querySelector('canvas.map-canvas');
    const room = MT.dockRoom(canvas.closest('.lm_content'));
    const [cx, cy] = MT.settings.get('map-projection') === 'globe' ? projection.translate() : [(canvas.clientWidth - room) / 2, canvas.clientHeight / 2];
    return Math.hypot(drawn.halo.x - cx, drawn.halo.y - cy);
  });
  const ids = await search('S12');
  await step(-1);
  const last = ids[ids.length - 1];
  await expect.poll(async () => (await halo() || {}).id).toBe(last);
  await expect.poll(offMiddle).toBeLessThan(10);
  await step(1);
  await expect.poll(async () => (await halo() || {}).id).toBe(ids[0]);
  await expect.poll(offMiddle).toBeLessThan(10);

  // The globe turns to face the match
  await page.evaluate(() => MT.settings.set('map-projection', 'globe'));
  await expect.poll(() => page.evaluate(() => temp.geoMap.transition)).toBe(null);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await step(1);
  await expect.poll(async () => (await halo() || {}).id).toBe(ids[1]);
  await expect.poll(offMiddle).toBeLessThan(10);
  await page.evaluate(() => MT.settings.set('map-projection', 'mercator'));
  await expect.poll(() => page.evaluate(() => temp.geoMap.transition)).toBe(null);

  // A match with no place: no halo, and the map stays where it was
  // (Its coordinates and its state both taken away, either of which places it)
  const kept = await page.evaluate(id => { const d = MT.nodeById(id); const kept = [d.lat, d.lon, d.state]; d.lat = d.lon = d.state = undefined; return kept; }, ids[2]);
  await page.evaluate(() => { MT.settings.set('map-field-lat', 'None'); MT.settings.set('map-field-lat', 'lat'); });
  await expect.poll(() => page.evaluate(id => temp.geoMap.positions.has(id), ids[2])).toBe(false);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const transform = await page.evaluate(() => ({ ...temp.geoMap.transform }));
  await step(1);
  await expect.poll(() => halo()).toBe(null);
  expect(await page.evaluate(() => ({ ...temp.geoMap.transform }))).toEqual(transform);
  await page.evaluate(([id, [lat, lon, state]]) => { Object.assign(MT.nodeById(id), { lat, lon, state }); }, [ids[2], kept]);
});

test('the table scrolls the current row into sight and marks it', async () => {
  await launchView(page, 'table');
  await page.evaluate(() => MT.settings.set('table-dataset', 'nodes'));
  const table = view('.table-grid');
  await expect(table.locator('.mt-table tbody tr').first()).toBeVisible();
  // Many matches, more than stay pinned at the top, so the last is far down
  const ids = await search('S1');
  expect(ids.length).toBeGreaterThan(30);
  const scroller = table.locator('.mt-table');
  const current = table.locator('tr.mt-table-current');
  await expect(current).toHaveCount(1);
  await step(-1);
  await expect(current).toHaveCount(1);
  await expect(current).toContainText(ids[ids.length - 1]);
  await expect.poll(async () => inside(await current.boundingBox(), await scroller.boundingBox())).toBe(true);
  await page.evaluate(() => MT.clearSearch());
  await expect(current).toHaveCount(0);
});

test('the bubbles and the scatterplot ring the current node', async () => {
  await launchView(page, 'bubbles');
  const bubbles = view('svg.bubbles');
  await expect(bubbles.locator('svg.bubbles circle').first()).toBeAttached();
  const ids = await search('S12');
  await expect(bubbles.locator('.search-halo')).toHaveCount(1);
  await step(1);
  await expect(bubbles.locator('.search-halo')).toHaveCount(1);
  await closeView(page, 'bubbles');

  await page.evaluate(() => {
    MT.settings.set('graph-data', 'nodes');
    MT.settings.set('graph-type', 'scatter');
  });
  await launchView(page, 'graph');
  const graph = view('.graph-plot');
  await expect(graph.locator('.scatter .point').first()).toBeAttached();
  await step(1);
  await expect(graph.locator('.scatter .search-halo')).toHaveCount(1);
  // Zoomed in far, the plot pans to bring each match back into it
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (let i = 0; i < 5; i++) await graph.locator('.zoom-in-button').click();
  for (let i = 0; i < ids.length; i++) {
    await step(1);
    await expect(graph.locator('.scatter .search-halo')).toHaveCount(1);
  }
  // Deselected, the ring goes
  await page.evaluate(ids => { ids.forEach(id => { MT.nodeById(id).selected = false; }); MT.events.emit('node-selection-change'); }, ids);
  await expect(graph.locator('.search-halo')).toHaveCount(0);
});

test('the Gantt chart scrolls to the current node\'s row and marks it', async () => {
  await page.evaluate(() => MT.settings.set('gantt-dates', undefined));
  await launchView(page, 'gantt');
  const gantt = view('.gantt');
  await expect(gantt.locator('.gantt-chart rect').first()).toBeAttached();
  const ids = await search('S29');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await step(-1);
  const mark = gantt.locator('.gantt-search-match');
  await expect(mark).toHaveCount(1);
  await expect(gantt.locator('.y-axis .tick text[font-weight="bold"]')).toHaveText(ids[ids.length - 1]);
  await expect.poll(async () => inside(await mark.boundingBox(), await gantt.locator('.gantt').boundingBox())).toBe(true);
});
