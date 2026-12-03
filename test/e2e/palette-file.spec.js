// Palettes (#451): Settings, Styling saves the colors of the values of a field as a palette file
// with no data in it, and loads one back onto another dataset by value name. This spec saves after
// a color is changed, reloads the demo, loads the file and sees the color restored, then checks
// that a hostile file is refused with nothing changed.
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { watchErrors, waitForModal } = require('./helpers');

let page, errors, savedPaletteText, changedField, changedValue;

// The color of a value in a field's colour table
const colorOf = ({ f, v }) => session.style.nodeColorsTable[f][session.style.nodeColorsTableKeys[f].findIndex(k => String(k) === v)];
let browser;
test.beforeAll(async ({ browser: b }) => {
  browser = b;
  page = await browser.newPage();
  errors = watchErrors(page);
});
test.afterAll(() => page.close());

// A new page with empty storage: the app restores an autostashed session at startup, which would
// keep the changed color, so "reloading the demo" needs a page that has never run the app
async function freshPage() {
  await page.close();
  page = await browser.newPage();
  errors = watchErrors(page);
}

// Opens the demo outbreak, colors the nodes by a categorical field and waits for its colour table
async function startDemo() {
  await page.goto('/index.html#demo');
  // The licence agreement is shown once per browser, and blocks the page until accepted
  const accept = page.locator('#acceptAgreement');
  await accept.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
  if (await accept.isVisible()) {
    await accept.click();
    await page.locator('dialog#licenseAgreement').waitFor({ state: 'hidden' });
  }
  await page.waitForFunction(() => window.session && session.data.nodes.length > 10, null, { timeout: 120000 });
  const field = await page.evaluate(() => session.data.nodeFields.find(f => {
    if (/^(id|lat|lon|date)$/i.test(f)) return false;
    const distinct = new Set(session.data.nodes.map(d => d[f]));
    return distinct.size >= 2 && distinct.size <= 8;
  }));
  await page.evaluate(f => MT.settings.set('node-color-variable', f), field);
  await page.waitForFunction(f => session.style.nodeColorsTableKeys[f] && session.style.nodeColorsTableKeys[f].length > 0, field);
  return field;
}

// Opens Settings on its Styling tab, where the palette controls are
async function openStyling() {
  await page.click('#SettingsTab');
  await waitForModal(page, '#global-settings-modal.show');
  await page.click('#style-tab');
}

// Changes the first color of the demo's colored field and saves the palette, leaving what the
// next test loads in `savedPaletteText`, `changedField` and `changedValue`. The first test and
// the one that loads the file both run it, so neither relies on the other having run (#177).
async function changeAndSave() {
  // (A page that has already opened the demo would only change its hash, not reload)
  await freshPage();
  const field = await startDemo();
  // Change the colour of the first row of the colour table, and remember which value it is
  const firstCell = page.locator('#node-color-table-wrapper td[data-value]').first();
  changedValue = await firstCell.getAttribute('data-value');
  const firstRow = firstCell.locator('xpath=..');
  changedField = field;
  await firstRow.locator('input[type="color"]').fill('#ff0000');
  await page.waitForFunction(({ f, v, color }) => session.style.nodeColorsTable[f][session.style.nodeColorsTableKeys[f].findIndex(k => String(k) === v)] === color,
    { f: changedField, v: changedValue, color: '#ff0000' });

  await openStyling();
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#palette-save')]);
  expect(download.suggestedFilename()).toBe('microbetrace-palette.json');
  savedPaletteText = fs.readFileSync(await download.path(), 'utf8');
  return field;
}

test('saving a palette after a color change writes the colors and no data', async () => {
  const field = await changeAndSave();
  const saved = JSON.parse(savedPaletteText);
  expect(saved.microbetracePalette).toBe(1);
  expect(saved.nodeColors[field][changedValue]).toBe('#ff0000');
  // No records from the data are in the file, only the colors and shapes of the values
  expect(Object.keys(saved).every(k => ['microbetracePalette', 'nodeColors', 'linkColors', 'nodeShapes'].includes(k))).toBe(true);
});

test('after a reload of the demo, loading the palette restores the saved color', async () => {
  await changeAndSave();
  await freshPage();
  const field = await startDemo();
  const v = changedValue;
  const before = await page.evaluate(colorOf, { f: field, v });
  expect(before).not.toBe('#ff0000');

  await openStyling();
  // The download is removed when its test ends, so the saved text is passed as the file's contents
  await page.setInputFiles('#palette-load', { name: 'microbetrace-palette.json', mimeType: 'application/json', buffer: Buffer.from(savedPaletteText) });
  await page.waitForFunction(({ f, v }) => session.style.nodeColorsTable[f][session.style.nodeColorsTableKeys[f].findIndex(k => String(k) === v)] === '#ff0000',
    { f: field, v });
  await expect(page.locator('.toast').filter({ hasText: 'Loaded' }).first()).toBeVisible();
});

test('a hostile palette file is refused, with a plain message and nothing changed', async () => {
  await freshPage();
  const field = await startDemo();
  const before = await page.evaluate(f => session.style.nodeColorsTable[f].slice(), field);

  await openStyling();
  await page.setInputFiles('#palette-load', path.join(__dirname, 'fixtures', 'palette-hostile.json'));
  await expect(page.locator('.toast').filter({ hasText: 'nothing was loaded' }).first()).toBeVisible();
  expect(await page.evaluate(f => session.style.nodeColorsTable[f], field)).toEqual(before);
  expect(await page.evaluate(() => ({}).polluted)).toBeUndefined();
  expect(await page.evaluate(() => Object.prototype.polluted)).toBeUndefined();
});

test('the palette controls have visible labels and the Help section names the format', async () => {
  await freshPage();
  await startDemo();
  await openStyling();
  await expect(page.getByLabel('Load Palette')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save Palette' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.waitForSelector('#global-settings-modal', { state: 'hidden' });
  await page.getByRole('button', { name: 'Help', exact: true }).click();
  await page.click('#HelpTab');
  await expect(page.locator('#help-palettes')).toBeVisible();
});

test('no unexpected errors', async () => {
  expect(errors.filter(e => !/favicon/.test(e))).toEqual([]);
});
