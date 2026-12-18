// The phylogenetic tree view: drawing the leaves, layout and branch settings,
// leaf colors, sizes, labels and tooltips, selection, the context menu,
// restoring and export.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const { watchErrors, open, loadNetwork, launchView, closeView, openExport, frames } = require('./helpers');

let page, errors;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await loadNetwork(page);
  await launchView(page, 'phylogenetic_tree');
});
test.afterAll(() => page.close());

const view = () => page.locator('.lm_content:has(button[title="Export Phylogenetic Tree"])').first();
const pane = () => view().locator('.left-pane');
const leaves = () => view().locator('g.tidytree-node-leaf circle');
const set = (key, value) => page.evaluate(([key, value]) => MT.settings.set(key, value), [key, value]);
const tree = () => page.evaluate(() => {
  const t = temp.phylogeneticTree.tree;
  return { layout: t.layout, mode: t.mode, type: t.type, ruler: t.ruler, branchDistances: t.branchDistances, leafLabels: t.leafLabels };
});
const leafCount = () => page.evaluate(() => temp.tree.getLeaves().length);

test('draws a leaf per sequence, in the node color', async () => {
  await expect.poll(() => leaves().count(), { timeout: 60000 }).toBeGreaterThan(0);
  expect(await leaves().count()).toBe(await leafCount());
  const color = await page.evaluate(() => session.style.widgets['node-color']);
  expect(await leaves().first().evaluate(el => el.style.fill)).toBe(await page.evaluate(c => { const p = document.createElement('div'); p.style.color = c; return p.style.color; }, color));
});

test('a tree whose layout isn\'t chosen grows along the view\'s longer side, and keeps it as the view changes shape', async () => {
  const shapes = { horizontal: { width: 1600, height: 700 }, vertical: { width: 700, height: 1400 } };
  const before = page.viewportSize();
  for (const [layout, viewport] of Object.entries(shapes)) {
    await closeView(page, 'phylogenetic_tree');
    // As a new session has it: no layout, nor the on/off settings older sessions kept per layout
    await page.evaluate(() => ['tree-layout', 'tree-layout-vertical', 'tree-layout-horizontal', 'tree-layout-circular'].forEach(k => MT.settings.set(k, k === 'tree-layout' ? null : undefined)));
    await page.setViewportSize(viewport);
    await launchView(page, 'phylogenetic_tree');
    // (Alone, this test may open the view before the tree is computed)
    await expect.poll(() => page.evaluate(() => { const t = temp.phylogeneticTree && temp.phylogeneticTree.tree; return t && t.layout; }), { timeout: 60000 }).toBe(layout);
    const [w, h] = await page.evaluate(() => temp.phylogeneticTree.size);
    expect(layout === 'horizontal' ? w >= h : w < h, `${w} x ${h} drawn ${layout}`).toBe(true);
    expect(await page.evaluate(() => session.style.widgets['tree-layout'])).toBe(layout);
    await expect(view().locator(`input[data-setting="tree-layout"][value="${layout}"]`)).toBeChecked();
    // Chosen once: not an undo step, and a new shape doesn't turn it
    expect(await page.evaluate(() => MT.history.undos.flatMap(u => u.entries).filter(e => e.key === 'tree-layout' && e.before === null).length)).toBe(0);
    await page.setViewportSize(layout === 'horizontal' ? shapes.vertical : shapes.horizontal);
    await frames(page, 3);
    expect((await tree()).layout).toBe(layout);
  }
  await page.setViewportSize(before);
});

test('the layout, type and branch mode can be changed', async () => {
  await view().locator('button[title="Phylogenetic Tree Settings"]').click();
  await expect(pane()).toBeVisible();
  await pane().locator('label', { hasText: 'Circular' }).click();
  await expect.poll(async () => (await tree()).layout).toBe('circular');
  expect(await page.evaluate(() => session.style.widgets['tree-layout-circular'])).toBe(true);
  await pane().locator('select[data-setting="tree-type"]').selectOption('dendrogram');
  await expect.poll(async () => (await tree()).type).toBe('dendrogram');
  await pane().locator('a', { hasText: 'Branches' }).click();
  await pane().locator('label', { hasText: 'Smooth' }).click();
  await expect.poll(async () => (await tree()).mode).toBe('smooth');
  // Restyled after the redraw
  expect(await leaves().count()).toBe(await leafCount());
});

