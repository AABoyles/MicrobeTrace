// The network view: drawing the nodes and links, their sizes, shapes, colors,
// labels and tooltips, selection, pinning, polygons, the physics settings,
// restoring and export.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const { imageStats, watchErrors, loadNetworkFast, launchView, closeView, openExport, waitForModal, showSearch } = require('./helpers');

let page, errors;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await loadNetworkFast(page);
  await page.waitForFunction(() => temp.network && temp.network.points.length > 0);
});
test.afterAll(() => page.close());

const view = () => page.locator('.lm_content:has(button[title="Export Network"])').first();
const pane = () => view().locator('.left-pane');
const set = (key, value) => page.evaluate(([key, value]) => MT.settings.set(key, value), [key, value]);
const visible = () => page.evaluate(() => session.data.nodes.filter(d => d.visible).length);
// The graph's per-point sizes, and the distinct values among them
const sizes = () => page.evaluate(() => Array.from(temp.network.graph.getPointSizes()));
const distinct = values => new Set(values.map(v => Math.round(v * 1000))).size;
// Where point i is on the page
const at = i => page.evaluate(i => {
  const { graph } = temp.network;
  const p = graph.getPointPositions();
  const [x, y] = graph.spaceToScreenPosition([p[2 * i], p[2 * i + 1]]);
  const box = document.querySelector('.lm_content canvas').parentElement.getBoundingClientRect();
  return [box.left + x, box.top + y];
}, i);

async function openSettings(tab, section) {
  if (!await pane().isVisible()) await view().locator('button[title="Network Settings"]').click();
  await expect(pane()).toBeVisible();
  if (tab) await pane().locator('.nav-link', { hasText: tab }).click();
  // Each tab's settings are in sections, one open at a time
  if (section) {
    const body = pane().locator('#' + section);
    if (!await body.evaluate(el => el.classList.contains('show'))) await pane().locator(`button[data-bs-target="#${section}"]`).click();
    await expect(body).toHaveClass(/(^| )show( |$)/);
  }
}

test('draws the visible nodes and links', async () => {
  expect(await page.evaluate(() => temp.network.points.length)).toBe(await visible());
  expect(await page.evaluate(() => temp.network.links.length)).toBe(299);
});

test('the node size setting applies, and sizing by a variable spreads them', async () => {
  await openSettings('Nodes', 'node-controls-shapes');
  const before = await sizes();
  await set('node-radius', 1000);
  await expect.poll(async () => (await sizes())[0]).toBeGreaterThan(before[0]);
  expect(distinct(await sizes())).toBe(1);
  await pane().locator('select[data-setting="node-radius-variable"]').selectOption('degree');
  await expect.poll(async () => distinct(await sizes())).toBeGreaterThan(1);
  // The rows for one size give way to the rows for a range
  await expect(pane().locator('input[data-setting="node-radius-max"]')).toBeVisible();
  await expect(pane().locator('input[data-setting="node-radius"]')).toBeHidden();
  await set('node-radius-variable', 'None');
  await expect.poll(async () => distinct(await sizes())).toBe(1);
});

