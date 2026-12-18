// Tables and words: the aggregation by one variable sorted by count alone, its
// shares to one decimal; the table opening on useful columns, sized to fit; a loading log
// that adds up; files that can't be read saying so, and Launch waiting; a New
// dialog that says what it does; Save's formats by name; hover text without
// typos; one name for each thing; one pattern for dialog buttons; a View menu
// that lines up; and settings named for what they do.
const { test, expect } = require('@playwright/test');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { watchErrors, open, loadNetwork, launchView, viewsReady, waitForModal, tableIn } = require('./helpers');

let page, errors;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await loadNetwork(page);
});
test.afterAll(() => page.close());

const set = (key, value) => page.evaluate(([key, value]) => MT.settings.set(key, value), [key, value]);
async function opened(view) {
  await page.evaluate(view => {
    const item = layout.contentItems.find(i => i.componentType === view);
    if (item) item.parent.setActiveComponentItem(item, true);
  }, view);
  if (!(await page.evaluate(view => layout.contentItems.some(i => i.componentType === view), view))) await launchView(page, view);
  // (A view's markup and code load after it is added, so wait for that before reading its controls)
  await viewsReady(page);
}
const titles = selector => page.locator(selector).evaluateAll(els => els.map(el => el.getAttribute('title')));

test('the aggregation by one variable sorts by count alone, its shares to one decimal, right-aligned', async () => {
  await opened('aggregation');
  const view = page.locator('.lm_content:has(.aggregation-grid)').first();
  const pane = view.locator('.left-pane');
  if (!(await view.locator('.settings-toggle').evaluate(b => b.classList.contains('active')))) await view.locator('.settings-toggle').click();
  await pane.locator('.aggregation-x').selectOption('None');
  await pane.locator('.aggregation-y').selectOption('cluster');
  const table = view.locator('.mt-table');
  await expect.poll(async () => (await tableIn(table)).columns).toEqual(['Cluster', 'Number of Nodes']);
  const sorted = await table.locator('th[aria-sort]').allTextContents();
  expect(sorted.map(t => t.trim())).toEqual(['Number of Nodes']);
  const counts = (await tableIn(table)).rows.map(r => r.n);
  expect(counts).toEqual(counts.slice().sort((a, b) => b - a));
  await pane.locator('.aggregation-show').selectOption('percent');
  const shares = () => table.locator('tbody td.mt-right').allTextContents();
  await expect.poll(async () => (await shares()).every(text => /^\d+\.\d%$/.test(text))).toBe(true);
  expect(await table.locator('tbody td.mt-right').first().evaluate(el => getComputedStyle(el).textAlign)).toBe('right');
  await pane.locator('.aggregation-show').selectOption('count');
  await view.locator('.settings-toggle').click();
});

test('the table opens without its internal index, columns sized to fit, lists comma-separated', async () => {
  await opened('table');
  const view = page.locator('.lm_content:has(.table-grid)').first();
  const headers = view.locator('.mt-table th .mt-table-title');
  await expect(headers.first()).toBeVisible();
  const names = await headers.allTextContents();
  expect(names).not.toContain('Index');
  // Columns as wide as their contents: Origin's file names need more room than Degree
  const width = name => view.locator('.mt-table th', { hasText: new RegExp('^' + name + '$') }).evaluate(el => el.getBoundingClientRect().width);
  expect(await width('Origin')).toBeGreaterThan(await width('Degree') + 40);
  const origin = await view.locator('.mt-table tbody tr').first().locator('td[data-field="origin"]').textContent();
  expect(origin).toMatch(/\.\w+, \w/);
});

