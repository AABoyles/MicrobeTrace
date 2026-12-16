// The Cluster Changes view (#454): an earlier session (a file, or a stash) read
// beside this one without replacing it; its clusters found at its own saved
// threshold or this session's; the changes listed and labelled; the network
// colored by them; the table exported; and the WebMCP tool.
const fs = require('fs');
const { test, expect } = require('@playwright/test');
const { watchErrors, loadNetwork, launchView, viewsReady, openExport, enableWebMCP, webmcp, tableIn } = require('./helpers');

let page, errors, earlier, dropped;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await enableWebMCP(page);
  await loadNetwork(page);
  // The earlier run: this session as saved (with its computed distances in
  // the compact form of #414), at a lower threshold, without one node, and with
  // a node that is gone now
  ({ earlier, dropped } = await page.evaluate(async () => {
    const saved = JSON.parse(await MT.sessionJSON());
    saved.style.widgets['link-threshold'] = parseFloat(saved.style.widgets['link-threshold']) / 3;
    const dropped = saved.data.nodes.find(d => d.seq)._id;
    saved.data.nodes = saved.data.nodes.filter(d => d._id !== dropped);
    saved.data.nodes.push({ _id: 'OLD1' });
    return { earlier: JSON.stringify(saved), dropped };
  }));
  await launchView(page, 'cluster_changes');
  await viewsReady(page);
});
test.afterAll(() => page.close());

const view = () => page.locator('.lm_content:has(.cluster-changes-view)');
const statuses = () => view().locator('.mt-table tbody td[data-field="status"]').allTextContents();

// Compares with the earlier session as a file
async function compareWithFile() {
  await view().locator('.cluster-changes-file').setInputFiles({ name: 'last-week.microbetrace', mimeType: 'application/json', buffer: Buffer.from(earlier) });
  await expect(view().locator('.cluster-changes-label')).toHaveText(/^Compared with last-week\.microbetrace, saved /);
}
// Compares, unless a comparison has been made, for the tests that work on its result
async function ensureCompared() {
  if (await page.evaluate(() => session.data.nodeFields.includes('cluster_change'))) return;
  await compareWithFile();
}
// The earlier session as a stash
const stashEarlier = () => page.evaluate(async json => {
  const { db } = await import('/src/db.js');
  await db.setItem('stash-' + Date.UTC(2026, 10, 1) + '-Last month', json);
}, earlier);

test('before a comparison it says what to choose', async () => {
  await expect(view().locator('.cluster-changes-note')).toBeVisible();
  await expect(view().locator('.cluster-changes-result')).toBeHidden();
  await expect(view().locator('.cluster-changes-at input[value="saved"]')).toBeChecked();
});

test('a session file is compared at its own saved threshold, without replacing this session', async () => {
  const before = await page.evaluate(() => ({ nodes: session.data.nodes.length, edges: session.data.graph.edgeCount, visible: session.data.graph.visibleCount }));
  await compareWithFile();
  await expect(view().locator('.cluster-changes-thresholds')).toContainText('(its own saved threshold)');
  await expect(view().locator('.cluster-changes-summary')).toContainText('1 node new to the data, 1 no longer in it.');
  // At a third of the threshold the earlier clusters were smaller: they have grown or merged since
  const listed = await statuses();
  expect(listed.length).toBeGreaterThan(0);
  expect(listed.some(s => s === 'Merged' || s === 'Grown' || s === 'New')).toBe(true);
  expect(await page.evaluate(() => ({ nodes: session.data.nodes.length, edges: session.data.graph.edgeCount, visible: session.data.graph.visibleCount }))).toEqual(before);
  // Each node knows its cluster's change, as a field to color by
  const field = await page.evaluate(dropped => ({
    listed: session.data.nodeFields.includes('cluster_change'),
    inMenu: Array.from(document.getElementById('node-color-variable').options).some(o => o.value === 'cluster_change'),
    values: Array.from(new Set(session.data.nodes.map(d => d.cluster_change))),
    dropped: session.data.nodes.find(d => d._id === dropped).cluster_change
  }), dropped);
  expect(field.listed).toBe(true);
  expect(field.inMenu).toBe(true);
  expect(field.values.every(v => typeof v === 'string')).toBe(true);
  expect(field.dropped).toBeTruthy();
});

