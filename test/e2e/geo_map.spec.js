// The map view, drawn with d3 on a canvas: placing nodes from coordinates and places, links,
// outlines, transparency, jitter, selection, tooltips, redraws, zooming, the flat map looping
// round the antimeridian, the globe
// projection, shading regions by their counts (the choropleth), user layers, export,
// and sessions from when the globe and the choropleth were views of their own.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const { imageStats, watchErrors, loadNetworkFast, launchView, closeView, openExport, frames, untilStill } = require('./helpers');

let page, errors;
const requests = [];
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  await page.setViewportSize({ width: 1400, height: 900 });
  errors = watchErrors(page);
  page.on('request', r => requests.push(r.url()));
  await loadNetworkFast(page);
  await launchView(page, 'geo_map');
});
test.afterAll(() => page.close());

const view = () => page.locator('.lm_content:has(canvas.map-canvas)').first();
const canvas = () => view().locator('canvas.map-canvas');
const pane = () => view().locator('.left-pane');
const set = (key, value) => page.evaluate(([key, value]) => MT.settings.set(key, value), [key, value]);
const get = key => page.evaluate(key => session.style.widgets[key], key);
// What the last frame drew: each node (its id, where, and its colors) and each link
const nodes = () => page.evaluate(() => temp.geoMap ? temp.geoMap.drawn.nodes.map(n => ({ id: n.d._id, x: n.x, y: n.y, fill: n.fill, stroke: n.stroke })) : []);
const links = () => page.evaluate(() => temp.geoMap ? temp.geoMap.drawn.links.length : 0);
const frame = () => page.evaluate(() => { const { nodes, links, ...rest } = temp.geoMap.drawn; return { ...rest, nodes: nodes.length, links: links.length }; });
// Whether states or provinces were drawn: the US states (data/states.json), or zoomed in where
// geodata/ is built, the world's provinces, which have them too
const outlined = async () => { const f = await frame(); return f.states || f.provinces; };
const node = async id => (await nodes()).find(n => n.id === id);
// The visible nodes with coordinates, and the visible links between them
const placed = () => page.evaluate(() => session.data.nodes.filter(d => d.visible && typeof d.lat === 'number').length);
const placedLinks = () => page.evaluate(() => {
  const placed = new Set(session.data.nodes.filter(d => d.visible && typeof d.lat === 'number').map(d => d._id));
  return MT.getVisibleLinks().filter(l => placed.has(l.source) && placed.has(l.target)).length;
});
// A point on the page, from one on the canvas
const onPage = async (x, y) => { const box = await canvas().boundingBox(); return [box.x + x, box.y + y]; };
const regions = () => page.evaluate(() => temp.geoMap.regions ? temp.geoMap.regions.list.map(r => ({ name: r.feature.properties.name, count: r.count })) : []);
const total = async () => (await regions()).reduce((sum, r) => sum + r.count, 0);

test('places the nodes from their latitude and longitude fields, and draws them where they are', async () => {
  await expect.poll(async () => (await nodes()).length).toBe(await placed());
  expect(await get('map-field-lat')).toBe('lat');
  expect(await get('map-field-lon')).toBe('lon');
  expect(await page.evaluate(() => temp.geoMap.positions.get('S0'))).toEqual([30, -120]);
  const s0 = await node('S0');
  const at = await page.evaluate(() => temp.geoMap.projection([-120, 30]));
  expect(s0.x).toBeCloseTo(at[0], 5);
  expect(s0.y).toBeCloseTo(at[1], 5);
  expect(await get('map-projection')).toBe('mercator');
});

test('draws the links between placed nodes, and opens fitted to the nodes, clear of the docked tables', async () => {
  await expect.poll(links).toBe(await placedLinks());
  expect(await links()).toBeGreaterThan(0);
  const box = await canvas().boundingBox();
  const dock = await view().locator('.panel-dock').boundingBox();
  for (const n of await nodes()) {
    expect(n.x).toBeGreaterThan(0);
    expect(n.y).toBeGreaterThan(30);
    expect(n.y).toBeLessThan(box.height);
    expect(box.x + n.x).toBeLessThan(dock ? dock.x : box.x + box.width);
  }
  expect((await frame()).borders).toBe(true);
  expect(await outlined()).toBe(true);
});

test('nodes and links can be hidden and shown', async () => {
  await view().locator('.settings-toggle').click();
  await expect(pane()).toBeVisible();
  await pane().locator('a', { hasText: 'Layers' }).click();
  await pane().locator('button', { hasText: 'Network' }).click();
  const hideNodes = pane().locator('label', { has: page.locator('input[data-setting="map-node-show"][value="false"]') });
  await expect(hideNodes).toBeVisible();
  await hideNodes.click();
  await expect.poll(async () => (await nodes()).length).toBe(0);
  await set('map-node-show', true);
  await expect.poll(async () => (await nodes()).length).toBe(await placed());
  await set('map-link-show', false);
  await expect.poll(links).toBe(0);
  await set('map-link-show', true);
  await expect.poll(links).toBe(await placedLinks());
});

test('transparency applies to nodes and links', async () => {
  await set('map-node-transparency', 0.25);
  await expect.poll(async () => (await frame()).nodeAlpha).toBeCloseTo(0.75);
  await set('map-link-transparency', 0.5);
  await expect.poll(async () => (await frame()).linkAlpha).toBeCloseTo(0.5);
  await set('map-node-transparency', 0);
  await set('map-link-transparency', 0);
});

// The map's links take the transparency set in Styling (link-opacity, shared with the network), as
// the network's do, on top of the map's own (#546)
test('links take the transparency set in Styling, as the network does (#546)', async () => {
  const alphas = () => page.evaluate(() => temp.geoMap.drawn.links.map(l => d3.color(l.stroke).opacity));
  await set('link-color-variable', 'None');
  await set('link-opacity', 0.25);
  await expect.poll(async () => (await alphas()).every(a => Math.abs(a - 0.75) < 1e-6)).toBe(true);
  expect((await alphas()).length).toBe(await placedLinks());
  await set('link-opacity', 0);
  await expect.poll(async () => (await alphas()).every(a => a === 1)).toBe(true);
});