test('shaping by a variable lists its values, each with a shape', async () => {
  await openSettings('Nodes', 'node-controls-shapes');
  await pane().locator('select[data-setting="node-symbol-variable"]').selectOption('state');
  const table = view().locator('.node-symbol-table');
  await expect(table).toBeVisible();
  const states = await page.evaluate(() => new Set(session.data.nodes.filter(d => d.visible).map(d => d.state)).size);
  await expect(table.locator('tr:has(.legend-shape)')).toHaveCount(states);
  // A value's shape, chosen in its popover, by name
  const shape = table.locator('.legend-shape').first();
  await shape.click();
  const popover = page.locator('.legend-popover');
  await expect(popover.getByRole('button')).toHaveCount(await pane().locator('select[data-setting="node-symbol"] option').count());
  await popover.getByRole('button', { name: 'Star' }).click();
  await expect.poll(() => page.evaluate(() => temp.style.nodeSymbolMap(temp.style.nodeSymbolMap.domain()[0]))).toBe('symbolStar');
  await expect(popover.getByRole('button', { name: 'Star' })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(popover).toBeHidden();
  await expect(shape).toBeFocused();
  // (Escape closed only the popover, not the settings beside it)
  await expect(pane()).toBeVisible();
  await set('node-symbol-variable', 'None');
  await expect(table).toBeHidden();
});

test('follows the node colors', async () => {
  await page.evaluate(() => { session.style.widgets['node-color'] = '#ff0000'; MT.events.emit('node-color-change'); });
  await expect.poll(() => page.evaluate(() => Array.from(temp.network.graph.getPointColors().slice(0, 4)).map(v => Math.round(v * 255)))).toEqual([255, 0, 0, 255]);
});

test('labels show the label variable', async () => {
  await openSettings('Nodes', 'node-controls-labels');
  await pane().locator('select[data-setting="node-label-variable"]').selectOption('_id');
  await expect.poll(() => page.evaluate(() => temp.network.drawn.labels)).toBeGreaterThan(0);
  await expect(pane().locator('input[data-setting="node-label-size"]')).toBeVisible();
  await set('node-label-variable', 'None');
  await expect.poll(() => page.evaluate(() => temp.network.drawn.labels)).toBe(0);
  await expect(pane().locator('input[data-setting="node-label-size"]')).toBeHidden();
});

test('hovering a node shows its tooltip', async () => {
  // Stop the layout so nothing moves under the mouse
  await page.evaluate(() => temp.network.graph.pause());
  // A node that nothing (the settings, the color tables) floats over
  const i = await page.evaluate(() => {
    const { graph, points } = temp.network;
    const p = graph.getPointPositions();
    const canvas = document.querySelector('.network-cosmos canvas');
    const box = canvas.getBoundingClientRect();
    return points.findIndex((d, i) => {
      const [x, y] = graph.spaceToScreenPosition([p[2 * i], p[2 * i + 1]]);
      return document.elementFromPoint(box.left + x, box.top + y) === canvas;
    });
  });
  expect(i).toBeGreaterThanOrEqual(0);
  const [x, y] = await at(i);
  await page.mouse.move(x, y);
  const id = await page.evaluate(i => temp.network.points[i]._id, i);
  await expect(page.locator('#tooltip')).toContainText(id);
  await page.mouse.move(5, 5);
});

test('the link settings apply', async () => {
  await openSettings('Links', 'link-controls-shapes');
  await set('link-width', 9);
  await expect.poll(() => page.evaluate(() => temp.network.graph.getLinkWidths()[0])).toBe(9);
  await set('link-width-variable', 'tn93');
  await expect.poll(() => page.evaluate(() => new Set(temp.network.graph.getLinkWidths()).size)).toBeGreaterThan(1);
  await set('link-width-variable', 'None');
  await set('link-opacity', 0.5);
  await expect.poll(() => page.evaluate(() => temp.network.graph.config.linkOpacity)).toBe(0.5);
  await pane().locator('label', { has: page.locator('input[data-setting="link-directed"][value="true"]') }).click();
  await expect.poll(() => page.evaluate(() => session.style.widgets['link-directed'])).toBe(true);
  await set('link-directed', false);
});

test('the physics settings apply', async () => {
  await set('node-charge', 300);
  await expect.poll(() => page.evaluate(() => temp.network.graph.config.simulationRepulsion)).toBeCloseTo(24);
  await set('network-gravity', 0.2);
  await expect.poll(() => page.evaluate(() => temp.network.graph.config.simulationGravity)).toBeCloseTo(0.2);
});

test('polygons group the nodes, and can be colored by group', async () => {
  await openSettings('Polygons', 'polygons-controls-labels');
  await pane().locator('label', { has: page.locator('input[data-setting="polygons-show"][value="true"]') }).click();
  await expect.poll(() => page.evaluate(() => temp.network.drawn.polygons)).toBeGreaterThan(0);
  await pane().locator('label', { has: page.locator('input[data-setting="polygons-color-show"][value="true"]') }).click();
  // Coloring them doesn't hide them (the two toggles once shared a radio group)
  expect(await page.evaluate(() => session.style.widgets['polygons-show'])).toBe(true);
  const table = view().locator('.polygon-color-table');
  await expect(table).toBeVisible();
  await expect.poll(() => table.locator('.legend-swatch').count()).toBeGreaterThan(0);
  await set('polygons-color-show', false);
  await expect(table).toBeHidden();
  await set('polygons-show', false);
  await expect.poll(() => page.evaluate(() => temp.network.drawn.polygons)).toBe(0);
});

test('Ctrl+dragging selects the nodes inside', async () => {
  // Close the settings pane, which covers part of the canvas
  if (!await pane().isVisible()) await openSettings();
  await view().locator('button[title="Network Settings"]').click();
  await expect(pane()).toBeHidden();
  // The pane slides away, and the canvas with it: drag only once it has stopped, or the
  // rectangle's corner can land off the page
  const canvas = view().locator('canvas').first();
  let box = await canvas.boundingBox(), settled = 0;
  await expect.poll(async () => {
    const next = await canvas.boundingBox();
    settled = JSON.stringify(next) === JSON.stringify(box) ? settled + 1 : 0;
    box = next;
    return settled;
  }, { intervals: [100] }).toBeGreaterThanOrEqual(3);
  // (The view can sit partly off the page, so keep the corners on it)
  const { width: pageWidth, height: pageHeight } = page.viewportSize();
  const left = Math.max(box.x, 0) + 4, top = Math.max(box.y, 0) + 4;
  const right = Math.min(box.x + box.width, pageWidth) - 4, bottom = Math.min(box.y + box.height, pageHeight) - 4;
  await page.keyboard.down('Control');
  await page.mouse.move(left, top);
  await page.mouse.down();
  await page.mouse.move(right, bottom, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.up('Control');
  await expect.poll(() => page.evaluate(() => session.data.nodes.filter(d => d.selected).length)).toBeGreaterThan(0);
  const selected = await page.evaluate(() => session.data.nodes.filter(d => d.selected).length);
  expect(await page.evaluate(() => (temp.network.graph.config.outlinedPointIndices || []).length)).toBe(selected);
  await page.evaluate(() => { session.data.nodes.forEach(d => d.selected = false); MT.events.emit('node-selection-change'); });
  await expect.poll(() => page.evaluate(() => temp.network.graph.config.outlinedPointIndices)).toBeUndefined();
});

test('the pin button pins every node, and unpins them', async () => {
  await view().locator('button[title="Pin all Nodes"]').click();
  await expect.poll(() => page.evaluate(() => temp.network.points.every(d => d.fixed))).toBe(true);
  await view().locator('button[title="Pin all Nodes"]').click();
  await expect.poll(() => page.evaluate(() => temp.network.points.some(d => d.fixed))).toBe(false);
});

test("a node's context menu pins it and shows its attributes", async () => {
  await page.evaluate(() => temp.network.contextMenu(0, new MouseEvent('contextmenu', { clientX: 300, clientY: 300 })));
  const menu = view().locator('.network-context-menu');
  await expect(menu).toBeVisible();
  await menu.locator('a', { hasText: 'Pin Node' }).click();
  expect(await page.evaluate(() => temp.network.points[0].fixed)).toBe(true);
  await page.evaluate(() => temp.network.contextMenu(0, new MouseEvent('contextmenu', { clientX: 300, clientY: 300 })));
  await expect(menu.locator('a', { hasText: 'Unpin Node' })).toBeVisible();
  await menu.locator('a', { hasText: 'View Attributes' }).click();
  await waitForModal(page, '.modal.show');
  const id = await page.evaluate(() => temp.network.points[0]._id);
  // Its ID first, once
  const names = await page.locator('.modal.show tbody tr td:first-child').allInnerTexts();
  expect(names[0]).toBe('ID');
  expect(names.filter(name => name === 'ID')).toHaveLength(1);
  await expect(page.locator('.modal.show tbody tr').first().locator('td').nth(1)).toHaveText(id);
  await page.locator('.modal.show .modal-footer button', { hasText: 'Close' }).click();
});

test("a node's context menu copies its ID and sequence", async () => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  const menu = view().locator('.network-context-menu');
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
  const [id, seq] = await page.evaluate(() => [temp.network.points[0]._id, temp.network.points[0].seq]);
  await page.evaluate(() => temp.network.contextMenu(0, new MouseEvent('contextmenu', { clientX: 300, clientY: 300 })));
  await menu.locator('a', { hasText: 'Copy ID' }).click();
  await expect(menu).toBeHidden();
  expect(await clipboard()).toBe(id);
  await page.evaluate(() => temp.network.contextMenu(0, new MouseEvent('contextmenu', { clientX: 300, clientY: 300 })));
  await menu.locator('a', { hasText: 'Copy Sequence' }).click();
  await expect(menu).toBeHidden();
  expect(await clipboard()).toBe(seq);
});

test('the tooltip variables list takes up to three', async () => {
  await openSettings('Nodes', 'node-controls-labels');
  const list = pane().locator('.node-tooltip-variable');
  const box = title => list.getByRole('checkbox', { name: title, exact: true });
  const setting = () => page.evaluate(() => [].concat(session.style.widgets['node-tooltip-variable']));
  expect(await setting()).toEqual(['_id']);
  await expect(list.getByLabel('Find')).toBeVisible();
  await box('Group').check();
  await box('State').check();
  await expect.poll(setting).toEqual(['_id', 'group', 'state']);
  // Three are chosen: the rest are disabled, and say why on hover
  await expect(box('Degree')).toBeDisabled();
  await expect(box('Degree').locator('xpath=ancestor::div[contains(@class, "form-check")]')).toHaveAttribute('title', /Only 3 can be chosen/);
  await expect(box('Group')).toBeEnabled();
  // Unchecking one frees the others, and the order is the order chosen
  await box('Group').uncheck();
  await expect.poll(setting).toEqual(['_id', 'state']);
  await expect(box('Degree')).toBeEnabled();
  await box('Degree').check();
  await expect.poll(setting).toEqual(['_id', 'state', 'degree']);
  // The setting changed from elsewhere (a session, a WebMCP tool) shows in the boxes
  await page.evaluate(() => MT.settings.set('node-tooltip-variable', ['state']));
  await expect(box('State')).toBeChecked();
  await expect(box('Degree')).not.toBeChecked();
  await expect(box('Degree')).toBeEnabled();
  await page.evaluate(() => MT.settings.set('node-tooltip-variable', ['_id']));
  await expect(box('ID')).toBeChecked();
});

test('the search toggles flip once per click, however often the view opens', async () => {
  await showSearch(page);
  await closeView(page, 'network');
  await launchView(page, 'network');
  await page.waitForFunction(() => temp.network && temp.network.points.length > 0);
  const before = await page.evaluate(() => !!session.style.widgets['search-case-sensitive']);
  await page.locator('#casesensitivebutton').click();
  expect(await page.evaluate(() => !!session.style.widgets['search-case-sensitive'])).toBe(!before);
  await page.locator('#casesensitivebutton').click();
});

test('reopening the view restores its settings', async () => {
  await set('node-radius-variable', 'None');
  await set('node-radius', 1000);
  await set('link-width', 9);
  await set('node-charge', 300);
  await closeView(page, 'network');
  await launchView(page, 'network');
  await page.waitForFunction(() => temp.network && temp.network.points.length > 0);
  expect(distinct(await sizes())).toBe(1);
  expect((await sizes())[0]).toBeGreaterThan(30);
  await expect.poll(() => page.evaluate(() => temp.network.graph.getLinkWidths()[0])).toBe(9);
  expect(await page.evaluate(() => temp.network.graph.config.simulationRepulsion)).toBeCloseTo(24);
});

test('the network follows the panel size', async () => {
  const width = () => view().locator('canvas').first().evaluate(c => c.getBoundingClientRect().width);
  const before = await width();
  await page.setViewportSize({ width: 1000, height: 900 });
  await expect.poll(width).toBeLessThan(before - 200);
  await page.setViewportSize({ width: 1400, height: 900 });
  await expect.poll(width).toBe(before);
});

// With reduced motion the panel kept its old size when the window changed: the
// 0.01ms transitions made Golden Layout read the old size (#505). Waits until
// the layout is paused, the case the issue reported
test('the network follows the panel size with reduced motion', async () => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  try {
    await set('link-length', 0.07 + Math.random() * 0.01); // reheats the layout through startLayout
    // Held still 1.5 s after it starts. Polled rather than a fixed wait, which a
    // busy CI runner outlasted: the nightly run, which fails on a flaky test, did
    // most nights
    await expect.poll(() => page.evaluate(() => temp.network.graph.isSimulationRunning)).toBe(false);
    const width = () => view().locator('canvas').first().evaluate(c => c.getBoundingClientRect().width);
    const before = await width();
    await page.setViewportSize({ width: 1000, height: 900 });
    await expect.poll(width).toBeLessThan(before - 200);
    await page.setViewportSize({ width: 1400, height: 900 });
    await expect.poll(width).toBe(before);
  } finally {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
  }
});

