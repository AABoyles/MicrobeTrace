// Shared UI: the license dialog, the navbar menus, the settings dialog and its
// toggle buttons, and the search buttons.
const { test, expect } = require('@playwright/test');
const { fixtures, watchErrors, waitForModal, open, showSearch } = require('./helpers');

let page, errors;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
});
test.afterAll(() => page.close());

test('the license agreement shows and closes', async () => {
  await page.goto('/index.html');
  await expect(page.locator('dialog#license-agreement')).toBeVisible();
  await waitForModal(page, 'dialog#license-agreement');
  await page.click('#accept-agreement');
  await expect(page.locator('dialog#license-agreement')).toBeHidden();
});

test('Help opens the built-in help, and the wiki is a separate link', async () => {
  await open(page);
  await expect(page.locator('#help-tab')).toHaveAttribute('data-bs-target', '#help-modal');
  await expect(page.locator('#wiki-tab')).toHaveAttribute('target', '_blank');
});

const asksBeforeLeaving = () => page.evaluate(() => {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
});

// Loads the fixtures once: a test that needs the network in front of it calls
// this, and a page that has it already is left alone.
async function ensureLoaded() {
  if (await page.evaluate(() => document.getElementById('number-of-nodes')?.textContent) === '310') return;
  await open(page);
  await page.setInputFiles('#data-files', fixtures);
  await expect(page.locator('#file-table .file-table-row')).toHaveCount(3);
  await page.click('#launch');
  await expect(page.locator('#number-of-nodes')).toHaveText('310', { timeout: 120000 });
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
  await page.click('#settings-tab');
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

test('a toggle-button group switches its setting', async () => {
  await ensureLoaded();
  const dialog = page.locator('#global-settings-modal');
  const option = value => dialog.locator(`label:has([data-setting="link-prune"][value="${value}"])`);
  await page.click('#settings-tab');
  await expect(dialog).toBeVisible();
  const pane = await page.evaluate(() => document.querySelector('[data-setting="link-prune"][value="mst"]').closest('.tab-pane').id);
  await dialog.locator(`a[href="#${pane}"]`).click();
  await option('mst').click();
  await expect(option('mst').locator('input')).toBeChecked();
  await expect(option('none').locator('input')).not.toBeChecked();
  expect(await page.evaluate(() => MT.settings.get('link-prune'))).toBe('mst');
  await option('none').click();
  await expect(option('none').locator('input')).toBeChecked();
  await expect(option('mst').locator('input')).not.toBeChecked();
  expect(await page.evaluate(() => MT.settings.get('link-prune'))).toBe('none');
  await waitForModal(page, '#global-settings-modal');
  await dialog.locator('.modal-header .btn-close').click();
  await expect(dialog).toBeHidden();
});

test('single toggle buttons keep their state', async () => {
  await showSearch(page);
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
  await page.click('#new-tab');
  await expect(page.locator('#exit-modal')).toBeVisible();
  expect(errors).toEqual([]);
});