test('jitter moves the nodes, and reroll moves them again', async () => {
  // The settings pane, as the test above leaves it open
  if (!await pane().isVisible()) await view().locator('.settings-toggle').click();
  await expect(pane()).toBeVisible();
  const s0 = () => page.evaluate(() => temp.geoMap.at('S0'));
  // How far S0 is from its place (30, -120), in km
  const away = async () => { const [lat, lon] = await s0(); return page.evaluate(([lat, lon]) => 6371 * d3.geoDistance([-120, 30], [lon, lat]), [lat, lon]); };
  await pane().locator('a', { hasText: 'Nodes' }).click();
  const slider = pane().locator('[data-setting="map-node-jitter-km"]');
  const value = pane().locator('.jitter-value');
  await expect(value).toHaveText('Off');
  await expect(pane().locator('.jitter-ticks')).toHaveText('100 m1 km10 km100 km');
  // Each clear of the next
  const ticks = await pane().locator('.jitter-ticks span').evaluateAll(spans => spans.map(s => { const r = s.getBoundingClientRect(); return [r.left, r.right]; }));
  ticks.slice(1).forEach(([left], i) => expect(left, 'tick ' + (i + 1)).toBeGreaterThan(ticks[i][1] + 2));
  // The first step from off moves nodes a few metres (it was about 28 km, #530)
  await slider.focus();
  await page.keyboard.press('ArrowRight');
  await expect(value).toHaveText('Up to 10 m');
  await expect(slider).toHaveAttribute('aria-valuetext', 'Up to 10 m');
  await expect.poll(async () => (await s0())[0]).not.toBe(30);
  expect(await away()).toBeLessThanOrEqual(0.0103);
  await set('map-node-jitter-km', 1);
  await expect(value).toHaveText('Up to 10 km');
  await expect.poll(away).toBeGreaterThan(0.0103);
  expect(await away()).toBeLessThanOrEqual(10.01);
  const first = await s0();
  await pane().locator('button', { hasText: 'Reroll' }).click();
  await expect.poll(async () => (await s0())[0]).not.toBe(first[0]);
  await set('map-node-jitter-km', -2);
  await expect.poll(s0).toEqual([30, -120]);
  await expect(value).toHaveText('Off');
  await view().locator('.settings-toggle').click();
  await expect(pane()).toBeHidden();
});

test('clicking a node selects it, and selections made elsewhere show', async () => {
  const color = await get('selected-color');
  const s0 = await node('S0');
  await page.mouse.click(...await onPage(s0.x, s0.y));
  await expect.poll(() => page.evaluate(() => session.data.nodes.filter(d => d.selected).map(d => d._id))).toEqual(['S0']);
  await expect.poll(async () => (await node('S0')).stroke).toBe(color);
  // Selection doesn't move the nodes
  expect((await node('S0')).x).toBeCloseTo(s0.x, 5);
  await page.evaluate(() => {
    session.data.nodes.forEach(d => d.selected = false);
    MT.events.emit('node-selection-change');
  });
  await expect.poll(async () => (await node('S0')).stroke).toBe('#000000');
});

test('pointing at a node shows its tooltip variable', async () => {
  const s1 = await node('S1');
  await page.mouse.move(...await onPage(s1.x, s1.y));
  await expect(page.locator('#tooltip')).toHaveText('S1');
  await page.mouse.move(...await onPage(5, 5));
});

test('redraws when the visible links change', async () => {
  const all = await links();
  await page.evaluate(() => (el => { el.value = 0.005; el.dispatchEvent(new Event('change', { bubbles: true })); })(document.getElementById('link-threshold')));
  await expect.poll(links).toBeLessThan(all);
  await expect.poll(links).toBe(await placedLinks());
  await page.evaluate(() => (el => { el.value = 0.015; el.dispatchEvent(new Event('change', { bubbles: true })); })(document.getElementById('link-threshold')));
  await expect.poll(links).toBe(all);
});

test('the outlines and gridlines can be shown and hidden', async () => {
  await set('map-states-show', false);
  await expect.poll(outlined).toBe(false);
  await set('map-states-show', true);
  await expect.poll(outlined).toBe(true);
  await set('map-countries-show', false);
  await set('map-graticule-show', true);
  await expect.poll(async () => (await frame()).graticule).toBe(true);
  expect((await frame()).borders).toBe(false);
  // (Counties are no longer drawn: the map places nodes by county from their points alone)
  await expect(pane().locator('[data-setting="map-counties-show"]')).toHaveCount(0);
  await expect(pane().locator('#map-shade option[value="counties"]')).toHaveCount(0);
  await set('map-countries-show', true);
  await set('map-graticule-show', false);
  await expect.poll(async () => (await frame()).borders).toBe(true);
});

test('names the countries and seas zoomed out, and the states zoomed in, as the Labels settings choose (#523)', async () => {
  await set('map-projection', 'mercator');
  const labels = () => page.evaluate(() => temp.geoMap.drawn.labels || {});
  const has = (kind, name) => async () => ((await labels())[kind] || []).includes(name);
  // Zoomed out to the whole world: countries and oceans, no states
  for (let i = 0; i < 12; i++) {
    const width = await page.evaluate(w => 360 * w / (2 * Math.PI * temp.geoMap.projection.scale()), (await canvas().boundingBox()).width);
    if (width >= 360) break;
    await view().locator('.zoom-out-button').click();
    await untilStill(page, () => page.evaluate(() => temp.geoMap.projection.scale()));
  }
  await expect.poll(has('countries', 'Brazil')).toBe(true);
  await expect.poll(has('seas', 'Pacific Ocean')).toBe(true);
  expect((await labels()).provinces).toEqual([]);
  await set('map-labels-countries-show', false);
  await expect.poll(async () => (await labels()).countries).toEqual([]);
  await set('map-labels-countries-show', true);
  await expect.poll(has('countries', 'Brazil')).toBe(true);
  // Zoomed in on the United States: its states
  const box = await canvas().boundingBox();
  for (let i = 0; i < 40; i++) {
    const width = await page.evaluate(w => 360 * w / (2 * Math.PI * temp.geoMap.projection.scale()), box.width);
    if (width <= 60) break;
    const [x, y] = await page.evaluate(p => temp.geoMap.projection(p), [-97, 38]);
    await page.mouse.move(box.x + x, box.y + y);
    await page.mouse.wheel(0, -300);
    await frames(page, 2);
  }
  await expect.poll(has('provinces', 'Kansas')).toBe(true);
  expect((await labels()).countries).not.toContain('Brazil');
  await set('map-labels-states-show', false);
  await expect.poll(async () => (await labels()).provinces).toEqual([]);
  await set('map-labels-states-show', true);
  await expect.poll(has('provinces', 'Kansas')).toBe(true);
  await view().locator('button[title="Fit to the Nodes"]').click();
});

test('the wheel, the buttons and the keyboard zoom, and dragging pans', async () => {
  const k = () => page.evaluate(() => temp.geoMap.transform.k);
  const s0 = async () => (await node('S0')).x;
  await view().locator('button[title="Zoom In"]').click();
  await expect.poll(k).toBeCloseTo(2, 3);
  await view().locator('button[title="Zoom Out"]').click();
  await expect.poll(k).toBeCloseTo(1, 3);
  const [x, y] = await onPage(600, 400);
  await page.mouse.move(x, y);
  await page.mouse.wheel(0, -300);
  await expect.poll(k).toBeGreaterThan(1);
  const before = await s0();
  await page.mouse.down();
  await page.mouse.move(x + 100, y, { steps: 5 });
  await page.mouse.up();
  await expect.poll(s0).toBeCloseTo(before + 100, 0);
  await canvas().focus();
  const zoomed = await k();
  await page.keyboard.press('-');
  await expect.poll(k).toBeCloseTo(zoomed / 2, 3);
  await page.keyboard.press('ArrowLeft');
  await expect.poll(s0).toBeGreaterThan(before + 100 - 1);
  // Fit puts it back as it opened
  await view().locator('button[title="Fit to the Nodes"]').click();
  await expect.poll(k).toBe(1);
});