test('the loading log counts a node file’s rows, and says how many links are within the threshold', async () => {
  const messages = await page.evaluate(() => session.messages.join('\n'));
  const rows = fs.readFileSync(path.join(__dirname, 'fixtures', 'nodes.csv'), 'utf8').trim().split('\n').length - 1;
  expect(messages).toMatch(new RegExp(`Parsed \\d+ New, ${rows} Total Nodes from Node CSV`));
  const within = await page.evaluate(() => {
    const t = parseFloat(session.style.widgets['link-threshold']);
    let n = 0;
    session.data.graph.forEachValue('tn93', v => { if (v <= t) n++; });
    return n;
  });
  expect(messages).toContain(`${within.toLocaleString()} links are within the link threshold`);
});

test('a file that can’t be read as a link list says so, and Launch waits', async ({ browser }) => {
  const fresh = await browser.newPage();
  await open(fresh);
  const notes = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mt-')), 'notes.txt');
  fs.writeFileSync(notes, 'These are some notes about the outbreak, not a table.\nThey go on for a second line.\n');
  await fresh.setInputFiles('#data-files', notes);
  const row = fresh.locator('.file-table-row').first();
  await expect(row.locator('.file-problem')).toBeVisible();
  await expect(row.locator('.file-problem')).toContainText('No columns');
  await expect(fresh.locator('#launch')).toBeDisabled();
  await expect(fresh.locator('#launch')).not.toHaveAttribute('title', /Please select/);
  await fresh.close();
});

test('File › New asks to start a new session, says what goes, and offers to save first', async () => {
  await page.locator('nav .dropdown-toggle', { hasText: 'File' }).click();
  await page.click('#new-tab');
  await waitForModal(page, '#exit-modal');
  const dialog = page.locator('#exit-modal');
  await expect(dialog.locator('.modal-title')).toHaveText('Start a new session?');
  await expect(dialog.locator('.modal-body')).toContainText('data and settings');
  await expect(dialog.locator('#exit-button')).toHaveText('Start New Session');
  await dialog.locator('button', { hasText: 'Save First…' }).click();
  await waitForModal(page, '#session-save-modal');
  // Save names its formats, under a label
  const save = page.locator('#session-save-modal');
  await expect(save.locator('label[for="save-file-format"]')).toHaveText('Format');
  expect(await save.locator('#save-file-format option').allTextContents()).toEqual(['MicrobeTrace session', 'HIV-TRACE', 'Analysis report']);
  expect(await save.locator('#save-file-format').inputValue()).toBe('microbetrace');
  await save.locator('.modal-header .btn-close').click();
  await expect(save).toBeHidden();
  // Export formats read as names too
  await opened('table');
  const formats = await page.locator('.lm_content:has(.table-grid) [name="export-filetype"] option').first().textContent();
  expect(formats).toBe('CSV');
});

test('hover text reads right', async () => {
  const all = await page.evaluate(() => Array.from(document.querySelectorAll('[title]'), el => el.getAttribute('title')).join('\n'));
  for (const typo of ['Shoul ', 'nodes be colored', 'for your \n', 'should Microbe use', 'Highlight a node', 'Please select a Network']) {
    expect([typo, all.includes(typo)]).toEqual([typo, false]);
  }
  await opened('network');
  const row = label => page.locator('.lm_content:has(.network-view) .left-pane .form-group.row', { has: page.locator('.col-4', { hasText: new RegExp('^' + label + '$') }) }).first().getAttribute('title');
  expect(await row('Gridlines')).toMatch(/gridlines/i);
  expect(await row('Polygons')).toMatch(/shape|polygon/i);
});

test('each thing has one name', async () => {
  // (Views with a library mount once it has loaded, so their buttons appear a moment later)
  await opened('geo_map');
  await expect.poll(() => titles('.lm_content:has(.map-canvas) .view-controls button')).toEqual(expect.arrayContaining(['Map Settings', 'Export Map']));
  await opened('phylogenetic_tree');
  await expect.poll(() => titles('.lm_content:has(.tree) .view-controls button')).toEqual(expect.arrayContaining(['Phylogenetic Tree Settings', 'Export Phylogenetic Tree']));
  // Every settings button is "<View> Settings"
  const settings = await titles('.settings-toggle');
  expect(settings.every(t => /^[A-Z][\w ]+ Settings$/.test(t) && !t.startsWith('Toggle'))).toBe(true);
  expect(await page.locator('label[for="link-threshold"]').first().textContent()).toBe('Link Threshold');
  expect(await page.evaluate(() => Array.from(document.querySelectorAll('.sequence-controls-button, #sequence-controls-title'), el => el.textContent.trim()))).not.toContain('Sequence Controls');
});

