// The network's path tools (#589): the shortest path between two nodes, picked from the node menu,
// with the keyboard or by a click, drawn over the network with its length and how many paths tie;
// and links away, every node coloured by how many links it is from one, unreachable ones greyed,
// with a legend. Both are temporary: the colour settings don't change, and Escape, a click on the
// background or Clear take them away. The paths and distances are src/network-algorithms.js's,
// which the WebMCP tools use too.
const { test, expect } = require('@playwright/test');
const { watchErrors, loadNetworkFast } = require('./helpers');

let page, errors;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await loadNetworkFast(page);
  await page.waitForFunction(() => temp.network && temp.network.graph && temp.network.points.length > 0);
  // The layout is held still, so that clicks land on the nodes
  await page.evaluate(() => temp.network.graph.pause());
});
test.afterAll(() => page.close());

test.afterEach(async () => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.locator('.network-view').focus();
  // (Escape clears the path tool first, then the selection)
  for (let i = 0; i < 2; i++) await page.keyboard.press('Escape');
});

const network = () => page.locator('.network-view');
const note = () => page.locator('.network-analysis');
const live = () => page.locator('.network-live');
const analysis = () => page.evaluate(() => temp.network.analysis);
const indexOf = id => page.evaluate(id => temp.network.points.findIndex(d => d._id === id), id);

// What the shared algorithms say of the network drawn: links away from point s, and the shortest
// path from s to t
const expected = (s, t) => page.evaluate(async ([s, t]) => {
  const { buildNetwork, bfsDistances, shortestPath } = await import('/src/network-algorithms.js');
  const { points, links } = temp.network, index = new Map(points.map((d, i) => [d._id, i]));
  const net = buildNetwork(points.length, links.keys(), e => index.get(links[e].source), e => index.get(links[e].target));
  const dist = bfsDistances(net, s);
  const key = MT.settings.get('link-sort-variable');
  const path = t === undefined ? null : shortestPath(net, s, t, { weight: e => links[e][key] });
  return { dist: Array.from(dist), path };
}, [s, t]);

// A pair of nodes some links apart, with several shortest paths between them if there is one
const pair = () => page.evaluate(async () => {
  const { buildNetwork, bfsDistances, shortestPath } = await import('/src/network-algorithms.js');
  const { points, links } = temp.network, index = new Map(points.map((d, i) => [d._id, i]));
  const net = buildNetwork(points.length, links.keys(), e => index.get(links[e].source), e => index.get(links[e].target));
  let best = null;
  for (let s = 0; s < Math.min(points.length, 40) && !(best && best.ties > 1); s++) {
    const dist = bfsDistances(net, s);
    for (let t = 0; t < points.length; t++) {
      if (dist[t] < 2) continue;
      const ties = shortestPath(net, s, t).ties;
      if (!best || ties > best.ties || (ties === best.ties && dist[t] > best.links)) best = { s, t, ties, links: dist[t] };
    }
  }
  return best;
});

const openMenu = i => page.evaluate(i => {
  const box = document.querySelector('.network-view').getBoundingClientRect();
  temp.network.contextMenu(i, new MouseEvent('contextmenu', { clientX: box.left + 200, clientY: box.top + 200 }));
}, i);

// The colours drawn, as cosmos.gl has them ([r, g, b, a] a point)
const pointAlphas = () => page.evaluate(() => Array.from(temp.network.graph.getPointColors()).filter((v, i) => i % 4 === 3));

