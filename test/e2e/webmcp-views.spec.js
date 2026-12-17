// WebMCP tools for views (src/webmcp/views/)
const { test, expect } = require('@playwright/test');
const { watchErrors, loadNetworkFast, webmcp } = require('./helpers');

let page, errors, tools;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await loadNetworkFast(page, { webmcp: true });
  tools = webmcp(page);
});
test.afterAll(() => page.close());

// Tools that ask the user are allowed, as the user would
const call = (name, args) => tools.call(name, args);
const agent = (name, args) => tools.agent(name, args);

test('list_views and open_view', async () => {
  const list = await call('list_views');
  expect(list.views.map(v => v.id)).toContain('phylogenetic_tree');
  expect(list.views.find(v => v.id === 'network').open).toBe(true);
  const r = await call('open_view', { view: 'graph' });
  expect(r.openViews).toContain('graph');
  expect(r.activeViews).toContain('graph');
});

test('placement splits the layout', async () => {
  await call('open_view', { view: 'graph' });
  const r = await call('open_view', { view: 'table', placement: 'right', relativeTo: 'network' });
  expect(r.layout.type).toBe('row');
  const views = await call('list_views');
  expect(views.views.find(v => v.id === 'table').visible).toBe(true);
  expect(views.views.find(v => v.id === 'graph').visible).toBe(true);
  const set = await call('set_layout', { layout: { type: 'column', content: [{ type: 'stack', content: [{ type: 'network' }] }, { type: 'stack', content: [{ type: 'graph' }, { type: 'table' }], active: 'graph' }] } });
  expect(set.layout.type).toBe('column');
  expect(set.activeViews).toContain('graph');
  await call('close_view', { view: 'table' });
  expect((await call('get_layout')).openViews).not.toContain('table');
});

test('view settings are discoverable and settable', async () => {
  await call('open_view', { view: 'graph' });
  await call('focus_view', { view: 'graph' });
  const s = await call('get_view_settings', { view: 'graph' });
  const v = s.settings.find(x => x.key === 'graph-x');
  expect(v.type).toBe('choice');
  expect(v.options.length).toBeGreaterThan(2);
  const log = s.settings.find(x => x.key === 'graph-log');
  expect(log.type).toBe('boolean');
  const r = await call('set_view_settings', { view: 'graph', settings: { 'graph-log': true } });
  expect(r.changes[0].to).toBe(true);
  expect(await page.evaluate(() => document.querySelector('.graph-svg .axis--y .tick text').textContent)).toBe('1');
  await call('set_view_settings', { view: 'graph', settings: { 'graph-log': false } });
  await expect(call('set_view_settings', { view: 'graph', settings: { 'graph-x': 'nonsense' } })).rejects.toThrow(/must be one of/);
  const n = await call('get_view_settings', { view: 'network', open: true });
  expect(n.count).toBeGreaterThan(30);
  const range = n.settings.find(x => x.type === 'number' && x.control === 'slider');
  expect(range.max).toBeGreaterThan(range.min);
});

test('view actions', async () => {
  const a = await call('list_view_actions', { view: 'network' });
  expect(a.actions.map(x => x.title)).toContain('Pin all Nodes');
  const r = await call('invoke_view_action', { view: 'network', action: 'Pin all' });
  expect(r.state.pressed).toBe(true);
  expect(await page.evaluate(() => session.network.allPinned)).toBe(true);
  await call('invoke_view_action', { view: 'network', action: 'pin-all-nodes' });
  expect(await page.evaluate(() => session.network.allPinned)).toBe(false);
});

test('network control and layout', async () => {
  const s = await call('network_control', { action: 'fit' });
  expect(s.nodes).toBe(310);
  const l = await call('get_network_layout', { limit: 5 });
  expect(l.nodes).toHaveLength(5);
  expect(typeof l.nodes[0].x).toBe('number');
  const p = await call('network_control', { action: 'pin_all' });
  expect(p.allPinned).toBe(true);
  // The pin button follows, though it wasn't clicked (#326)
  await expect(page.locator('.pin-button')).toHaveAttribute('aria-pressed', 'true');
  await call('network_control', { action: 'unpin_all' });
});

