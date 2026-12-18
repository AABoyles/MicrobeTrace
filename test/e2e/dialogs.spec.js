// Dialogs and menus on the browser's <dialog> and popover (src/dialogs.js, #490): each dialog
// closes on Escape (the license excepted) and gives the focus back to the control that opened
// it, action dialogs are modal and close on a click on the dimmed page, the settings dialog
// leaves the page in use, and the menus keep Bootstrap's keys.
const { test, expect } = require('@playwright/test');
const { fixtures, watchErrors, waitForModal, launchView } = require('./helpers');

let page, errors;
// The tests share a page with the license accepted, so each runs alone (#177)
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await page.goto('/index.html');
  await waitForModal(page, '#license-agreement');
  await page.click('#accept-agreement');
  await expect(page.locator('#license-agreement')).toBeHidden();
});
test.afterAll(() => page.close());

const toggle = name => page.locator('nav .dropdown-toggle', { hasText: name });
const menuOf = name => toggle(name).locator('xpath=following-sibling::div[contains(@class, "dropdown-menu")]');
const focusedId = () => page.evaluate(() => document.activeElement && (document.activeElement.id || document.activeElement.textContent.trim()));

test('the license is modal and stays open on Escape', async ({ browser }) => {
  // Its own page, since the shared one has accepted the license already
  const page = await browser.newPage();
  const pageErrors = watchErrors(page);
  await page.goto('/index.html');
  await waitForModal(page, '#license-agreement');
  const license = page.locator('#license-agreement');
  expect(await license.evaluate(el => el.tagName === 'DIALOG' && el.matches(':modal'))).toBe(true);
  // Accept has the focus, so Enter on first load agrees rather than rejects (#601)
  expect(await page.evaluate(() => document.activeElement.id)).toBe('accept-agreement');
  // (Twice: a browser may close a dialog on a second Escape it couldn't cancel)
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(license).toBeVisible();
  // Nor does a click on the dimmed page close it
  await page.mouse.click(5, 5);
  await expect(license).toBeVisible();
  await page.click('#accept-agreement');
  await expect(license).toBeHidden();
  expect(pageErrors).toEqual([]);
  await page.close();
});

// The dialogs the menus open: each one's item, and the menu's button gets the focus back
const fromMenus = [
  ['File', '#share-data-tab', '#share-modal'],
  ['File', '#stash-data-tab', '#session-stash-modal'],
  ['File', '#recall-data-tab', '#session-recall-modal'],
  ['File', '#save-data-tab', '#session-save-modal'],
  ['File', '#new-tab', '#exit-modal'],
  ['Help', '#help-tab', '#help-modal'],
  ['Help', '#about-tab', '#about-modal']
];
for (const [menu, item, dialog] of fromMenus) {
  test(`${dialog} closes on Escape, and the ${menu} menu's button has the focus back`, async () => {
    await toggle(menu).click();
    await page.locator(item).click();
    await waitForModal(page, dialog);
    const el = page.locator(dialog);
    expect(await el.evaluate(d => d.matches(':modal'))).toBe(true);
    // The focus is in the dialog, and the rest of the page is inert to it
    expect(await el.evaluate(d => d.contains(document.activeElement))).toBe(true);
    await page.keyboard.press('Escape');
    await expect(el).toBeHidden();
    await expect(toggle(menu)).toBeFocused();
    await expect(menuOf(menu)).toBeHidden();
  });
}

test('a click on the dimmed page closes an action dialog', async () => {
  await page.keyboard.press('Control+s');
  await waitForModal(page, '#session-save-modal');
  const box = await page.locator('#session-save-modal .modal-content').boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height + 40);
  await expect(page.locator('#session-save-modal')).toBeHidden();
});