test('the flat map loops past 180 degrees, and zooms out no further than one world, so nothing shows twice', async () => {
  const k = () => page.evaluate(() => temp.geoMap.transform.k);
  const world = () => page.evaluate(() => 2 * Math.PI * temp.geoMap.projection.scale());
  const once = async () => {
    const ids = (await nodes()).map(n => n.id);
    expect(ids.length).toBe(await placed());
    expect(new Set(ids).size).toBe(ids.length);
  };
  const box = await canvas().boundingBox();
  // Out until the world is as wide as the view, and no further
  // (Each click's 250 ms zoom ends before the next, which would interrupt it)
  for (let i = 0; i < 6; i++) {
    await view().locator('button[title="Zoom Out"]').click();
    await untilStill(page, () => page.evaluate(() => temp.geoMap.projection.scale()));
  }
  await expect.poll(world).toBeCloseTo(box.width, 0);
  const least = await k();
  await view().locator('button[title="Zoom Out"]').click();
  await untilStill(page, () => page.evaluate(() => temp.geoMap.projection.scale()));
  expect(await k()).toBeCloseTo(least, 6);
  await once();
  // Dragged a world's width, a half at a time, the map has gone round once: everything is back
  // where it was, the antimeridian in view on the way, and each node drawn once throughout
  const before = await node('S0');
  const [x, y] = await onPage(200, 400);
  for (let i = 0; i < 2; i++) {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + box.width / 2, y, { steps: 8 });
    await page.mouse.up();
    await frames(page, 2);
    expect((await frame()).worlds).toBe(2);
    await once();
  }
  const after = await node('S0');
  expect(after.x).toBeCloseTo(before.x, 0);
  expect(after.y).toBeCloseTo(before.y, 0);
  // (Panning by whole worlds, at the end of each drag, keeps the transform within one world)
  expect(Math.abs(await page.evaluate(() => temp.geoMap.transform.x))).toBeLessThan(await world());
  await view().locator('button[title="Fit to the Nodes"]').click();
  await expect.poll(k).toBe(1);
});

test('fits nodes either side of the antimeridian together, their links going the short way', async () => {
  const kept = await page.evaluate(() => session.data.nodes.map(d => [d.lat, d.lon]));
  const replace = () => page.evaluate(() => { MT.settings.set('map-field-lat', 'None'); MT.settings.set('map-field-lat', 'lat'); });
  // Fiji's side and Samoa's
  await page.evaluate(() => session.data.nodes.forEach((d, i) => {
    if (typeof d.lat !== 'number') return;
    d.lat = -15 + (i % 5);
    d.lon = i % 2 ? 178 + (i % 3) * 0.5 : -172 + (i % 3) * 0.5;
  }));
  await replace();
  await expect.poll(() => page.evaluate(() => temp.geoMap.positions.get('S1')[1])).toBeGreaterThan(170);
  await view().locator('button[title="Fit to the Nodes"]').click();
  const box = await canvas().boundingBox();
  await expect.poll(async () => (await frame()).worlds).toBe(2);
  const drawnNodes = await nodes();
  expect(drawnNodes.length).toBe(await placed());
  // All in view, with room to spare: fitted the short way, about 10 degrees, not round the world
  for (const n of drawnNodes) {
    expect(n.x).toBeGreaterThan(0);
    expect(n.x).toBeLessThan(box.width);
  }
  const lengths = await page.evaluate(() => temp.geoMap.drawn.links.map(l => Math.abs(l.points[1][0] - l.points[0][0])));
  expect(lengths.length).toBeGreaterThan(0);
  expect(Math.max(...lengths)).toBeLessThan(box.width);
  await page.evaluate(kept => session.data.nodes.forEach((d, i) => { [d.lat, d.lon] = kept[i]; }), kept);
  await replace();
  await expect.poll(() => page.evaluate(() => temp.geoMap.positions.get('S0'))).toEqual([30, -120]);
  await view().locator('button[title="Fit to the Nodes"]').click();
  await expect.poll(async () => (await frame()).worlds).toBe(1);
});

test('choosing the State field alone places nodes at their states', async () => {
  await set('map-field-lat', 'None');
  await set('map-field-lon', 'None');
  await expect.poll(async () => new Set((await nodes()).map(n => Math.round(n.x) + ',' + Math.round(n.y))).size).toBe(5);
  await set('map-field-lat', 'lat');
  await set('map-field-lon', 'lon');
  await expect.poll(() => page.evaluate(() => temp.geoMap.positions.get('S0'))).toEqual([30, -120]);
});

test('shades each state by its count of nodes, from the State field, under a legend', async () => {
  expect(await view().locator('.map-legend').isHidden()).toBe(true);
  await set('map-shade', 'states');
  await expect.poll(total).toBe(300);
  expect((await regions()).find(r => r.name === 'Georgia').count).toBe(60);
  const legend = view().locator('.map-legend');
  await expect(legend.locator('.legend-title')).toHaveText('Nodes by State');
  expect(await legend.locator('.legend-ends span').allTextContents()).toEqual(['0', '60']);
  // (The shading can be drawn a frame after the totals are counted)
  await expect.poll(async () => (await frame()).regions).toBeGreaterThan(50);
  // Pointing at a state with no nodes names it and its count
  const kansas = await page.evaluate(() => temp.geoMap.projection([-98.5, 38.5]));
  await page.mouse.move(...await onPage(...kansas));
  await expect(page.locator('#tooltip')).toHaveText(/Kansas/);
  await page.mouse.move(...await onPage(5, 5));
});

test('shades by nodes per 100,000 people (countries and states), and back to counts (#525)', async () => {
  await set('map-shade', 'states');
  await expect.poll(total).toBe(300);
  await set('map-shade-measure', 'per100k');
  const legend = view().locator('.map-legend');
  await expect(legend.locator('.legend-title')).toHaveText('Cases per 100,000 people');
  await expect(legend.locator('.legend-note')).toContainText('Each node counted as one case');
  await expect(legend.locator('.legend-note')).toContainText('about 2019 for countries and 2025 for US states');
  // Georgia's 60 nodes among 11 million people (Census Vintage 2025)
  const georgia = () => page.evaluate(() => {
    const r = temp.geoMap.regions.list.find(x => x.feature.properties.name === 'Georgia');
    return { count: r.count, population: r.population, rate: r.rate, value: r.value, perPerson: temp.geoMap.regions.perPerson };
  });
  await expect.poll(async () => (await georgia()).perPerson).toBe(true);
  const g = await georgia();
  expect(g.count).toBe(60);
  expect(g.population).toBeGreaterThan(10e6);
  expect(g.rate).toBeCloseTo(60 / g.population * 100000, 9);
  expect(g.value).toBe(g.rate);
  const ends = await legend.locator('.legend-ends span').allTextContents();
  expect(Number(ends[0])).toBe(0);
  expect(Number(ends[1])).toBeGreaterThan(0);
  expect(Number(ends[1])).toBeLessThan(60);
  // The tooltip gives the count, the population and the rate
  const kansas = await page.evaluate(() => temp.geoMap.projection([-98.5, 38.5]));
  await page.mouse.move(...await onPage(...kansas));
  await expect(page.locator('#tooltip')).toHaveText(/Kansas.*0 nodes.*population [\d,]+.*0 per 100,000/);
  await page.mouse.move(...await onPage(5, 5));
  // Countries too small to give a rate are left unshaded
  await set('map-shade', 'countries');
  await expect.poll(() => page.evaluate(() => temp.geoMap.regions.kind)).toBe('countries');
  const small = await page.evaluate(() => {
    const list = temp.geoMap.regions.list;
    const get = n => list.find(r => r.feature.properties.name === n);
    return { monaco: get('Monaco').value, monacoPopulation: get('Monaco').population, usa: get('United States of America').population };
  });
  expect(small.monaco).toBeNull();
  expect(small.monacoPopulation).toBeLessThan(100000);
  expect(small.usa).toBeGreaterThan(300e6);
  // Back to counts
  await set('map-shade-measure', 'count');
  await set('map-shade', 'states');
  await expect(legend.locator('.legend-title')).toHaveText('Nodes by State');
  await expect(legend.locator('.legend-note')).toBeHidden();
  expect(await legend.locator('.legend-ends span').allTextContents()).toEqual(['0', '60']);
  expect((await regions()).find(r => r.name === 'Georgia').count).toBe(60);
});