test('branch distances can be shown, rounded and sized', async () => {
  await set('tree-branch-distances-hide', false);
  await expect.poll(async () => (await tree()).branchDistances).toBe(true);
  await set('tree-round-true', true);
  const labels = () => view().locator('g.tidytree-link text').allTextContents();
  await expect.poll(async () => (await labels()).every(t => /^\d+$/.test(t))).toBe(true);
  await set('tree-branch-distance-size', 20);
  await expect.poll(() => view().locator('g.tidytree-link text').first().evaluate(el => el.style.fontSize)).toBe('20px');
  await set('tree-branch-distances-hide', true);
});

test('rounded distances stay rounded through an animated redraw', async () => {
  expect(await page.evaluate(() => session.style.widgets['tree-animation-on'])).toBe(true);
  await set('tree-branch-distances-hide', false);
  await set('tree-round-true', true);
  const labels = () => view().locator('g.tidytree-link text').allTextContents();
  await expect.poll(async () => (await labels()).every(t => /^\d+$/.test(t))).toBe(true);
  // The redraw fades the labels out, rewrites them and fades them back in,
  // over the 1.2 s animation (setAnimation(1200)). It starts a frame after the
  // mode is applied, and ends when no d3 transition is left running in the tree.
  await set('tree-mode', 'square');
  await expect.poll(async () => (await tree()).mode).toBe('square');
  await frames(page, 3);
  await view().evaluate(async el => {
    const running = () => Array.from(el.querySelectorAll('*')).some(node => d3.active(node));
    while (running()) await new Promise(requestAnimationFrame);
  });
  expect((await labels()).every(t => /^\d+$/.test(t))).toBe(true);
  await set('tree-mode', 'smooth');
  await set('tree-round-true', false);
  await set('tree-branch-distances-hide', true);
});

test('leaf sizes and colors follow the settings', async () => {
  await set('tree-leaf-node-size', 15);
  await expect.poll(() => leaves().first().getAttribute('r')).toBe('15');
  await page.evaluate(() => { session.style.widgets['node-color'] = '#00ff00'; MT.events.emit('node-color-change'); });
  await expect.poll(() => leaves().first().evaluate(el => el.style.fill)).toBe('rgb(0, 255, 0)');
});

test('leaf labels show the label variable', async () => {
  await set('tree-leaf-label-show', true);
  await expect.poll(async () => (await tree()).leafLabels).toBe(true);
  await set('tree-leaf-label-variable', 'state');
  const states = new Set(await page.evaluate(() => session.data.nodes.map(d => d.state == null ? '' : '' + d.state)));
  await expect.poll(async () => {
    const texts = await view().locator('g.tidytree-node-leaf text').allTextContents();
    return texts.length > 0 && texts.every(t => states.has(t));
  }).toBe(true);
  await set('tree-leaf-label-show', false);
});

test('clicking a leaf selects its node, and selections made elsewhere show', async () => {
  const color = await page.evaluate(() => session.style.widgets['selected-color']);
  const css = await page.evaluate(c => { const p = document.createElement('div'); p.style.color = c; return p.style.color; }, color);
  await leaves().first().dispatchEvent('click');
  await expect.poll(() => page.evaluate(() => session.data.nodes.filter(d => d.selected).length)).toBe(1);
  await expect.poll(() => leaves().first().evaluate(el => el.style.stroke)).toBe(css);
  await page.evaluate(() => { session.data.nodes.forEach(d => d.selected = false); MT.events.emit('node-selection-change'); });
  await expect.poll(() => leaves().first().evaluate(el => el.style.stroke)).not.toBe(css);
});