// What one frame of the overlays draws, recorded from the canvases' calls:
// pinned down before the function that paints them was split into helpers (#434)
test('the overlays draw gridlines, polygons, and node and link labels', async () => {
  await page.evaluate(() => temp.network.graph.pause());
  await set('network-gridlines-show', true);
  await set('polygons-show', true);
  await set('node-label-variable', '_id');
  await set('link-label-variable', 'tn93');
  await expect.poll(() => page.evaluate(() => temp.network.drawn.polygons)).toBeGreaterThan(0);
  const { calls, drawn } = await page.evaluate(async () => {
    // (drawn, the counts, are of the last frame too)
    const proto = CanvasRenderingContext2D.prototype, names = ['clearRect', 'fill', 'fillText', 'strokeText', 'rotate', 'lineTo', 'stroke'];
    const saved = names.map(n => proto[n]), calls = [];
    names.forEach((n, i) => {
      proto[n] = function(...args) {
        const layer = this.canvas.classList.contains('network-underlay') ? 'under' : this.canvas.classList.contains('network-overlay') ? 'over' : null;
        // Each frame starts by clearing the underlay: keep only the last frame's calls
        if (layer === 'under' && n === 'clearRect') calls.length = 0;
        else if (layer) calls.push({ layer, n, fill: String(this.fillStyle), stroke: String(this.strokeStyle), alpha: this.globalAlpha, text: n.endsWith('Text') ? String(args[0]) : null });
        return saved[i].apply(this, args);
      };
    });
    // (A focus event repaints the overlays; the node isn't keyed, so there's no ring)
    document.querySelector('.network-view').dispatchEvent(new Event('focus'));
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    names.forEach((n, i) => { proto[n] = saved[i]; });
    return { calls, drawn: { ...temp.network.drawn } };
  });
  const under = calls.filter(c => c.layer === 'under'), over = calls.filter(c => c.layer === 'over');
  // The gridlines first, in light gray, then a filled and stroked hull per polygon at 0.4 alpha
  expect(under[0]).toMatchObject({ n: 'lineTo', stroke: '#d3d3d3' });
  const gridStroke = under.findIndex(c => c.n === 'stroke');
  expect(under.slice(0, gridStroke).every(c => c.n === 'lineTo')).toBe(true);
  const hulls = under.slice(gridStroke + 1).filter(c => c.n === 'fill');
  expect(hulls.length).toBe(drawn.polygons);
  expect(hulls.every(c => c.alpha === 0.4)).toBe(true);
  // Node labels drawn with a halo, as many as were counted; then link labels, rotated
  const halos = over.filter(c => c.n === 'strokeText');
  expect(halos.length).toBe(drawn.labels);
  expect(drawn.labels).toBeGreaterThan(0);
  const firstRotate = over.findIndex(c => c.n === 'rotate');
  expect(firstRotate).toBeGreaterThan(-1);
  expect(over.slice(firstRotate).filter(c => c.n === 'fillText').length).toBe(over.slice(firstRotate).filter(c => c.n === 'rotate').length);
  expect(over.slice(0, firstRotate).filter(c => c.n === 'fillText').length).toBe(drawn.labels);
  expect(drawn.focus).toBe(0);
  await set('link-label-variable', 'None');
  await set('node-label-variable', 'None');
  await set('polygons-show', false);
  await set('network-gridlines-show', false);
});