test('shading follows the colors, and the nodes shown', async () => {
  // Shaded by state, as the test above leaves it
  await set('map-shade', 'states');
  await expect.poll(total).toBe(300);
  const georgia = () => page.evaluate(() => {
    const ramp = d3.scaleLinear().domain([0, 0.5, 1]).range(['low', 'medium', 'high'].map(l => MT.settings.get('map-shade-color-' + l)));
    const r = temp.geoMap.regions;
    return d3.rgb(ramp((r.list.find(x => x.feature.properties.name === 'Georgia').count - r.min) / (r.max - r.min))).formatHex();
  });
  expect(await georgia()).toBe('#800026');
  await set('map-shade-color-high', '#0000ff');
  await expect.poll(georgia).toBe('#0000ff');
  await page.evaluate(() => {
    session.data.nodes.forEach(d => { if (d.state === 'Georgia') d.visible = false; });
    MT.events.emit('node-visibility-change');
  });
  await expect.poll(total).toBe(240);
  await page.evaluate(() => {
    session.data.nodes.forEach(d => { d.visible = true; });
    MT.events.emit('node-visibility-change');
  });
  await expect.poll(total).toBe(300);
});

test('shades countries, and turns shading off', async () => {
  await set('map-field-country', 'None');
  await set('map-shade', 'countries');
  await expect.poll(async () => (await regions()).length).toBeGreaterThan(100);
  await expect(view().locator('.map-legend .legend-title')).toHaveText('Choose the Country field (Data)');
  await set('map-shade', 'none');
  await expect(view().locator('.map-legend')).toBeHidden();
  await expect.poll(async () => (await frame()).regions).toBe(0);
});

test('the globe faces its nodes, turns when dragged, and autorotates', async () => {
  await expect(view().locator('button[title="Toggle Autorotation"]')).toBeHidden();
  await set('map-projection', 'globe');
  await expect(view().locator('button[title="Toggle Autorotation"]')).toBeVisible();
  await expect.poll(async () => (await frame()).globe).toBe(true);
  // These nodes are in the US
  const [lon, lat] = await page.evaluate(() => temp.geoMap.projection.rotate());
  expect(-lon).toBeGreaterThan(-130);
  expect(-lon).toBeLessThan(-65);
  expect(-lat).toBeGreaterThan(20);
  expect(-lat).toBeLessThan(50);
  await expect.poll(async () => (await frame()).nodes).toBe(await placed());
  expect((await frame()).links).toBeGreaterThan(0);
  // No country is wound the wrong way, to cover the rest of the sphere
  expect(await page.evaluate(() => temp.geoMap.maps.countries.features.filter(f => d3.geoArea(f) > 2 * Math.PI).length)).toBe(0);
  const rotation = () => page.evaluate(() => temp.geoMap.projection.rotate()[0]);
  const before = await rotation();
  const [x, y] = await onPage(600, 450);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 100, y, { steps: 5 });
  await page.mouse.up();
  await expect.poll(rotation).toBeLessThan(before);
  const dragged = await rotation();
  const toggle = view().locator('button[title="Toggle Autorotation"]');
  await toggle.click();
  await expect(toggle.locator('.bi-pause-fill')).toBeVisible();
  await expect.poll(rotation).not.toBe(dragged);
  await toggle.click();
  await expect(toggle.locator('.bi-play-fill')).toBeVisible();
  const stopped = await rotation();
  // Waits to see the rotation stay stopped: it moves once a frame, so ten
  // frames would show it
  await frames(page, 10);
  expect(await rotation()).toBe(stopped);
  // Nodes on the far side aren't drawn
  await page.evaluate(() => { temp.geoMap.projection.rotate([-80, 0, 0]); temp.geoMap.redraw(); });
  await expect.poll(async () => (await frame()).nodes).toBe(0);
  await view().locator('button[title="Fit to the Nodes"]').click();
  await expect.poll(async () => (await frame()).nodes).toBe(await placed());
});

test('the globe turns quickly with every country shaded, and draws the same once still (#508)', async () => {
  // A globe, as the test before leaves it
  await set('map-projection', 'globe');
  await expect.poll(async () => (await frame()).globe).toBe(true);
  await set('map-states-show', true);
  await set('map-shade', 'countries');
  await expect.poll(() => page.evaluate(() => temp.geoMap.regions && temp.geoMap.regions.kind)).toBe('countries');
  await expect.poll(outlined).toBe(true);
  // A fingerprint of the canvas's pixels
  const pixels = () => page.evaluate(() => {
    // (The geography's: the nodes and links are drawn over it on a canvas of their own, #528)
    const c = document.querySelector('canvas.map-canvas'), data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let hash = 0;
    for (let i = 0; i < data.length; i++) hash = (hash * 31 + data[i]) | 0;
    return hash;
  });
  // Notes each frame drawn: the time it took, and its level of detail
  await page.evaluate(() => {
    self.mapFrames = [];
    let last = null;
    const watch = () => {
      const drawn = temp.geoMap.drawn;
      if (drawn !== last) self.mapFrames.push({ ms: (last = drawn).ms, lod: drawn.lod });
      self.mapWatch = requestAnimationFrame(watch);
    };
    watch();
  });
  const [x, y] = await onPage(600, 450);
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= 30; i++) await page.mouse.move(x - i * 4, y + i);
  await page.mouse.up();
  await expect.poll(async () => (await frame()).lod).toBe(0);
  const moving = await page.evaluate(() => { cancelAnimationFrame(self.mapWatch); return self.mapFrames.filter(f => f.lod > 0).map(f => f.ms).sort((a, b) => a - b); });
  expect(moving.length).toBeGreaterThan(5);
  // Each frame once projected the US counties' 94,000 points afresh and built one path of
  // them: 220 to 260 ms on a laptop. Simplified, culled and projected by a matrix
  // (src/map-layers.js), a moving frame took under 10 ms there; a CI runner is about 3 times
  // slower, so 60 ms leaves room. (The county outlines are gone; the countries and states are
  // what is drawn now.) (The first frame at a level of detail
  // simplifies the outlines, so the median is what's checked.)
  expect(moving[Math.floor(moving.length / 2)], 'the moving frames, ms: ' + moving.map(Math.round).join(', ')).toBeLessThan(60);
  // Still, it draws in full, just as a frame drawn afresh does; recoloring the nodes over the
  // kept picture of the geography changes nothing either
  await frames(page, 2);
  const still = await pixels();
  await page.evaluate(() => MT.events.emit('node-color-change'));
  await frames(page, 2);
  expect(await pixels()).toBe(still);
  await page.evaluate(() => temp.geoMap.redraw());
  await frames(page, 2);
  expect(await pixels()).toBe(still);
  await set('map-shade', 'none');
});