test('the table is set in the color legends’ type, in a frame', async () => {
  await ensureCompared();
  // (Polled: a table may be drawn again as its view opens)
  const table = view().locator('.cluster-changes-grid > .mt-table');
  await expect(table.locator('tbody td').first()).toBeVisible();
  await expect.poll(async () => table.evaluate(el => {
    const cell = getComputedStyle(el.querySelector('tbody td')), head = getComputedStyle(el.querySelector('thead th'));
    return [cell.fontSize, cell.fontWeight, head.fontSize, head.fontWeight, getComputedStyle(el).borderTopWidth];
  })).toEqual(['13px', '400', '11.5px', '500', '1px']);
  expect(errors).toEqual([]);
});

test('at this session\'s threshold, the same clusters are unchanged', async () => {
  await ensureCompared();
  await view().locator('.cluster-changes-at input[value="current"]').check();
  await expect(view().locator('.cluster-changes-thresholds')).toContainText('(this session\'s threshold)');
  await expect.poll(async () => {
    const listed = await statuses();
    return listed.filter(s => s === 'Unchanged').length / Math.max(listed.length, 1);
  }).toBeGreaterThan(0.5);
  // Only the dropped node can change a cluster
  const listed = await statuses();
  expect(listed.filter(s => s !== 'Unchanged').length).toBeLessThanOrEqual(1);
  await view().locator('.cluster-changes-at input[value="saved"]').check();
});

test('the network can be colored by the change, and the table exported', async () => {
  await ensureCompared();
  await view().getByRole('button', { name: 'Color Nodes by Change' }).click();
  expect(await page.evaluate(() => MT.settings.get('node-color-variable'))).toBe('cluster_change');
  const modal = await openExport(page, view(), 'Export the table of changes');
  await modal.locator('[name="export-filename"]').fill('changes');
  const [download] = await Promise.all([page.waitForEvent('download'), modal.locator('.export-button').click()]);
  expect(download.suggestedFilename()).toBe('changes.csv');
  const text = fs.readFileSync(await download.path(), 'utf8');
  expect(text.split(/\r?\n/)[0]).toBe('Change,Cluster,Earlier clusters,Members,Members before,Joined,Left');
  // (A long table draws only the rows in sight: count its data)
  const rows = (await tableIn(view().locator('.cluster-changes-grid .mt-table'))).rows.length;
  expect(text.split(/\r?\n/).filter(Boolean).length).toBe(rows + 1);
});

test('a stash can be compared too, and a file that is not a session is refused', async () => {
  await stashEarlier();
  await view().locator('.cluster-changes-open').hover();
  await expect(view().locator('.cluster-changes-stash option', { hasText: 'Last month' })).toHaveCount(1);
  await view().locator('.cluster-changes-stash').selectOption({ label: await view().locator('.cluster-changes-stash option', { hasText: 'Last month' }).textContent() });
  await view().getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(view().locator('.cluster-changes-label')).toHaveText(/^Compared with Last month, saved /);

  await view().locator('.cluster-changes-file').setInputFiles({ name: 'notes.json', mimeType: 'application/json', buffer: Buffer.from('{"hello": 1}') });
  await expect(page.locator('.mt-toast-container .toast', { hasText: '"notes.json" can\'t be compared' })).toBeVisible();
  // (The comparison shown stays)
  await expect(view().locator('.cluster-changes-label')).toHaveText(/Last month/);
});

test('the compare_clusters tool compares with a stash, and the view shows it', async () => {
  await stashEarlier();
  const tools = webmcp(page);
  const result = await tools.call('compare_clusters', { name: 'Last month', threshold: 'current' });
  expect(result.comparedWith).toBe('Last month');
  expect(result.removed).toEqual(['OLD1']);
  expect(result.added).toEqual([dropped]);
  expect(result.counts.Unchanged).toBeGreaterThan(0);
  await expect(view().locator('.cluster-changes-thresholds')).toContainText('(this session\'s threshold)');
  expect(errors).toEqual([]);
});