test('the node menu finds the shortest path between two nodes, says how long it is, and how many tie', async () => {
  const { s, t, ties } = await pair();
  const want = (await expected(s, t)).path;
  const ids = await page.evaluate(([s, t]) => [temp.network.points[s]._id, temp.network.points[t]._id], [s, t]);
  const colorBefore = await page.evaluate(() => MT.settings.get('node-color-variable'));
  await openMenu(s);
  const from = page.getByRole('menuitem', { name: 'Shortest Path from Here' });
  await expect(from).toBeVisible();
  await from.click();
  expect(await analysis()).toEqual({ picking: ids[0] });
  await expect(note()).toContainText(`Shortest path from ${ids[0]}: now pick the node it goes to`);
  await openMenu(t);
  await page.getByRole('menuitem', { name: 'Shortest Path to Here' }).click();
  const shown = await analysis();
  expect(shown).toMatchObject({ kind: 'path', from: ids[0], to: ids[1], found: true, links: want.links, ties: want.ties });
  expect(shown.path[0]).toBe(ids[0]);
  expect(shown.path.at(-1)).toBe(ids[1]);
  expect(shown.path).toHaveLength(want.links + 1);
  // The note and the status region say the same: its length, its nodes, and the paths that tie
  const summed = await page.evaluate(() => MT.titleize(MT.settings.get('link-sort-variable')));
  await expect(note()).toContainText(`Shortest path from ${ids[0]} to ${ids[1]}: ${want.links} links, summed ${summed} ${Number(want.distance.toPrecision(4))}`);
  await expect(note()).toContainText(shown.path.join(', '));
  if (ties > 1) await expect(note()).toContainText(`One of ${ties} paths as short is shown.`);
  else await expect(note()).not.toContainText('paths as short');
  await expect(live()).toContainText(`Shortest path from ${ids[0]} to ${ids[1]}`);
  // Drawn: the band along it and its two ends, the nodes off it dimmed
  await expect.poll(() => page.evaluate(() => temp.network.drawn.path)).toBe(want.links + 1);
  await expect.poll(() => page.evaluate(() => temp.network.drawn.ends)).toBe(2);
  const alphas = await pointAlphas();
  const onPath = new Set(await Promise.all(shown.path.map(indexOf)));
  alphas.forEach((a, i) => expect(a < 0.2).toBe(!onPath.has(i)));
  // The colour settings are as they were
  expect(await page.evaluate(() => MT.settings.get('node-color-variable'))).toBe(colorBefore);
  // Clear takes it away and gives the colours back
  await note().getByRole('button', { name: 'Clear' }).click();
  await expect(note()).toBeHidden();
  expect(await analysis()).toEqual({ picking: null });
  expect((await pointAlphas()).every(a => a > 0.2)).toBe(true);
  expect(errors).toEqual([]);
});

test('S on one node and S on another show the path from the keyboard; Escape clears it', async () => {
  const { s, t } = await pair();
  const want = (await expected(s, t)).path;
  await network().focus();
  await page.evaluate(s => temp.network.focus(s), s);
  await page.keyboard.press('s');
  await expect(live()).toContainText('Now pick the node it goes to');
  // S again on the same node cancels
  await page.keyboard.press('s');
  await expect(live()).toContainText('Shortest path cancelled.');
  expect(await analysis()).toEqual({ picking: null });
  await page.keyboard.press('s');
  await page.evaluate(t => temp.network.focus(t), t);
  await page.keyboard.press('s');
  await expect.poll(async () => (await analysis()).links).toBe(want.links);
  await expect(live()).toContainText(`${want.links} links`);
  await page.keyboard.press('Escape');
  await expect(live()).toContainText('Shortest path cleared.');
  expect(await analysis()).toEqual({ picking: null });
  // (The selection is left alone)
  expect(errors).toEqual([]);
});

test('while a path is picked, a click on a node ends it there rather than selecting it', async () => {
  const { s, t } = await pair();
  await openMenu(s);
  await page.getByRole('menuitem', { name: 'Shortest Path from Here' }).click();
  await page.evaluate(() => temp.network.fit(0));
  const [x, y] = await page.evaluate(t => {
    const { graph } = temp.network, p = graph.getPointPositions();
    const [sx, sy] = graph.spaceToScreenPosition([p[2 * t], p[2 * t + 1]]);
    const box = document.querySelector('.network-cosmos').getBoundingClientRect();
    return [box.left + sx, box.top + sy];
  }, t);
  await page.mouse.move(x, y);
  // (cosmos.gl finds the point under the pointer on its next frames)
  await expect.poll(() => page.evaluate(() => temp.network.graph.store.hoveredPoint !== undefined)).toBe(true);
  await page.mouse.click(x, y);
  await expect.poll(async () => (await analysis()).kind).toBe('path');
  // The node under the pointer when it clicked, read after the click: where nodes overlap, cosmos.gl
  // can settle on another of them between a read before the click and the click itself (#660)
  const hovered = await page.evaluate(() => temp.network.points[temp.network.graph.store.hoveredPoint.index]._id);
  expect((await analysis()).to).toBe(hovered);
  expect(await page.evaluate(() => session.data.nodes.filter(d => d.selected).length)).toBe(0);
  expect(errors).toEqual([]);
});

