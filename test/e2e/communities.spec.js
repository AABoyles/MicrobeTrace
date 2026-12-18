// Communities inside clusters (#586): the panel in Settings > Link Filtering finds them in a
// worker, writes the node field `community` (named within clusters, 3a, 3b, ...), shows the count
// and the modularity, keeps the names on a second run, says when the network has changed since,
// and the find_communities WebMCP tool does the same.
const { test, expect } = require('@playwright/test');
const { watchErrors, loadNetwork, waitForModal } = require('./helpers');

let page, errors;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await loadNetwork(page, { webmcp: true });
  await page.click('#settings-tab');
  await waitForModal(page, '#global-settings-modal');
  await page.locator('#link-filtering-tab').click();
  await panel().locator('summary').click();
});
test.afterAll(() => page.close());

const panel = () => page.locator('#communities');
const status = () => page.locator('#communities-status');
const run = async () => {
  await panel().getByRole('button', { name: 'Find Communities' }).click();
  await expect(status()).toContainText('Modularity');
};
// Each node's community and cluster, and the visible network's links between them
const state = () => page.evaluate(() => ({
  nodes: session.data.nodes.map(d => ({ id: d._id, community: d.community, cluster: d.cluster, visible: d.visible })),
  fields: session.data.nodeFields.slice()
}));

test('Find Communities names communities within clusters and shows the modularity', async () => {
  await run();
  const { nodes, fields } = await state();
  expect(fields).toContain('community');
  const visible = nodes.filter(d => d.visible !== false);
  expect(visible.every(d => typeof d.community === 'string' && new RegExp('^' + d.cluster + '[a-z]+$').test(d.community))).toBe(true);
  const count = new Set(visible.map(d => d.community)).size;
  const clusters = new Set(visible.map(d => d.cluster)).size;
  expect(count).toBeGreaterThanOrEqual(clusters);
  const text = await status().textContent();
  expect(text).toContain(`${count.toLocaleString('en-US')} communit`);
  const modularity = Number(/Modularity (-?\d+(?:\.\d+)?)/.exec(text)[1]);
  expect(modularity).toBeGreaterThan(0);
  expect(modularity).toBeLessThanOrEqual(1);
  // The field is offered to color by
  await expect(page.locator('#node-color-variable option[value="community"]')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('a second run keeps every name, and a higher resolution finds more communities', async () => {
  await run();
  const first = (await state()).nodes.map(d => d.community);
  await run();
  expect((await state()).nodes.map(d => d.community)).toEqual(first);
  const resolution = panel().locator('#community-resolution');
  // The fixture's clusters are small, and a link's share of the whole network smaller still: it
  // takes a high resolution to split them
  await resolution.fill('100');
  await resolution.press('Enter');
  expect(await page.evaluate(() => MT.settings.get('community-resolution'))).toBe(100);
  await run();
  const more = new Set((await state()).nodes.map(d => d.community)).size;
  expect(more).toBeGreaterThan(new Set(first).size);
  await expect(status()).toContainText('(resolution 100)');
  await resolution.fill('1');
  await resolution.press('Enter');
});

test('changing the threshold says the communities are out of date', async () => {
  await run();
  await page.evaluate(() => MT.settings.set('link-threshold', 0.01));
  await expect(status()).toContainText('The network has changed since');
  await page.evaluate(() => MT.settings.set('link-threshold', 0.015));
  // The visibility change that marks the communities out of date is async: wait for it, or it
  // can land after the next run's summary and append the suffix to that instead.
  await expect(status()).toContainText('The network has changed since');
  await run();
  await expect(status()).not.toContainText('changed since');
});

test('the find_communities tool writes the field and reports the communities', async () => {
  const r = await page.evaluate(() => MTWebMCP.call('find_communities', { resolution: 1, weights: 'none', maxRows: 5 }));
  expect(r.field).toBe('community');
  expect(r.weights).toBe('none');
  expect(r.distanceField).toBe(null);
  expect(r.communities).toBeGreaterThan(0);
  expect(r.items.length).toBeLessThanOrEqual(5);
  expect(r.items[0].size).toBeGreaterThanOrEqual(r.items[r.items.length - 1].size);
  expect(await page.evaluate(() => MT.settings.get('community-weights'))).toBe('none');
  const named = await page.evaluate(() => new Set(session.data.nodes.map(d => d.community).filter(c => c != null)).size);
  expect(named).toBe(r.communities);
  await page.evaluate(() => MT.settings.set('community-weights', 'closeness'));
  expect(errors).toEqual([]);
});