test('Settings leaves the page in use, closes on Escape and gives the focus back', async () => {
  await page.click('#settings-tab');
  await waitForModal(page, '#global-settings-modal');
  const settings = page.locator('#global-settings-modal');
  expect(await settings.evaluate(d => d.open && !d.matches(':modal'))).toBe(true);
  // The menus beside it still open
  await toggle('Help').click();
  await expect(menuOf('Help')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menuOf('Help')).toBeHidden();
  await expect(settings).toBeVisible();
  await settings.locator('.modal-header .btn-close').focus();
  await page.keyboard.press('Escape');
  await expect(settings).toBeHidden();
  await expect(page.locator('#settings-tab')).toBeFocused();
});

test('a view\'s export dialog closes on Escape, and its button has the focus back', async () => {
  await page.setInputFiles('#data-files', fixtures);
  await page.waitForFunction(() => document.querySelectorAll('#file-table .file-table-row').length >= 3);
  await page.click('#launch');
  await page.waitForFunction(() => session.data.clusters.length > 0, null, { timeout: 120000 });
  await page.waitForFunction(() => !layout.contentItems.some(i => i.componentType === 'files'));
  await launchView(page, 'graph');
  const button = page.locator('.lm_content:has(#graph-export-modal) button[title="Export Graph"]');
  await button.click();
  await waitForModal(page, '#graph-export-modal');
  expect(await page.locator('#graph-export-modal').evaluate(d => d.matches(':modal'))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(page.locator('#graph-export-modal')).toBeHidden();
  await expect(button).toBeFocused();
});

test('the menus open as popovers under their buttons, and keep Bootstrap\'s keys', async () => {
  const file = toggle('File'), menu = menuOf('File');
  await file.click();
  await expect(menu).toBeVisible();
  await expect(file).toHaveAttribute('aria-expanded', 'true');
  expect(await menu.evaluate(m => m.matches(':popover-open'))).toBe(true);
  const [button, box] = [await file.boundingBox(), await menu.boundingBox()];
  expect(Math.abs(box.x - button.x)).toBeLessThan(2);
  expect(box.y).toBeGreaterThanOrEqual(button.y + button.height - 1);
  expect(box.y).toBeLessThan(button.y + button.height + 8);
  // A second click closes it
  await file.click();
  await expect(menu).toBeHidden();
  await expect(file).toHaveAttribute('aria-expanded', 'false');
  // Down on the button opens it at the first item; the arrows move, and don't wrap
  await file.focus();
  await page.keyboard.press('ArrowDown');
  await expect(menu).toBeVisible();
  expect(await focusedId()).toBe('new-tab');
  await page.keyboard.press('ArrowUp');
  expect(await focusedId()).toBe('new-tab');
  await page.keyboard.press('ArrowDown');
  expect(await focusedId()).toBe('open-button');
  // Escape closes it and gives the focus back to the button
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(file).toBeFocused();
  // Up opens it at the last item
  await page.keyboard.press('ArrowUp');
  expect(await focusedId()).toBe('add-data-tab');
  // Tabbing out closes it
  await page.keyboard.press('Tab');
  await expect(menu).toBeHidden();
  // One menu at a time, and a click elsewhere closes it
  await toggle('File').click();
  await toggle('View').click();
  await expect(menuOf('File')).toBeHidden();
  await expect(menuOf('View')).toBeVisible();
  // (Beside the menu, not a fixed point: the menu is as tall as its items, #605)
  const view = await menuOf('View').boundingBox();
  await page.mouse.click(view.x + view.width + 40, view.y + 40);
  await expect(menuOf('View')).toBeHidden();
});

test('a dialog opened from the keyboard takes the menu away, and closing it gives the focus back', async () => {
  await toggle('Help').focus();
  await page.keyboard.press('ArrowDown');
  expect(await focusedId()).toBe('help-tab');
  await page.keyboard.press('Enter');
  await waitForModal(page, '#help-modal');
  await expect(menuOf('Help')).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(page.locator('#help-modal')).toBeHidden();
  await expect(toggle('Help')).toBeFocused();
});

test('no errors', () => { expect(errors).toEqual([]); });