test('a leaf tooltip shows the tooltip variable', async () => {
  await set('tree-leaf-tooltip-variable', 'state');
  const state = await leaves().first().evaluate(el => {
    const id = d3.select(el).datum().data.id;
    return session.data.nodes.find(d => d._id === id).state;
  });
  // (TidyTree listens for mouseenter)
  const leaf = leaves().first();
  // Styling follows TidyTree's redraw, a frame later
  await expect(leaf).toHaveAttribute('title', state == null ? '' : '' + state);
  await leaf.dispatchEvent('mouseenter');
  await expect(page.locator('#tooltip')).toHaveText(state == null ? '' : '' + state);
  await leaf.dispatchEvent('mouseout');
});

test('the context menu rotates the tree', async () => {
  // Where each leaf is
  const order = () => view().locator('g.tidytree-node-leaf').evaluateAll(els => els.map(el => d3.select(el).datum().data.id + '@' + el.getAttribute('transform')).sort().join());
  await page.evaluate(() => { temp.phylogeneticTree.tree.setAnimation(0); });
  const before = await order();
  const branch = view().locator('g.tidytree-node-internal circle').first();
  await branch.dispatchEvent('contextmenu');
  const menu = view().locator('.tree-context-menu');
  await expect(menu).toBeVisible();
  await menu.locator('button', { hasText: 'Flip' }).click();
  await expect(menu).toBeHidden();
  await expect.poll(order).not.toBe(before);
});

test('reopening the view restores its settings', async () => {
  // The settings the tests above leave: a circular dendrogram with smooth branches and leaves of 15
  // (Chosen in the pane, as the layout and the branch mode are radio buttons it keeps in step)
  if (!await pane().isVisible()) await view().locator('button[title="Phylogenetic Tree Settings"]').click();
  await expect(pane()).toBeVisible();
  await pane().locator('a', { hasText: 'Tree' }).click();
  await pane().locator('label', { hasText: 'Circular' }).click();
  await pane().locator('select[data-setting="tree-type"]').selectOption('dendrogram');
  await pane().locator('a', { hasText: 'Branches' }).click();
  await pane().locator('label', { hasText: 'Smooth' }).click();
  await set('tree-leaf-node-size', 15);
  await expect.poll(async () => { const t = await tree(); return [t.layout, t.type, t.mode]; }).toEqual(['circular', 'dendrogram', 'smooth']);
  await closeView(page, 'phylogenetic_tree');
  expect(await page.evaluate(() => temp.phylogeneticTree)).toBeUndefined();
  await launchView(page, 'phylogenetic_tree');
  await expect.poll(() => leaves().count(), { timeout: 60000 }).toBe(await leafCount());
  const t = await tree();
  expect([t.layout, t.type, t.mode]).toEqual(['circular', 'dendrogram', 'smooth']);
  expect(await leaves().first().getAttribute('r')).toBe('15');
});

// Sessions from before patristic 0.7 have its old spelling of the variable (#360)
test('a saved size variable of "respresenting" opens as Representing', async () => {
  await closeView(page, 'phylogenetic_tree');
  await set('tree-leaf-node-radius-variable', 'respresenting');
  await launchView(page, 'phylogenetic_tree');
  const select = view().locator('select[data-setting="tree-leaf-node-radius-variable"]');
  await expect(select).toHaveValue('representing');
  await expect(select.locator('option:checked')).toHaveText('Representing');
  await expect.poll(() => leaves().count()).toBe(await leafCount());
  await set('tree-leaf-node-radius-variable', 'None');
});

test('the tree follows the panel size', async () => {
  const width = () => view().locator('svg').first().evaluate(el => el.getBoundingClientRect().width);
  const before = await width();
  await page.setViewportSize({ width: 1000, height: 900 });
  await expect.poll(width).toBeLessThan(before - 200);
  await page.setViewportSize({ width: 1400, height: 900 });
  await expect.poll(width).toBe(before);
});

