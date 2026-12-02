// GraphML, GEXF and GML files in the Files view (#306): each is recognised from its contents,
// shown as its own kind, and loads its nodes with their attributes and its links with their
// distances and direction. A file that is not well-formed says so and loads nothing.
const { test, expect } = require('@playwright/test');
const path = require('path');
const { watchErrors, open } = require('./helpers');

let page, errors;
test.beforeEach(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await open(page);
});
test.afterEach(async () => { expect(errors).toEqual([]); await page.close(); });

async function load(file, kind, label) {
  await page.setInputFiles('#data-files', path.join(__dirname, 'fixtures', file));
  await expect(page.locator('#file-table .file-table-row')).toHaveCount(1);
  await expect(page.locator('#file-table .file-detected')).toContainText(`Read as ${label} from its contents`);
  await expect(page.locator(`#file-table input[type=radio][value=${kind}]`)).toBeChecked();
  await expect(page.locator('#launch')).toBeEnabled();
  await page.click('#launch');
  await page.waitForFunction(() => session.data.nodes.length > 0, null, { timeout: 60000 });
  await page.waitForFunction(() => !document.querySelector('#loading-information-modal.show'), null, { timeout: 60000 });
}

const links = () => page.evaluate(() => {
  const metric = MT.settings.get('default-distance-metric');
  return session.data.links.map(l => ({ source: l.source, target: l.target, distance: l[metric], directed: !!l.directed }));
});

test('a GraphML network loads its nodes with typed fields and its links with weights as distances', async () => {
  await load('outbreak.graphml', 'graphml', 'GraphML');
  const nodes = await page.evaluate(() => session.data.nodes.map(d => ({ id: d._id, county: d.county, age: d.age, vaccinated: d.vaccinated })));
  expect(nodes.map(n => n.id).sort()).toEqual(['P1', 'P2', 'P3', 'P4']);
  expect(nodes.find(n => n.id === 'P1')).toEqual({ id: 'P1', county: 'Marion', age: 34, vaccinated: true });
  expect(await page.evaluate(() => session.data.nodeFields)).toEqual(expect.arrayContaining(['county', 'age', 'vaccinated']));
  const found = await links();
  expect(found).toHaveLength(3);
  expect(found.find(l => l.source === 'P1' && l.target === 'P2')).toEqual({ source: 'P1', target: 'P2', distance: 0.002, directed: false });
});

test('a GEXF network loads names from labels, its position and color, and directed links', async () => {
  await load('outbreak.gexf', 'gexf', 'GEXF');
  const p1 = await page.evaluate(() => session.data.nodes.find(d => d._id === 'P1'));
  expect(p1).toMatchObject({ county: 'Marion', age: 34, x: 1.5, y: -2.25, color: '#ff0010', size: 12.5 });
  const found = await links();
  expect(found.find(l => l.source === 'P1' && l.target === 'P2')).toMatchObject({ distance: 0.004, directed: true });
  expect(found.find(l => l.source === 'P2' && l.target === 'P3')).toMatchObject({ directed: false });
});

test('a GML network loads its labels as names and its edge weights as distances', async () => {
  await load('outbreak.gml', 'gml', 'GML');
  const ids = await page.evaluate(() => session.data.nodes.map(d => d._id).sort());
  expect(ids).toEqual(['P1', 'P2', 'P3']);
  expect((await links()).map(l => l.distance).sort()).toEqual([0.003, 0.012]);
});

test('a graph file that is not well-formed says so and loads nothing', async () => {
  const text = '<?xml version="1.0"?><!DOCTYPE g [<!ENTITY a "b">]><graphml><graph><node id="x"/></graph></graphml>';
  await page.setInputFiles('#data-files', { name: 'bad.graphml', mimeType: 'text/xml', buffer: Buffer.from(text) });
  await expect(page.locator('#file-table .file-table-row')).toHaveCount(1);
  await page.click('#launch');
  await expect(page.locator('.toast').filter({ hasText: /Could not read bad\.graphml as GraphML: it has a DOCTYPE/ })).toBeVisible({ timeout: 60000 });
  expect(await page.evaluate(() => session.data.nodes.length)).toBe(0);
  // The failure is logged, as the Files view logs every file it cannot read
  errors.splice(0, errors.length, ...errors.filter(e => !e.includes('DOCTYPE with an internal subset')));
});
