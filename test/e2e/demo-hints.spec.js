// What the demo shows out of the box: a map from its zip column (#425), and a
// note beside the link threshold, not a toast, about links with no distance (#426).
const { test, expect } = require('@playwright/test');
const { watchErrors, launchView, waitForModal, open } = require('./helpers');

let page, errors;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  await page.setViewportSize({ width: 1400, height: 900 });
  errors = watchErrors(page);
  await page.goto('/index.html#demo');
  await page.waitForFunction(() => window.session && session.data.nodes.length > 10 && session.data.clusters.length > 0, null, { timeout: 120000 });
  const accept = page.locator('#accept-agreement');
  await accept.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
  if (await accept.isVisible()) {
    await accept.click();
    await page.locator('dialog#license-agreement').waitFor({ state: 'hidden' });
  }
});
test.afterAll(() => page.close());

test("the map picks the demo's zip column and draws nodes, in each copy of the view", async () => {
  await launchView(page, 'geo_map');
  await expect.poll(() => page.evaluate(() => session.style.widgets['map-field-zipcode'])).toBe('zip');
  await expect.poll(() => page.evaluate(() => temp.geoMap ? temp.geoMap.drawn.nodes.length : 0), { timeout: 30000 }).toBeGreaterThan(0);
  await expect(page.locator('.view-needs:visible')).toHaveCount(0);
  // A second copy has its own settings, and finds the column too
  await page.getByRole('button', { name: 'View', exact: true }).click();
  await page.locator('.viewbutton', { hasText: /^\s*Map\s*$/ }).click();
  await page.waitForFunction(() => layout.contentItems.some(i => MT.viewId(i) === 'geo_map@2'));
  await expect.poll(() => page.evaluate(() => session.style.widgets['map-field-zipcode@2'])).toBe('zip');
  await expect(page.locator('.view-needs:visible')).toHaveCount(0);
});

test('column detection goes by name, then by values', async () => {
  const found = await page.evaluate(() => {
    const nodes = [{ Latitude: 10, Long: 20, ZIP_Code: '02139', State: 'MA', county: 'Wayne', zip5: 'abc' }, { Latitude: 11, Long: 21, ZIP_Code: '10001', State: 'NY', county: 'Erie', zip5: 'def' }];
    const fields = ['id', 'zip5', 'ZIP_Code', 'Latitude', 'Long', 'State', 'county'];
    return [MT.detectLocationFields(fields, nodes), MT.detectLocationFields(['zip', 'lat'], [{ zip: 'north', lat: 5 }])];
  });
  expect(found[0]).toEqual({ lat: 'Latitude', lon: 'Long', zipcode: 'ZIP_Code', county: 'county', state: 'State' });
  // Text is not a ZIP code, and a latitude needs a longitude
  expect(found[1]).toEqual({});
});

test('links with no distance get a dismissible note beside the link threshold, not a toast', async ({ browser }) => {
  const p = await browser.newPage();
  await open(p);
  await p.setInputFiles('#data-files', [{ name: 'l.csv', mimeType: 'text/csv', buffer: Buffer.from('a,b\nA,B\nB,C\n') }]);
  await expect(p.locator('#file-table .file-table-row')).toHaveCount(1);
  await p.click('#launch');
  await p.waitForFunction(() => session.data.nodes.length === 3 && session.data.clusters.length > 0, null, { timeout: 60000 });
  await expect(p.locator('.toast:visible', { hasText: 'no distance' })).toHaveCount(0);
  await p.click('#settings-tab');
  await waitForModal(p, '#global-settings-modal');
  await p.locator('#link-filtering-tab').click();
  const note = p.locator('#unmeasured-links-note');
  await expect(note).toBeVisible();
  await expect(note).toContainText("2 links have no distance");
  await p.locator('#unmeasured-links-dismiss').click();
  await expect(note).toBeHidden();
  expect(await p.evaluate(() => session.style.widgets['unmeasured-note-dismissed'])).toBe(true);
  await p.close();
});

test('nothing threw', () => expect(errors).toEqual([]));
