// Shared UI: the license dialog, the navbar menus, the settings dialog and its
// toggle buttons, and the search buttons.
const { test, expect } = require('@playwright/test');
const { fixtures, watchErrors, waitForModal, open } = require('./helpers');

let page, errors;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
});
test.afterAll(() => page.close());

test('the license agreement shows and closes', async () => {
  await page.goto('/index.html');
  await expect(page.locator('dialog#licenseAgreement')).toBeVisible();
  await waitForModal(page, 'dialog#licenseAgreement');
  await page.click('#acceptAgreement');
  await expect(page.locator('dialog#licenseAgreement')).toBeHidden();
});

test('the development label shows only off the production site', async () => {
  await open(page);
  await expect(page.locator('#development-version')).toBeVisible();
  expect(await page.evaluate(() => ['localhost', 'microbetrace-git-main-team.vercel.app', 'microbetrace.vercel.app', ''].map(MT.isDevelopmentHost)))
    .toEqual([true, true, false, false]);
});

test('Help opens the built-in help, and the wiki is a separate link', async () => {
  await open(page);
  await expect(page.locator('#HelpTab')).toHaveAttribute('data-bs-target', '#help-modal');
  await expect(page.locator('#WikiTab')).toHaveAttribute('target', '_blank');
});

const asksBeforeLeaving = () => page.evaluate(() => {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
});

// Loads the fixtures once: a test that needs the network in front of it calls
// this, and a page that has it already is left alone.
async function ensureLoaded() {
  if (await page.evaluate(() => document.getElementById('numberOfNodes')?.textContent) === '310') return;
  await open(page);
  await page.setInputFiles('#data-files', fixtures);
  await expect(page.locator('#file-table .file-table-row')).toHaveCount(3);
  await page.click('#launch');
  await expect(page.locator('#numberOfNodes')).toHaveText('310', { timeout: 120000 });
}

test('files load and launch the network', async () => {
  await open(page);
  expect(await asksBeforeLeaving()).toBe(false);
  await ensureLoaded();
  // With data loaded, leaving the page asks first
  expect(await asksBeforeLeaving()).toBe(true);
});

test('the View menu opens and launches a view', async () => {
  await ensureLoaded();
  await page.click('text=View');
  const menu = page.locator('.dropdown-menu.show');
  await expect(menu.locator('.viewbutton').first()).toBeVisible();
  await menu.locator('.viewbutton[data-href="table"]').click();
  await expect.poll(() => page.evaluate(() => layout.contentItems.map(i => i.componentType))).toContain('table');
});

test('the settings dialog opens, switches tabs and closes', async () => {
  await ensureLoaded();
  const dialog = page.locator('#global-settings-modal');
  await page.click('#SettingsTab');
  await expect(dialog).toBeVisible();
  const tabs = dialog.locator('.nav-tabs .nav-link');
  await tabs.nth(1).click();
  await expect(tabs.nth(1)).toHaveClass(/active/);
  await tabs.nth(0).click();
  await waitForModal(page, '#global-settings-modal');
  // Opaque, and against the left edge
  const style = await dialog.locator('.modal-content').evaluate(el => ({ background: getComputedStyle(el).backgroundColor, left: el.getBoundingClientRect().left }));
  expect(style.background).toBe('rgb(255, 255, 255)');
  expect(style.left).toBeLessThan(40);
  await dialog.locator('.modal-header .btn-close').click();
  await expect(dialog).toBeHidden();
});

test('a toggle-button group switches the statistics panel', async () => {
  await ensureLoaded();
  // The statistics show with the network, so bring it back in front of the table
  await page.evaluate(() => MT.launchView('network'));
  const dialog = page.locator('#global-settings-modal');
  await page.click('#SettingsTab');
  await expect(dialog).toBeVisible();
  const pane = await page.evaluate(() => document.querySelector('[data-setting="network-statistics-show"][value="false"]').closest('.tab-pane').id);
  await dialog.locator(`a[href="#${pane}"]`).click();
  await dialog.locator('label:has([data-setting="network-statistics-show"][value="false"])').click();
  await expect(page.locator('label:has([data-setting="network-statistics-show"][value="false"])').locator('input')).toBeChecked();
  await expect(page.locator('label:has([data-setting="network-statistics-show"][value="true"])').locator('input')).not.toBeChecked();
  await expect(page.locator('#network-statistics-wrapper')).toBeHidden();
  await dialog.locator('label:has([data-setting="network-statistics-show"][value="true"])').click();
  await expect(page.locator('#network-statistics-wrapper')).toBeVisible();
  await waitForModal(page, '#global-settings-modal');
  await dialog.locator('.modal-header .btn-close').click();
  await expect(dialog).toBeHidden();
});

test('single toggle buttons keep their state', async () => {
  await ensureLoaded();
  await page.click('#casesensitivebutton');
  await expect(page.locator('#casesensitivebutton')).toHaveClass(/active/);
  expect(await page.evaluate(() => session.style.widgets['search-case-sensitive'])).toBe(true);
  await page.click('#casesensitivebutton');
  await expect(page.locator('#casesensitivebutton')).not.toHaveClass(/active/);
});

test('the New Session dialog opens', async () => {
  await ensureLoaded();
  await page.click('.navbar .nav-link.dropdown-toggle >> nth=0');
  await page.click('#NewTab');
  await expect(page.locator('#exit-modal')).toBeVisible();
  expect(errors).toEqual([]);
});