// The polygon color table's sorting, colors and transparency, pinned down
// before the function that draws it was split into helpers (#434)
test('the polygon color table sorts by count, and sets colors and transparency', async () => {
  await set('polygons-show', true);
  await set('polygons-color-show', true);
  const table = view().locator('.polygon-color-table');
  await expect(table).toBeVisible();
  await expect(view().locator('.polygon-color-table-wrapper .legend-title')).toHaveText(/^Polygon /);
  await expect(table.locator('th')).toHaveText(['Color', /Value/, /Count/]);
  const counts = () => table.locator('tbody tr').evaluateAll(trs => trs.map(tr => +tr.cells[2].textContent));
  const values = () => table.locator('td[data-value]').evaluateAll(tds => tds.map(td => td.dataset.value));
  const get = key => page.evaluate(key => session.style.widgets[key], key);
  await table.getByRole('button', { name: 'Count' }).click();
  expect([await get('polygon-color-table-name-sort'), await get('polygon-color-table-counts-sort')]).toEqual(['', 'ASC']);
  const up = await counts();
  expect(up.length).toBeGreaterThan(1);
  expect(up).toEqual([...up].sort((a, b) => a - b));
  await table.getByRole('button', { name: 'Count' }).click();
  const down = await counts();
  expect(down).toEqual([...down].sort((a, b) => b - a));
  // A new color, then a transparency, for the first group
  const first = (await values())[0];
  await table.locator('.legend-swatch').first().click();
  const popover = page.locator('.legend-popover');
  await popover.getByLabel('Custom color').evaluate(el => { el.value = '#123456'; el.dispatchEvent(new Event('change')); });
  expect(await page.evaluate(v => [temp.style.polygonColorMap(v), session.style.polygonColors[0]], first)).toEqual(['#123456', '#123456']);
  await popover.getByRole('slider', { name: 'Opacity' }).evaluate(el => { el.value = '0.25'; el.dispatchEvent(new Event('change')); });
  await page.keyboard.press('Escape');
  await expect(popover).toBeHidden();
  expect(await page.evaluate(v => [temp.style.polygonAlphaMap(v), session.style.polygonAlphas[0]], first)).toEqual([0.25, 0.25]);
  await set('polygon-color-table-name-sort', 'ASC');
  await set('polygon-color-table-counts-sort', 'DESC');
  await set('polygons-color-show', false);
  await set('polygons-show', false);
  await expect(table).toBeHidden();
});