for (const [filetype, filename] of [['nwk', 'tree-test.nwk'], ['svg', 'tree-test.svg'], ['png', 'tree-test.png']]) {
  test(`exports ${filetype}`, async () => {
    const modal = await openExport(page, view(), 'Export Phylogenetic Tree');
    await modal.getByPlaceholder('Filename').fill('tree-test');
    await modal.locator('select').selectOption(filetype);
    const [download] = await Promise.all([page.waitForEvent('download'), modal.locator('button', { hasText: 'Export' }).click()]);
    expect(download.suggestedFilename()).toBe(filename);
    if (filetype === 'nwk') {
      const newick = fs.readFileSync(await download.path(), 'utf8');
      expect(newick.trim().endsWith(';')).toBe(true);
      expect(await page.evaluate(newick => patristic.parseNewick(newick).getLeaves().length, newick)).toBe(await leafCount());
    }
    expect(errors).toEqual([]);
  });
}

// With Infer directionality on, each link ends at the leaf further from the two's
// common ancestor: A is 1 from A and B's, B is 3; from the root, A is 3, C is 4 and
// B is 5 (#360)
test('links are directed by the tree when directions are inferred', async ({ browser }) => {
  const page = await browser.newPage(), errors = watchErrors(page);
  await open(page);
  await page.evaluate(() => MT.settings.set('infer-directionality-false', false));
  await page.setInputFiles('#data-files', { name: 'tree.nwk', mimeType: 'text/plain', buffer: Buffer.from('((A:1,B:3):2,C:4);') });
  await expect(page.locator('#launch')).toBeEnabled();
  await page.click('#launch');
  await page.waitForFunction(() => session.data.clusters.length > 0);
  // (Only the links turned around are marked as directed)
  const links = await page.evaluate(() => {
    const g = session.data.graph, out = [];
    g.forEachEdge((e, s, t) => out.push(`${g.ids[s]}${g.ids[t]} ${!!(g.getFlags(e) & g.constructor.DIRECTED)}`));
    return out.sort();
  });
  expect(links).toEqual(['AB true', 'AC true', 'CB false']);
  expect(errors).toEqual([]);
  await page.close();
});

// Pairs with an infinite distance (saturated) used to make the tree join the wrong
// sequences without a word: here A with C, not B (#368). Every pair but A-B and C-D is
// infinite with TN93, so they are put further apart than any measured pair, and the
// user is told.
test('a tree with infinite distances joins the right pairs and says what it stood in', async ({ browser }) => {
  const page = await browser.newPage(), errors = watchErrors(page);
  await open(page);
  const fasta = '>A\nACGTACGTACGTACGTACGT\n>B\nACGTACGTACGTACGTACGA\n>C\nCATGCATGCATGCATGCATG\n>D\nCATGCATGCATGCATGCATC\n>E\nTTGGCCAATTGGCCAATTGG\n';
  await page.setInputFiles('#data-files', { name: 'saturated.fasta', mimeType: 'text/plain', buffer: Buffer.from(fasta) });
  await expect(page.locator('#launch')).toBeEnabled();
  await page.click('#launch');
  await page.waitForFunction(() => session.data.clusters.length > 0);
  await launchView(page, 'phylogenetic_tree');
  await expect(page.locator('.toast', { hasText: '8 pairs of sequences have an infinite distance' })).toBeVisible({ timeout: 60000 });
  const siblings = await page.evaluate(() => ['B', 'D'].map(id => temp.tree.getDescendant(id).parent.children.map(c => c.id).sort().join()));
  expect(siblings).toEqual(['A,B', 'C,D']);
  expect(errors).toEqual([]);
  await page.close();
});

// A structured clone of a tree as nested objects recursed, and overflowed in Chromium
// somewhere past 2,000 levels, so directions couldn't be inferred from a deep tree.
// Sent flat, 5,000 levels get through (#369).
test('a tree 5,000 levels deep reaches the directions worker', async () => {
  const flips = await page.evaluate(async () => {
    let newick = 'x0:1';
    for (let i = 1; i < 5000; i++) newick = '(' + newick + ',x' + i + ':1):1';
    const { fromBranch, transfer } = await import('/workers/flat-tree.js');
    const tree = fromBranch(patristic.parseNewick(newick + ';'));
    const out = await MT.runWorker('workers/compute-directionality.js',
      { sources: ['x0', 'x4999'], targets: ['x4999', 'x0'], tree }, { transfer: transfer(tree) });
    return Array.from(new Uint8Array(out.output));
  });
  expect(flips).toEqual([1, 0]);
});