// d3-zoom loses a gesture's end when gestures overlap: a wheel's end comes 150 ms after its last
// turn; a click (or drag) in that time ends d3's record of the gesture under way, so a zoom
// button's transition then starts a record of its own, and the wheel's end clears that one, whose
// own end is never sent. The map counted starts and ends, so it stayed "moving" and drew the globe
// at low detail from then on (#657).
test('a click and a zoom button while the wheel is still turning leave the globe drawn in full once still (#657)', async () => {
  await set('map-projection', 'globe');
  await expect.poll(async () => (await frame()).globe).toBe(true);
  // (Dispatched in the page, to be sure of the timing: the button 100 ms after the wheel, so its
  // 250 ms transition is under way when the wheel ends)
  await page.evaluate(() => new Promise(resolve => {
    const c = /** @type {HTMLCanvasElement} */ (document.querySelector('canvas.map-canvas')), box = c.getBoundingClientRect();
    const at = { clientX: box.x + 300, clientY: box.y + 300, bubbles: true, cancelable: true, view: window };
    c.dispatchEvent(new WheelEvent('wheel', { ...at, deltaY: -100 }));
    c.dispatchEvent(new MouseEvent('mousedown', { ...at, button: 0 }));
    window.dispatchEvent(new MouseEvent('mouseup', { ...at, button: 0 }));
    setTimeout(() => {
      /** @type {HTMLElement} */ (document.querySelector('.lm_content button[title="Zoom In"]')).click();
      resolve(undefined);
    }, 100);
  }));
  // The wheel's end, then the transition's (250 ms), then a still frame
  await expect.poll(async () => (await frame()).lod).toBe(0);
  // And a drag after it is simplified while it moves, and drawn in full once it ends
  await page.evaluate(() => {
    self.mapLods = [];
    let last = temp.geoMap.drawn;
    const watch = () => {
      if (temp.geoMap.drawn !== last) self.mapLods.push((last = temp.geoMap.drawn).lod);
      self.mapLodWatch = requestAnimationFrame(watch);
    };
    watch();
  });
  const [x, y] = await onPage(600, 450);
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(x - i * 4, y);
  await page.mouse.up();
  await expect.poll(async () => (await frame()).lod).toBe(0);
  const seen = await page.evaluate(() => { cancelAnimationFrame(self.mapLodWatch); return self.mapLods; });
  expect(seen.some(lod => lod > 0)).toBe(true);
  await view().locator('button[title="Fit to the Nodes"]').click();
});

test('GeoJSON files can be added as layers, and removed', async () => {
  const square = { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[[-100, 35], [-99, 35], [-99, 36], [-100, 36], [-100, 35]]] } }] };
  await view().locator('.settings-toggle').click();
  await pane().locator('a', { hasText: 'Layers' }).click();
  await pane().locator('button', { hasText: 'User-Provided' }).click();
  await pane().locator('.geojson-input').setInputFiles({ name: 'square.geojson', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(square)) });
  await expect(pane().locator('.geojson-layers')).toContainText('square');
  await expect.poll(async () => (await frame()).layers).toBe(1);
  await pane().locator('.geojson-layers a[title="Remove this file"]').click();
  await expect(pane().locator('.geojson-layers')).not.toContainText('square');
  await expect.poll(async () => (await frame()).layers).toBe(0);
  // A file that isn't GeoJSON says so
  await pane().locator('.geojson-input').setInputFiles({ name: 'broken.geojson', mimeType: 'application/json', buffer: Buffer.from('{ nope') });
  await expect(page.locator('.toast', { hasText: 'could not be read as GeoJSON' })).toBeVisible();
  await view().locator('.settings-toggle').click();
});

test('the map follows the panel size', async () => {
  const width = () => canvas().evaluate(c => c.clientWidth);
  const before = await width();
  await page.setViewportSize({ width: 1000, height: 900 });
  await expect.poll(width).toBeLessThan(before - 200);
  await expect.poll(() => canvas().evaluate(c => c.width)).toBe(await width() * await page.evaluate(() => devicePixelRatio));
  await page.setViewportSize({ width: 1400, height: 900 });
  await expect.poll(width).toBe(before);
});

test('reopening the view restores its settings', async () => {
  // A globe shaded by state, as the tests above leave it
  await set('map-projection', 'globe');
  await set('map-shade', 'states');
  await closeView(page, 'geo_map');
  expect(await page.evaluate(() => temp.geoMap)).toBeUndefined();
  await launchView(page, 'geo_map');
  await expect.poll(async () => (await frame()).nodes).toBe(await placed());
  expect((await frame()).globe).toBe(true);
  await expect.poll(total).toBe(300);
  await expect(view().locator('select[data-setting="map-projection"]')).toHaveValue('globe');
});

for (const [filetype, filename] of [['geojson', 'map-test.geojson'], ['png', 'map-test.png']]) {
  test(`exports ${filetype}`, async () => {
    // Shaded by state, as the tests above leave it
    await set('map-shade', 'states');
    await expect.poll(total).toBe(300);
    const modal = await openExport(page, view(), 'Export Map');
    await modal.getByPlaceholder('Filename').fill('map-test');
    await modal.locator('select').selectOption(filetype);
    const [download] = await Promise.all([page.waitForEvent('download'), modal.locator('button', { hasText: 'Export' }).click()]);
    expect(download.suggestedFilename()).toBe(filename);
    if (filetype === 'geojson') {
      const data = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
      const kinds = data.features.map(f => f.geometry.type);
      expect(kinds.filter(k => k === 'Point').length).toBe(await placed());
      expect(kinds.filter(k => k === 'LineString').length).toBe(await placedLinks());
      expect(data.features.find(f => f.properties._id === 'S0').geometry.coordinates).toEqual([-120, 30]);
      // The shaded states, with their counts
      expect(data.features.filter(f => f.properties.nodes !== undefined).reduce((sum, f) => sum + f.properties.nodes, 0)).toBe(300);
    } else {
      // The map at its size, with the sea, the land, the shading, the nodes and the legend
      const stats = await imageStats(page, download);
      const box = await canvas().boundingBox();
      expect([stats.width, stats.height]).toEqual([Math.round(box.width), Math.round(box.height)]);
      expect(stats.colors).toBeGreaterThan(10);
    }
  });
}

