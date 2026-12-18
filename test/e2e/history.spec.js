// Undo and redo for settings and the selection (#457): the keys, the Edit menu,
// a color, the link threshold and a search selection; and what is not undoable.
const { test, expect } = require('@playwright/test');
const { watchErrors, loadNetwork, waitForModal, showSearch } = require('./helpers');

let page, errors;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await loadNetwork(page);
});
test.afterAll(() => page.close());

const dialog = () => page.locator('#global-settings-modal');
const get = key => page.evaluate(key => MT.settings.get(key), key);
const selectedCount = () => page.evaluate(() => session.data.nodes.filter(d => d.selected).length);
const undoItem = () => page.locator('#undo-button');
const redoItem = () => page.locator('#redo-button');
const openEdit = async () => {
  await page.locator('nav .dropdown-toggle', { hasText: 'Edit' }).click();
  await expect(page.locator('nav .dropdown-menu.show')).toBeVisible();
};
async function openSettings(tab) {
  if (!await dialog().isVisible()) {
    await page.click('#settings-tab');
    await waitForModal(page, '#global-settings-modal');
  }
  await dialog().locator('.nav-link', { hasText: tab }).click();
}
async function closeSettings() {
  await dialog().locator('.modal-header .btn-close').click();
  await expect(dialog()).toBeHidden();
}
// Lets the last change stand as a step of its own, not part of the next one: waits
// until the history's own window (MT.history.window, 600 ms) has passed since it
const pause = () => page.waitForFunction(() => {
  const history = MT.history;
  const last = history.undos.at(-1);
  return !last || history.now() - last.time > history.window;
});

test('the Edit menu starts with Undo and Redo disabled, with names', async () => {
  await openEdit();
  await expect(undoItem()).toBeDisabled();
  await expect(redoItem()).toBeDisabled();
  await expect(page.getByRole('button', { name: /^Undo/ })).toHaveCount(1);
  await expect(page.getByRole('button', { name: /^Redo/ })).toHaveCount(1);
  await page.keyboard.press('Escape');
});

test('a color change is undone and redone from the keyboard', async () => {
  await openSettings('Styling');
  const before = await get('node-color');
  await dialog().locator('#node-color').fill('#00ff00');
  expect(await get('node-color')).toBe('#00ff00');
  await closeSettings();
  await page.keyboard.press('Control+z');
  expect(await get('node-color')).toBe(before);
  await page.keyboard.press('Control+Shift+z');
  expect(await get('node-color')).toBe('#00ff00');
  await page.keyboard.press('Control+z');
  expect(await get('node-color')).toBe(before);
  await page.keyboard.press('Control+y');
  expect(await get('node-color')).toBe('#00ff00');
  // The control shows what was restored
  await page.keyboard.press('Control+z');
  await openSettings('Styling');
  await expect(dialog().locator('#node-color')).toHaveValue(before);
  await closeSettings();
});

test('the link threshold is undone and redone from the Edit menu', async () => {
  await pause();
  await openSettings('Link Filtering');
  const before = await get('link-threshold');
  const threshold = dialog().locator('input[data-setting="link-threshold"]');
  await threshold.fill('0.005');
  await threshold.press('Enter');
  expect(await get('link-threshold')).toBe(0.005);
  await closeSettings();
  await openEdit();
  await expect(undoItem()).toBeEnabled();
  await undoItem().click();
  expect(await get('link-threshold')).toBe(before);
  await openEdit();
  await expect(redoItem()).toBeEnabled();
  await redoItem().click();
  expect(await get('link-threshold')).toBe(0.005);
  await openEdit();
  await undoItem().click();
  expect(await get('link-threshold')).toBe(before);
});

test('a selection is undone and redone, and keys in a text box are left to it', async () => {
  await showSearch(page);
  await pause();
  const search = page.locator('#search');
  await search.fill('S1');
  const count = await selectedCount();
  expect(count).toBeGreaterThan(0);
  // In the search box, Ctrl+Z is the box's own undo, not the app's
  // (The box's undo empties it, and the search follows; the app's undo is left alone)
  await search.press('Control+z');
  await expect(search).toHaveValue('');
  await search.fill('S1');
  await pause();
  const again = await selectedCount();
  expect(again).toBe(count);
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('Control+z');
  expect(await selectedCount()).toBe(0);
  await page.keyboard.press('Control+Shift+z');
  expect(await selectedCount()).toBe(count);
});

test('loading data and setting values from code are not steps, and a new session clears the history', async () => {
  await showSearch(page);
  await pause();
  // A selection is the step to undo (the test above leaves one too, so clear it first)
  const search = page.locator('#search');
  await search.fill('');
  await pause();
  await search.fill('S1');
  await pause();
  await page.evaluate(() => document.activeElement.blur());
  const count = await selectedCount();
  expect(count).toBeGreaterThan(0);
  await page.evaluate(() => MT.settings.set('node-color', '#123456'));
  await openEdit();
  // The set above was not a step: undo takes the selection, not the color
  await undoItem().click();
  expect(await get('node-color')).toBe('#123456');
  expect(await selectedCount()).toBe(0);
  await page.evaluate(() => { MT.settings.reload(); });
  await openEdit();
  await expect(undoItem()).toBeDisabled();
  await expect(redoItem()).toBeDisabled();
  await page.keyboard.press('Escape');
  expect(errors).toEqual([]);
});