for (const [filetype, filename] of [['svg', 'network-test.svg'], ['png', 'network-test.png']]) {
  test(`exports ${filetype}`, async () => {
    const modal = await openExport(page, view(), 'Export Network');
    await modal.getByPlaceholder('Filename').fill('network-test');
    await modal.locator('select').selectOption(filetype);
    const [download] = await Promise.all([page.waitForEvent('download'), modal.locator('button', { hasText: 'Export' }).click()]);
    expect(download.suggestedFilename()).toBe(filename);
    if (filetype === 'svg') {
      const svg = fs.readFileSync(await download.path(), 'utf8');
      expect((svg.match(/<line /g) || []).length).toBe(299);
      // The legend tables in the SVG's foreignObjects keep their Bootstrap rules (#383), and
      // text takes the font alone, not the page body's layout (#110)
      expect(svg).toMatch(/\.table-bordered[^{]*\{/);
      expect(svg).not.toMatch(/text \{[^}]*display:/);
      // Every custom property the copied rules use is defined in the file, which is standalone
      for (const [, name] of svg.matchAll(/var\((--[\w-]+)/g)) expect(svg).toContain(name + ':');
      // No table for a legend that isn't shown (#387), and the network summary as a line of text,
      // without any controls (#388, #529)
      // (The nodes have no color variable here, so their table is neither on screen nor in the file)
      expect(await page.locator('#node-color-table-wrapper').isVisible()).toBe(false);
      expect(svg).not.toContain('Node None');
      expect(svg).toMatch(/<text class="network-summary"[^>]*>310 total nodes, 310 visible nodes, \d+ singletons, \d+ selected \u00b7 \d[\d,]* total links, 299 visible links \u00b7 \d+ clusters<\/text>/);
      expect(svg).not.toMatch(/floater-menu-button|draghandle|<button/);
    } else {
      // The network, at the view's size, with more than its background
      const stats = await imageStats(page, download);
      const size = await view().locator('.network-view').evaluate(el => [el.clientWidth, el.clientHeight]);
      expect([stats.width, stats.height]).toEqual(size);
      expect(stats.colors).toBeGreaterThan(10);
    }
    expect(errors).toEqual([]);
  });
}

// GraphML (#314): the visible nodes and links, one element each, and the fields as keys
test('exports GraphML with the visible nodes and links', async () => {
  const modal = await openExport(page, view(), 'Export Network');
  await modal.getByPlaceholder('Filename').fill('network-test');
  await modal.locator('select').selectOption('graphml');
  // The data formats have no image settings
  await expect(modal.locator('.export-advanced-button')).toBeHidden();
  const [download] = await Promise.all([page.waitForEvent('download'), modal.locator('button', { hasText: 'Export' }).click()]);
  expect(download.suggestedFilename()).toBe('network-test.graphml');
  const xml = fs.readFileSync(await download.path(), 'utf8');
  const counts = await page.evaluate(() => ({
    nodes: session.data.nodes.filter(d => d.visible).length,
    links: MT.getVisibleLinks().length
  }));
  expect((xml.match(/<node /g) || []).length).toBe(counts.nodes);
  expect((xml.match(/<edge /g) || []).length).toBe(counts.links);
  expect(xml).toMatch(/<key id="ek\d+" for="edge" attr\.name="distance" attr\.type="double"\/>/);
  // The node's own ID is its GraphML id, not a generated one
  const first = await page.evaluate(() => session.data.nodes.find(d => d.visible)._id);
  expect(xml).toContain('<node id="' + String(first).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;') + '"');
  expect(xml).not.toMatch(/<node id="n\d+"/);
  // The layout is on by default; the sequences are not
  expect(xml).toMatch(/attr\.name="x" attr\.type="double"/);
  expect(xml).toMatch(/attr\.name="color" attr\.type="string"/);
  expect(xml).not.toMatch(/attr\.name="seq"/);
  await expect(page.locator('.toast', { hasText: /Saved \d+ nodes? and \d+ links? as GraphML/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test('GraphML options change what is written', async () => {
  const modal = await openExport(page, view(), 'Export Network');
  await modal.locator('select').selectOption('graphml');
  await modal.getByLabel('Include layout').uncheck();
  await modal.getByLabel('Include sequences').check();
  const [download] = await Promise.all([page.waitForEvent('download'), modal.locator('button', { hasText: 'Export' }).click()]);
  const xml = fs.readFileSync(await download.path(), 'utf8');
  expect(xml).not.toMatch(/attr\.name="(x|y|color)"/);
  expect(xml).toMatch(/attr\.name="seq" attr\.type="string"/);
  expect(errors).toEqual([]);
});

// Ctrl + drag draws a box while it drags and selects what it covers; the box is hidden before and
// after, with the hidden attribute (#694)
test('Ctrl + drag shows its box while dragging and selects the nodes inside', async () => {
  await page.evaluate(() => { session.data.nodes.forEach(d => { d.selected = false; }); MT.events.emit('node-selection-change'); });
  // (The export dialog of the tests before fades out over the network; wait until it has gone)
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  const box = view().locator('.network-brush-rect');
  await expect(box).toBeHidden();
  const [x, y] = await at(0);
  await page.keyboard.down('Control');
  await page.mouse.move(x - 30, y - 30);
  await page.mouse.down();
  await page.mouse.move(x + 30, y + 30, { steps: 4 });
  await expect(box).toBeVisible();
  await page.mouse.up();
  await page.keyboard.up('Control');
  await expect(box).toBeHidden();
  await expect.poll(() => page.evaluate(() => session.data.nodes.filter(d => d.selected).length)).toBeGreaterThan(0);
  await page.evaluate(() => { session.data.nodes.forEach(d => { d.selected = false; }); MT.events.emit('node-selection-change'); });
  expect(errors).toEqual([]);
});