test('says how many nodes could not be placed, and places ZIP codes that lost their leading zeros (#410) and counties', async () => {
  const note = view().locator('.map-unplaced');
  const visible = () => page.evaluate(() => MT.getVisibleNodes().length);
  const unplaced = async () => (await visible()) - (await placed());
  // Placed by latitude and longitude: the note says only what is missing
  if (await unplaced()) await expect(note).toHaveText(new RegExp(`^${await unplaced()} of ${await visible()} nodes couldn't be placed on the map`));
  else await expect(note).toBeHidden();
  // By ZIP code alone, with one node's written as a number that lost its zero
  const id = await page.evaluate(() => {
    const [first] = MT.getVisibleNodes();
    session.data.nodes.forEach(d => { d.zip = d === first ? 2139 : 'nowhere'; });
    return first._id;
  });
  const kinds = ['lat', 'lon', 'country', 'state', 'district', 'county', 'city', 'postcode', 'zipcode'];
  const before = await page.evaluate(kinds => kinds.map(kind => session.style.widgets['map-field-' + kind]), kinds);
  for (const kind of kinds) await set('map-field-' + kind, 'None');
  await set('map-field-zipcode', 'zip');
  const n = await visible();
  await expect(note).toHaveText(`${n - 1} of ${n} nodes couldn't be placed on the map: their locations are missing or not ones the map knows.`);
  await expect(note).toHaveAttribute('role', 'status');
  await expect.poll(() => page.evaluate(id => temp.geoMap.positions.get(id), id)).toEqual([42.362, -71.102]);
  // By county: a FIPS code that lost its zero, and a name within a state, at the county's point
  await set('map-field-zipcode', 'None');
  await page.evaluate(id => session.data.nodes.forEach(d => Object.assign(d, d._id === id ? { county: 6037 } : { county: 'Los Angeles', home: 'CA' })), id);
  await set('map-field-state', 'home');
  await set('map-field-county', 'county');
  await expect(note).toBeHidden();
  await expect.poll(() => page.evaluate(id => temp.geoMap.positions.get(id), id)).toEqual([34.196, -118.262]);
  expect(await page.evaluate(() => [...temp.geoMap.positions.values()].every(p => p[0] === 34.196 && p[1] === -118.262))).toBe(true);
  await set('map-field-county', 'None');
  await set('map-field-state', 'None');
  await set('map-field-zipcode', 'zip');
  // None placed
  await page.evaluate(() => session.data.nodes.forEach(d => { d.zip = 'nowhere'; }));
  await set('map-field-zipcode', 'None');
  await set('map-field-zipcode', 'zip');
  await expect(note).toHaveText(`None of the ${n} nodes could be placed on the map. Check the location fields under Data.`);
  // It can be dismissed, and comes back when what it says changes
  await note.getByRole('button', { name: 'Dismiss' }).click();
  await expect(note).toBeHidden();
  await set('map-field-zipcode', 'None');
  await set('map-field-zipcode', 'zip');
  await expect(note).toBeHidden();
  await page.evaluate(id => { session.data.nodes.find(d => d._id === id).zip = 2139; }, id);
  await set('map-field-zipcode', 'None');
  await set('map-field-zipcode', 'zip');
  await expect(note).toHaveText(`${n - 1} of ${n} nodes couldn't be placed on the map: their locations are missing or not ones the map knows.`);
  for (const [i, kind] of kinds.entries()) await set('map-field-' + kind, before[i]);
  await expect.poll(async () => (await nodes()).length).toBe(await placed());
});

test('places nodes by city name, telling same-named cities apart by state and by what follows a comma (#520)', async () => {
  const kinds = ['lat', 'lon', 'country', 'state', 'district', 'county', 'city', 'postcode', 'zipcode'];
  const before = await page.evaluate(kinds => kinds.map(kind => session.style.widgets['map-field-' + kind]), kinds);
  await expect(pane().getByLabel('City', { exact: true })).toHaveCount(1);
  const ids = await page.evaluate(() => {
    const [a, b, c, ...rest] = MT.getVisibleNodes();
    Object.assign(a, { town: 'Springfield', where: '' });
    Object.assign(b, { town: 'Springfield, IL', where: '' });
    Object.assign(c, { town: 'Springfield', where: 'Massachusetts' });
    rest.forEach(d => Object.assign(d, { town: 'paris', where: '' }));
    return [a, b, c, rest[0]].map(d => d._id);
  });
  for (const kind of kinds) await set('map-field-' + kind, 'None');
  await set('map-field-state', 'where');
  await set('map-field-city', 'town');
  const at = id => page.evaluate(id => temp.geoMap.positions.get(id), id);
  // The largest Springfield, Illinois's by the comma, Massachusetts's by the State field, and Paris, France
  await expect.poll(() => Promise.all(ids.map(at))).toEqual([[37.215, -93.298], [39.802, -89.644], [42.101, -72.59], [48.853, 2.349]]);
  await expect(view().locator('.map-unplaced')).toBeHidden();
  for (const [i, kind] of kinds.entries()) await set('map-field-' + kind, before[i]);
  await expect.poll(async () => (await nodes()).length).toBe(await placed());
});

test('places nodes by district in their country, telling same-named districts apart by state (#522)', async () => {
  const kinds = ['lat', 'lon', 'country', 'state', 'district', 'county', 'city', 'postcode', 'zipcode'];
  const before = await page.evaluate(kinds => kinds.map(kind => session.style.widgets['map-field-' + kind]), kinds);
  await expect(pane().getByLabel('District', { exact: true })).toHaveCount(1);
  const ids = await page.evaluate(() => {
    const [a, b, c, ...rest] = MT.getVisibleNodes();
    Object.assign(a, { nation: 'Kenya', area: 'Ainabkoi', province: '' });
    Object.assign(b, { nation: 'Brazil', area: 'Bom Jesus', province: 'Piauí' });
    Object.assign(c, { nation: 'Brazil', area: 'Bom Jesus', province: '' });
    rest.forEach(d => Object.assign(d, { nation: 'Kenya', area: 'Ainabkoi', province: '' }));
    return [a, b, c].map(d => d._id);
  });
  for (const kind of kinds) await set('map-field-' + kind, 'None');
  await set('map-field-country', 'nation');
  await set('map-field-state', 'province');
  await set('map-field-district', 'area');
  const at = id => page.evaluate(id => temp.geoMap.positions.get(id), id);
  // A Bom Jesus of no state could be any of Brazil's several, so it is placed at Brazil alone
  const brazil = await page.evaluate(() => { const f = temp.mapData.countries.features.find(f => f.id === 'BRA'); return [f.properties._lat, f.properties._lon]; });
  await expect.poll(() => Promise.all(ids.map(at))).toEqual([[0.461, 35.418], [-9.216, -44.91], brazil]);
  for (const [i, kind] of kinds.entries()) await set('map-field-' + kind, before[i]);
  await expect.poll(async () => (await nodes()).length).toBe(await placed());
});