test('dialogs’ main actions are blue, and settings dialogs close with Close', async () => {
  // (Every dialog, with those fetched when they first open, #663)
  await page.evaluate(() => import('/src/dialogs.js').then(m => m.loadAllDialogs()));
  expect(await page.locator('#recall-load-stash').getAttribute('class')).toContain('btn-primary');
  const dialogs = await page.evaluate(() => Array.from(document.querySelectorAll('.modal-footer .btn-success'), b => b.textContent.trim()));
  expect(dialogs).toEqual([]);
  const words = await page.evaluate(() => Array.from(document.querySelectorAll('.modal-footer button'), b => b.textContent.trim()));
  expect(words).not.toContain('Confirm');
  expect(words).not.toContain('OK');
});

test('the View menu has the network above two lined-up columns', async () => {
  await page.locator('nav .dropdown-toggle', { hasText: 'View' }).click();
  const menu = page.locator('.view-menu.show');
  await expect(menu).toBeVisible();
  const headings = await menu.locator('.dropdown-header').allTextContents();
  expect(headings).not.toContain('Sequences');
  const tops = await menu.locator(':scope > div:not(.view-menu-top) > .dropdown-header:first-child').evaluateAll(hs => hs.map(h => h.getBoundingClientRect().top));
  expect(tops.length).toBe(2);
  expect(Math.abs(tops[0] - tops[1])).toBeLessThan(2);
  await page.keyboard.press('Escape');
});

test('settings are named for what they do, and the tree’s menus turn labels and tooltips off', async () => {
  await opened('bubbles');
  expect(await page.locator('.lm_content:has(svg.bubbles) .left-pane .nav-link').allTextContents()).toContain('Layout');
  await opened('graph');
  await page.evaluate(() => MT.settings.set('graph-data', 'links'));
  // (A view is set up once its code has loaded, so its menus fill in a moment later)
  await expect.poll(() => page.locator('.lm_content:has(.graph-plot) [data-setting="graph-x"] option').allTextContents()).toContain('Distance');
  await opened('phylogenetic_tree');
  const pane = page.locator('.lm_content:has(.tree) .left-pane');
  await expect(pane.locator('[data-setting="tree-leaf-label-show"], [data-setting="tree-tooltip-show"]')).toHaveCount(0);
  await set('tree-leaf-label-variable', 'state');
  await expect.poll(() => page.evaluate(() => session.style.widgets['tree-leaf-label-show'])).toBe(true);
  await set('tree-leaf-label-variable', 'None');
  await expect.poll(() => page.evaluate(() => session.style.widgets['tree-leaf-label-show'])).toBe(false);
  await set('tree-leaf-tooltip-variable', 'None');
  await expect.poll(() => page.evaluate(() => session.style.widgets['tree-tooltip-show'])).toBe(false);
  await set('tree-leaf-tooltip-variable', '_id');
  expect(errors).toEqual([]);
});

test('one setting has one name, units and visible help, and the dialogs follow one convention (#271 #272 #274)', async () => {
  await opened('files');
  await expect(page.locator('#global-settings-modal-title')).toHaveText('Settings');
  await expect(page.locator('#link-threshold-unit')).toContainText('substitutions per site');
  expect(await page.locator('label[for="default-distance-threshold"]').first().textContent()).toMatch(/^\s*Link Threshold\s*$/);
  await expect(page.locator('#distance-metric-help')).toContainText(/Substitutions per site/);
  await expect(page.locator('#ambiguity-help')).not.toBeEmpty();
  await expect(page.locator('#filtering-epsilon-help')).toContainText('power of ten');
  await expect(page.locator('#global-settings-modal .modal-footer')).toContainText('Changes apply immediately');
  expect(await page.locator('#global-settings-modal .modal-footer button').allTextContents()).toEqual(['Close']);
  expect(await page.locator('#global-settings-modal').getAttribute('data-nonmodal')).toBe('');
  await expect(page.locator('#recall-delete-stash')).toHaveClass(/btn-outline-danger/);
  await expect(page.locator('label[for="stash-name"]')).toHaveText('Stash name');
});