// Colored by generation, a tree of generated sequences looked scrambled (#496). The tree
// was right and so was the drawing: neighbor joining's root is only where it stopped, and
// the Tree type places leaves by their number of branches from it. This checks the drawing:
// each leaf is in its own node's color, at its own depth in the computed tree (found here
// by its ID, apart from the drawing), and still is when rerooted at the first sequence.
test('each leaf is drawn in its node color at its depth in the tree, rerooted too (#496)', async ({ browser }) => {
  const page = await browser.newPage(), errors = watchErrors(page);
  await open(page);
  await page.evaluate(() => { document.querySelector('.generate-number').value = 60; document.querySelector('.generate-sequences').click(); });
  await expect(page.locator('#file-table .file-table-row')).toHaveCount(2);
  await page.click('#launch');
  await page.waitForFunction(() => session.data.nodes.length === 60 && document.getElementById('number-of-nodes').textContent !== '', null, { timeout: 60000 });
  await page.evaluate(() => { MT.settings.set('tree-animation-on', false); MT.settings.set('tree-type', 'tree'); MT.settings.set('node-color-variable', 'generation'); });
  await launchView(page, 'phylogenetic_tree');
  const view = page.locator('.lm_content:has(button[title="Export Phylogenetic Tree"])');
  await expect.poll(() => view.locator('g.tidytree-node-leaf circle').count(), { timeout: 60000 }).toBe(60);
  // For each leaf drawn: whether its color is its node's, and its x and its depth (in
  // branches) in the tree as computed, or rerooted at rootId
  const drawn = rootId => page.evaluate(rootId => {
    const nodes = new Map(session.data.nodes.map(d => [d._id, d]));
    const tree = rootId ? temp.tree.clone().getDescendant(rootId).reroot() : temp.tree;
    const depth = id => { let k = 0; for (let b = tree.getDescendant(id); b && b.parent; b = b.parent) k++; return k; };
    const color = c => { const p = document.createElement('div'); p.style.color = c; return p.style.color; };
    return Array.from(document.querySelectorAll('g.tidytree-node-leaf')).map(g => {
      const id = d3.select(g).datum().data.id, node = nodes.get(id);
      const x = Number(g.getAttribute('transform').match(/translate\(([^,]+)/)[1]);
      return { id, colored: g.querySelector('circle').style.fill === color(temp.style.nodeColorMap(node.generation)), x, depth: depth(id) };
    });
  }, rootId);
  // (The Tree type spaces depths evenly, so x is a fixed multiple of the depth)
  const check = leaves => {
    expect(new Set(leaves.map(d => d.id)).size).toBe(leaves.length);
    expect(leaves.filter(d => !d.colored).map(d => d.id)).toEqual([]);
    const step = Math.max(...leaves.map(d => d.x)) / Math.max(...leaves.map(d => d.depth));
    for (const d of leaves) expect(Math.abs(d.x - d.depth * step), d.id).toBeLessThan(0.01);
  };
  await expect.poll(async () => (await drawn()).every(d => d.colored)).toBe(true);
  check(await drawn());
  const first = await page.evaluate(() => session.data.nodes.find(d => Number(d.generation) === 0)._id);
  await view.locator(`g.tidytree-node-leaf circle[title="${first}"]`).dispatchEvent('contextmenu');
  await view.locator('.tree-context-menu button', { hasText: 'Set As Root' }).click();
  // (The new root is drawn where its leaf was, so it stays in the list, at depth 0)
  await expect.poll(async () => (await drawn(first)).find(d => d.id === first).x).toBe(0);
  check(await drawn(first));
  expect(errors).toEqual([]);
  await page.close();
});