test('images of every view', { tag: '@slow' }, async () => {
  const views = ['network', 'graph', 'heatmap', 'sankey_diagram', 'table', 'phylogenetic_tree', 'bubbles', 'waterfall', 'sequences', 'aggregation', 'geo_map'];
  for (const view of views) {
    await call('open_view', { view });
    const r = await agent('get_view_image', { view, maxWidth: 600 });
    expect(r.isError, view + ': ' + JSON.stringify(r.content[0].text)).toBeFalsy();
    const img = r.content.find(c => c.type === 'image');
    expect(img, view).toBeTruthy();
    expect(img.mimeType).toBe('image/png');
    const meta = JSON.parse(r.content.find(c => c.type === 'text').text).data;
    expect(meta.width, view).toBeLessThanOrEqual(600);
    const colors = await page.evaluate(async data => {
      const i = new Image(); i.src = 'data:image/png;base64,' + data; await i.decode();
      const c = document.createElement('canvas'); c.width = i.width; c.height = i.height;
      const x = c.getContext('2d'); x.drawImage(i, 0, 0);
      const d = x.getImageData(0, 0, c.width, c.height).data; const s = new Set();
      for (let k = 0; k < d.length; k += 16) s.add(d[k] << 16 | d[k + 1] << 8 | d[k + 2]);
      return s.size;
    }, img.data);
    console.log(view, meta.method, meta.width + 'x' + meta.height, colors + ' colors');
    expect(colors, view + ' looks blank').toBeGreaterThan(1);
  }
});

test('export_view returns content or downloads', async () => {
  await call('open_view', { view: 'graph' });
  await call('open_view', { view: 'phylogenetic_tree' });
  const nwk = await call('export_view', { view: 'phylogenetic_tree', format: 'nwk', download: false });
  expect(nwk.content).toMatch(/\(.*\);/);
  await call('open_view', { view: 'table' });
  const csv = await call('export_view', { view: 'table', format: 'csv', download: false });
  expect(csv.content.split('\n').length).toBeGreaterThan(100);
  const svg = await call('export_view', { view: 'network', format: 'svg', download: false });
  expect(svg.content).toMatch(/<svg/);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    call('export_view', { view: 'graph', format: 'png', filename: 'hist' })
  ]);
  expect(download.suggestedFilename()).toBe('hist.png');
  await expect(call('export_view', { view: 'graph', format: 'csv', download: false })).rejects.toThrow(/exports:/);
});

// (The Aggregation's variables are settings now (#553): the Table's Find box is a control that isn't)
test('set_view_control', async () => {
  await call('open_view', { view: 'table' });
  const s = await call('get_view_settings', { view: 'table' });
  const find = s.other_controls.find(c => c.label === 'Find');
  expect(find).toBeTruthy();
  const r = await call('set_view_control', { view: 'table', control: find.control, value: 'deg' });
  expect(r.value).toBe('deg');
  await call('set_view_control', { view: 'table', control: find.control, value: '' });
  await call('close_view', { view: 'table' });
});

test('no new errors', () => expect(errors).toEqual([]));

// The Table's column checkboxes are named for their fields, so an agent finds them among the
// view's other controls and checks them; its dataset and column lists are view settings (#553)
test('the Table’s columns can be seen and chosen by an agent', async () => {
  await call('open_view', { view: 'table' });
  const found = await call('get_view_settings', { view: 'table' });
  expect(found.settings.map(s => s.key)).toContain('table-dataset');
  const degree = found.other_controls.find(c => c.label === 'Degree');
  expect(degree).toMatchObject({ control: '[name="table-column-degree"]', type: 'boolean' });
  const checkedBefore = degree.value;
  await call('set_view_control', { view: 'table', control: degree.control, value: !checkedBefore });
  await expect.poll(() => page.evaluate(() => MT.settings.get('table-columns').nodes.includes('degree'))).toBe(!checkedBefore);
  await call('set_view_control', { view: 'table', control: degree.control, value: checkedBefore });
  await call('set_view_settings', { view: 'table', settings: { 'table-dataset': 'links' } });
  await expect.poll(async () => (await call('get_view_settings', { view: 'table' })).other_controls.some(c => c.control === '[name="table-column-source"]')).toBe(true);
  await call('set_view_settings', { view: 'table', settings: { 'table-dataset': 'nodes' } });
  await call('close_view', { view: 'table' });
  expect(errors).toEqual([]);
});