test('the force-layout and sequence settings explain themselves in visible text (#291)', async () => {
  // Sequence Settings: the alignment scores and the audit's checks
  await opened('files');
  await page.locator('button', { hasText: 'Sequence Settings' }).first().click();
  await waitForModal(page, '#sequence-controls-modal');
  await expect(page.locator('#align-help')).toBeVisible();
  await page.locator('#sequence-auditor-tab').click();
  await expect(page.locator('#audit-cigar-help')).toBeVisible();
  await expect(page.locator('#audit-cigar-help')).toContainText('alignment code');
  await expect(page.locator('#audit-gaps-help')).toContainText('gap characters');
  await expect(page.locator('#audit-malformed-help')).toBeVisible();
  expect(await page.locator('#audit-cigar').getAttribute('aria-describedby')).toBe('audit-cigar-help');
  await page.locator('#sequence-controls-modal .modal-footer button', { hasText: 'Close' }).click();
  await expect(page.locator('#sequence-controls-modal')).toBeHidden();
  // The network's Physics settings
  await opened('network');
  const net = page.locator('.lm_content:has(button[title="Export Network"])').first();
  if (!await net.locator('.left-pane').isVisible()) await net.locator('button[title="Network Settings"]').click();
  await net.locator('.left-pane .nav-link', { hasText: 'Network' }).click();
  await net.locator('button[data-bs-target="#network-controls-physics"]').click();
  for (const id of ['node-charge', 'network-gravity', 'network-friction', 'network-link-strength']) {
    await expect(page.locator(`#${id}-help`)).toBeVisible();
    expect(await page.locator(`#${id}`).getAttribute('aria-describedby')).toBe(`${id}-help`);
  }
  await expect(page.locator('#node-charge-help')).toContainText('push each other apart');
  expect(errors).toEqual([]);
});

// The Table and Aggregation views' tables take the node color legend's type: its
// values' size and weight, and its headings' size, weight and color
test('the table views use the node color legend’s fonts', async () => {
  await set('node-color-variable', 'cluster');
  await set('node-color-table-show', true);
  const font = el => { const s = getComputedStyle(el); return { size: s.fontSize, weight: s.fontWeight, color: s.color }; };
  const legend = page.locator('#node-color-table');
  await expect(legend.locator('tbody td').first()).toBeAttached();
  const value = await legend.locator('tbody td:not(.legend-mark)').first().evaluate(font);
  const heading = await legend.locator('th').first().evaluate(font);
  for (const [view, content] of [['table', '.table-grid'], ['aggregation', '.aggregation-grid']]) {
    await opened(view);
    const table = page.locator(`.lm_content:has(${content}) .mt-table`).first();
    await expect(table.locator('tbody td').first()).toBeVisible();
    // (Polled: a view may draw its table again as it opens)
    await expect.poll(async () => { const cell = await table.locator('tbody td').last().evaluate(font); return [view, cell.size, cell.weight]; }).toEqual([view, value.size, value.weight]);
    await expect.poll(async () => [view, await table.locator('thead th').first().evaluate(font)]).toEqual([view, heading]);
    // (Counts line up. Polled as above: read once, it caught a cell without the
    // style while the view drew, and failed a nightly run, #644)
    if (view !== 'table') await expect.poll(() => table.locator('td.mt-right').first().evaluate(el => getComputedStyle(el).fontVariantNumeric)).toBe('tabular-nums');
  }
  expect(errors).toEqual([]);
});