test('a session that had a globe and a choropleth opens the map as a shaded globe', async () => {
  await set('map-projection', 'mercator');
  await set('map-shade', 'none');
  await closeView(page, 'geo_map');
  await page.evaluate(() => {
    const old = JSON.parse(JSON.stringify(session));
    const w = old.style.widgets;
    ['map-projection', 'map-shade', 'map-shade-color-high'].forEach(k => delete w[k]);
    Object.assign(w, { 'globe-field-lat': 'lat', 'globe-field-lon': 'lon', 'globe-node-transparency': 0.4, 'globe-stars-show': true,
      'choropleth-aggregate-as': 'states', 'choropleth-aggregate-on': 'state', 'choropleth-color-high': '#00ff00', 'map-basemap-show': true });
    old.layout = { type: 'row', content: [{ type: 'network' }, { type: 'stack', content: [{ type: 'globe' }, { type: 'choropleth' }] }] };
    MT.applySession(old);
  });
  await expect.poll(() => page.evaluate(() => layout.contentItems.map(i => i.componentType).sort())).toEqual(['geo_map', 'network']);
  await expect.poll(async () => (await frame()).nodes).toBe(await placed());
  expect(await get('map-projection')).toBe('globe');
  expect(await get('map-shade')).toBe('states');
  expect(await get('map-shade-color-high')).toBe('#00ff00');
  expect(await get('map-node-transparency')).toBeCloseTo(0.4);
  expect(await page.evaluate(() => Object.keys(session.style.widgets).filter(k => /^(globe|choropleth)-|^map-basemap/.test(k)))).toEqual([]);
  await expect.poll(total).toBe(300);
});

test('a session saved with the retired United States projection, shading counties, opens flat and unshaded', async () => {
  await closeView(page, 'geo_map');
  await page.evaluate(() => {
    const old = JSON.parse(JSON.stringify(session));
    Object.assign(old.style.widgets, { 'map-projection': 'albers-usa', 'map-shade': 'counties', 'map-counties-show': true });
    old.layout = { type: 'row', content: [{ type: 'network' }, { type: 'geo_map' }] };
    MT.applySession(old);
  });
  await expect.poll(async () => (await frame()).nodes).toBe(await placed());
  expect(await get('map-projection')).toBe('mercator');
  await expect(view().locator('select[data-setting="map-projection"]')).toHaveValue('mercator');
  expect(await get('map-shade')).toBe('none');
  expect(await get('map-counties-show')).toBeUndefined();
  await expect(view().locator('.map-legend')).toBeHidden();
  expect((await frame()).globe).toBe(false);
});

// Switching projections (#506) and the globe's space (#507). Each starts from a flat map.
// (Until the view has mounted, temp.geoMap is missing: polled alone after beforeAll, a test can
// get here first, so that reads as not yet settled rather than an error, #685)
const settled = () => expect.poll(() => page.evaluate(() => temp.geoMap ? temp.geoMap.transition : undefined)).toBeNull();
// The map's canvas, and where the nodes and links went on the canvas over it (#528). (Not that
// canvas's pixels: reading them moves it from the GPU to the CPU, whose edges differ by a shade.)
const picture = () => page.evaluate(() => {
  const at = p => p ? p.map(v => v.toFixed(3)).join(' ') : '-';
  const { nodes, links } = temp.geoMap.drawn;
  return [document.querySelector('canvas.map-canvas').toDataURL(), ...nodes.map(n => n.d._id + ' ' + at([n.x, n.y]) + ' ' + n.fill),
    ...links.map(l => l.points.map(at).join(', ') + ' ' + l.stroke)].join('\n');
});
// Until no detail tile is loading, three frames after the last arrived: a picture taken before
// then can miss the finer tiles a later one has, as the base files' load shifts the timing
const tilesLoaded = () => expect.poll(() => page.evaluate(async () => {
  for (let i = 0; i < 3; i++) await new Promise(resolve => requestAnimationFrame(resolve));
  return temp.geoMap.geodata.loading;
})).toBe(0);
const flatAgain = async () => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await set('map-projection', 'mercator');
  await settled();
  await frames(page, 3);
};
// Switches the projection and samples what the view draws every animation frame, until the
// transition ends. An instant switch draws none in between, so two or more distinct pictures show
// it animated. (How many fit in 750 ms depends on the machine: a starved CI runner, encoding the
// canvas each frame as this does, fitted only 2 or 3.) The switch is made in the same call that
// watches: switched in one call and watched from the next, a slow runner could finish the
// animation in between and see one picture or none.
const ANIMATED = 1;
const watch = projection => page.evaluate(projection => new Promise(resolve => {
  const seen = { steps: [], pictures: new Set(), globes: new Set() };
  const tick = () => {
    const t = temp.geoMap && temp.geoMap.transition;
    if (t === null) return resolve({ steps: seen.steps, pictures: seen.pictures.size, globes: [...seen.globes] });
    seen.steps.push(t);
    seen.pictures.add(document.querySelector('canvas.map-canvas').toDataURL().length + ':' + t);
    seen.globes.add(temp.geoMap.drawn.globe);
    requestAnimationFrame(tick);
  };
  MT.settings.set('map-projection', projection);
  tick();
}), projection);

test('switching to the globe animates in several frames, and ends where an instant switch does (#506)', async () => {
  await flatAgain();
  const run = await watch('globe');
  expect(run.pictures).toBeGreaterThan(ANIMATED);
  expect(run.steps.every((t, i) => i === 0 || t >= run.steps[i - 1])).toBe(true);
  // (It is drawn as the blend until it ends)
  expect(run.globes).toEqual([false]);
  await expect.poll(async () => (await frame()).globe).toBe(true);
  await tilesLoaded();
  const animated = await picture();
  await flatAgain();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await set('map-projection', 'globe');
  expect(await page.evaluate(() => temp.geoMap.transition)).toBeNull();
  await expect.poll(async () => (await frame()).globe).toBe(true);
  await tilesLoaded();
  expect(await picture()).toBe(animated);
});

test('a node is drawn where it was on the transition\'s first frame, not shifted by half the view (#684)', async () => {
  await flatAgain();
  const moved = await page.evaluate(() => new Promise(resolve => {
    const before = temp.geoMap.drawn.nodes.map(n => [n.d._id, n.x, n.y]);
    MT.settings.set('map-projection', 'globe');
    const tick = () => {
      if (temp.geoMap.transition === null) return requestAnimationFrame(tick);
      const now = new Map(temp.geoMap.drawn.nodes.map(n => [n.d._id, n]));
      const far = before.map(([id, x, y]) => now.has(id) ? Math.hypot(now.get(id).x - x, now.get(id).y - y) : 0);
      resolve({ e: temp.geoMap.transition, far: Math.max(...far), count: before.length, before });
    };
    requestAnimationFrame(tick);
  }));
  expect(moved.count).toBeGreaterThan(0);
  // (On a loaded runner the first frame can arrive tens of milliseconds in, so the progress is
  // only checked to be early; the shift is measured against the node's whole move, which is what
  // #684 was about: a node drawn at its destination, half the view away, on the first frame)
  expect(moved.e).toBeLessThan(0.5);
  await settled();
  const total = await page.evaluate(before => {
    const now = new Map(temp.geoMap.drawn.nodes.map(n => [n.d._id, n]));
    return Math.max(...before.map(([id, x, y]) => now.has(id) ? Math.hypot(now.get(id).x - x, now.get(id).y - y) : 0));
  }, moved.before);
  expect(moved.far).toBeLessThan(0.5 * total + 1);
});