test('links away colours each node by its links from one, greys the unreachable, with a legend', async () => {
  const { s } = await pair();
  const id = await page.evaluate(s => temp.network.points[s]._id, s);
  const { dist } = await expected(s);
  const settingsBefore = await page.evaluate(() => JSON.stringify(session.style.widgets));
  await network().focus();
  await page.evaluate(s => temp.network.focus(s), s);
  await page.keyboard.press('h');
  const shown = await analysis();
  expect(shown.kind).toBe('away');
  expect(shown.from).toBe(id);
  const ids = await page.evaluate(() => temp.network.points.map(d => d._id));
  expect(ids.map(i => shown.away[i])).toEqual(dist);
  const max = Math.max(...dist), unreached = dist.filter(d => d < 0).length;
  expect(shown.max).toBe(max);
  // The legend: a swatch a step (or the ramp), and the unreachable
  const legend = note().getByRole('list', { name: 'Links away' });
  await expect(legend).toBeVisible();
  if (max <= 10) await expect(legend.locator('li')).toHaveCount(max + 1 + (unreached ? 1 : 0));
  if (unreached) await expect(legend).toContainText('Not reachable');
  await expect(live()).toContainText(`Links away from ${id}`);
  // Each step its own colour from the ramp; the unreachable faded
  const colors = await page.evaluate(() => Array.from(temp.network.graph.getPointColors()));
  const rgb = i => colors.slice(4 * i, 4 * i + 3).map(v => Math.round(v * 255)).join();
  const byStep = new Map();
  dist.forEach((d, i) => {
    if (d < 0) expect(colors[4 * i + 3]).toBeLessThan(0.5);
    else {
      if (!byStep.has(d)) byStep.set(d, rgb(i));
      expect(rgb(i)).toBe(byStep.get(d));
    }
  });
  expect(new Set(byStep.values()).size).toBe(byStep.size);
  // The menu offers to clear it, and the settings never changed
  await openMenu(s);
  await expect(page.getByRole('menuitem', { name: 'Clear Links Away' })).toBeVisible();
  await page.keyboard.press('Escape');
  expect(await page.evaluate(() => JSON.stringify(session.style.widgets))).toBe(settingsBefore);
  // A click on the background clears it
  const box = await page.locator('.network-cosmos').boundingBox();
  await page.mouse.click(box.x + box.width - 3, box.y + box.height - 3);
  await expect.poll(analysis).toEqual({ picking: null });
  await expect(note()).toBeHidden();
  await expect(live()).toContainText('Links away cleared.');
  expect(errors).toEqual([]);
});

test('with reduced motion, the path is brought into view at once', async () => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const { s, t } = await pair();
  await page.evaluate(() => temp.network.graph.zoom(20, 0));
  await network().focus();
  await page.evaluate(s => temp.network.focus(s), s);
  await page.keyboard.press('s');
  await page.evaluate(t => temp.network.focus(t), t);
  await page.keyboard.press('s');
  const inView = await page.evaluate(() => {
    const { graph, points } = temp.network, p = graph.getPointPositions();
    const box = document.querySelector('.network-cosmos');
    return temp.network.analysis.path.every(id => {
      const i = points.findIndex(d => d._id === id);
      const [x, y] = graph.spaceToScreenPosition([p[2 * i], p[2 * i + 1]]);
      return x >= 0 && y >= 0 && x <= box.clientWidth && y <= box.clientHeight;
    });
  });
  expect(inView).toBe(true);
  expect(errors).toEqual([]);
});