test('projections animate to the globe and back (#506)', async () => {
  await flatAgain();
  expect((await watch('globe')).pictures).toBeGreaterThan(ANIMATED);
  expect((await watch('mercator')).pictures).toBeGreaterThan(ANIMATED);
  await expect.poll(async () => (await frame()).globe).toBe(false);
  await expect.poll(async () => (await frame()).nodes).toBe(await placed());
});

test('switching again mid-animation, and closing the view mid-animation, cause no errors (#506)', async () => {
  await flatAgain();
  const before = errors.length;
  // (Checked one frame after the switch, in the same turn: on a slow runner four frames can
  // outlast the 750 ms animation, which then has ended)
  expect(await page.evaluate(async () => {
    MT.settings.set('map-projection', 'globe');
    await new Promise(resolve => requestAnimationFrame(resolve));
    return temp.geoMap.transition;
  })).not.toBeNull();
  await set('map-projection', 'mercator');
  await frames(page, 4);
  await set('map-projection', 'globe');
  await frames(page, 4);
  await set('map-projection', 'mercator');
  await settled();
  await set('map-projection', 'globe');
  await frames(page, 3);
  await closeView(page, 'geo_map');
  expect(await page.evaluate(() => temp.geoMap)).toBeUndefined();
  // Errors from a closed map's pending loads would come after the close, so
  // this checks that nothing is reported in a fixed time (not a condition)
  await page.waitForTimeout(900);
  expect(errors.slice(before)).toEqual([]);
  await launchView(page, 'geo_map');
  await expect.poll(async () => (await frame()).nodes).toBe(await placed());
});

test('space behind the globe is dark in the light and the dark theme (#507)', async () => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await set('map-projection', 'mercator');
  await set('map-projection', 'globe');
  await expect.poll(async () => (await frame()).globe).toBe(true);
  for (const scheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    await expect(page.locator('html')).toHaveAttribute('data-bs-theme', scheme);
    // Zoomed out until the whole globe is in view, with space around it
    await page.evaluate(() => temp.geoMap.fit());
    for (let i = 0; i < 6; i++) await view().locator('button[title="Zoom Out"]').click();
    await expect.poll(() => page.evaluate(() => temp.geoMap.projection.scale() * 2 < document.querySelector('canvas.map-canvas').clientHeight)).toBe(true);
    await frames(page, 3);
    const corners = await canvas().evaluate(c => {
      const g = c.getContext('2d'), w = c.width, h = c.height;
      return [[2, 2], [w - 3, 2], [2, h - 3], [w - 3, h - 3]].map(([x, y]) => Array.from(g.getImageData(x, y, 1, 1).data));
    });
    // Behind the globe's corners, whatever the theme
    corners.forEach(([r, g, b]) => expect(r + g + b).toBeLessThan(60));
  }
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'no-preference' });
});

test('the dark theme draws the map, the globe, its notes and its image export dark, and follows the theme as it changes (#558)', async () => {
  // The canvas's mean brightness (0 to 255), read from a sample of its pixels
  const brightness = () => canvas().evaluate(c => {
    const data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let sum = 0, n = 0;
    for (let i = 0; i < data.length; i += 4 * 97) { sum += (data[i] + data[i + 1] + data[i + 2]) / 3; n++; }
    return sum / n;
  });
  const theme = async scheme => {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    await expect(page.locator('html')).toHaveAttribute('data-bs-theme', scheme);
    await expect.poll(async () => (await frame()).theme).toBe(scheme);
    await frames(page, 2);
  };
  // The base palette is measured unshaded: the shading ramp is the user's, and earlier tests in
  // this file change its colours, so it would make the brightness depend on the order they run in.
  // (Switching from the globe the test before leaves animates, unless motion is reduced: read
  // mid-way, the black space round the globe made the light map measure dark)
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await set('map-projection', 'mercator');
  await set('map-shade', 'none');
  await page.evaluate(() => temp.geoMap.fit());
  await expect.poll(async () => { const f = await frame(); return [f.globe, f.transition]; }).toEqual([false, 0]);
  await untilStill(page, () => page.evaluate(() => { const { k, x, y } = temp.geoMap.transform; return [k, x, y]; }));

  await theme('light');
  const light = await brightness();
  expect(light).toBeGreaterThan(150);
  await theme('dark');
  const dark = await brightness();
  expect(dark).toBeLessThan(90);
  // The names are still written, light on dark halos, and the nodes and links still drawn
  expect(Object.values((await frame()).labels).flat().length).toBeGreaterThan(0);
  expect((await frame()).nodes).toBe(await placed());
  // The shading's legend is a dark card with light text
  await set('map-shade', 'states');
  await expect.poll(total).toBe(300);
  const legend = await view().locator('.map-legend').evaluate(el => [getComputedStyle(el).color, getComputedStyle(el).backgroundColor]);
  const lum = rgb => rgb.match(/[\d.]+/g).slice(0, 3).map(Number).reduce((a, b) => a + b) / 3;
  expect(lum(legend[0])).toBeGreaterThan(180);
  expect(lum(legend[1])).toBeLessThan(60);

  // An image export is dark too, as the map shows (unshaded again: see above)
  await set('map-shade', 'none');
  await frames(page, 2);
  const modal = await openExport(page, view(), 'Export Map');
  await modal.getByPlaceholder('Filename').fill('map-dark');
  await modal.locator('select').selectOption('png');
  const [download] = await Promise.all([page.waitForEvent('download'), modal.locator('button', { hasText: 'Export' }).click()]);
  const exported = await page.evaluate(async data => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(data), c => c.charCodeAt(0))]));
    const c = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
    c.drawImage(bitmap, 0, 0);
    const pixels = c.getImageData(0, 0, bitmap.width, bitmap.height).data;
    let sum = 0, n = 0;
    for (let i = 0; i < pixels.length; i += 4 * 97) { sum += (pixels[i] + pixels[i + 1] + pixels[i + 2]) / 3; n++; }
    return sum / n;
  }, fs.readFileSync(await download.path()).toString('base64'));
  expect(exported).toBeLessThan(90);

  // The globe takes the dark sea and land too, on black space (#507)
  await set('map-projection', 'globe');
  await expect.poll(async () => (await frame()).globe).toBe(true);
  await frames(page, 2);
  const centre = await canvas().evaluate(c => Array.from(c.getContext('2d').getImageData(c.width / 2, c.height / 2, 1, 1).data));
  expect((centre[0] + centre[1] + centre[2]) / 3).toBeLessThan(90);

  // And back to light, at once
  await theme('light');
  expect(await brightness()).toBeGreaterThan(90);
  await set('map-projection', 'mercator');
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'no-preference' });
});

test('asks nothing of any other server, and nothing threw', () => {
  const origin = new URL(page.url()).origin;
  expect(requests.filter(url => !url.startsWith(origin) && !url.startsWith('data:') && !url.startsWith('blob:'))).toEqual([]);
  expect(errors).toEqual([]);
});
