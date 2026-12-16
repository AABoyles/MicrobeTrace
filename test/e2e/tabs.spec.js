// Tabs (#565): the page's own small tab script, in place of Bootstrap's. Clicking a tab shows
// its pane, the arrow keys, Home and End move along the row with the focus, and a second copy
// of a view (suffixed ids) switches its own tabs and leaves the first copy's alone.
const { test, expect } = require('@playwright/test');
const { watchErrors, loadNetwork, waitForModal } = require('./helpers');

let page, errors;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await loadNetwork(page);
});
test.afterAll(() => page.close());

// The global settings dialog has four tabs in one row
async function openSettings() {
  await page.evaluate(() => MT.showModal('global-settings-modal'));
  await waitForModal(page, '#global-settings-modal');
  await page.locator('#node-filtering-tab').click();
}

test('clicking a tab shows its pane and hides the others', async () => {
  await openSettings();
  await page.locator('#style-tab').click();
  await expect(page.locator('#style-config')).toHaveClass(/\bactive\b.*\bshow\b|\bshow\b.*\bactive\b/);
  await expect(page.locator('#style-config')).toBeVisible();
  await expect(page.locator('#node-filtering-config')).not.toHaveClass(/\b(active|show)\b/);
  await expect(page.locator('#node-filtering-config')).toBeHidden();
  await expect(page.locator('#style-tab')).toHaveClass(/\bactive\b/);
  await expect(page.locator('#node-filtering-tab')).not.toHaveClass(/\bactive\b/);
  await expect(page.locator('#style-tab')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#node-filtering-tab')).toHaveAttribute('aria-selected', 'false');
  // Only the selected tab is a tab stop
  await expect(page.locator('#style-tab')).toHaveAttribute('tabindex', '0');
  await expect(page.locator('#node-filtering-tab')).toHaveAttribute('tabindex', '-1');
  expect(await page.evaluate(() => location.hash)).toBe('');
});

test('the tab events fire with the tabs they relate to', async () => {
  await openSettings();
  const seen = await page.evaluate(async () => {
    const log = [];
    const b = document.getElementById('link-filtering-tab');
    for (const type of ['hide.bs.tab', 'show.bs.tab', 'hidden.bs.tab', 'shown.bs.tab']) {
      document.addEventListener(type, e => log.push(`${type} ${e.target.id} ${e.relatedTarget.id}`), { once: true });
    }
    b.click();
    return log;
  });
  expect(seen).toEqual([
    'hide.bs.tab node-filtering-tab link-filtering-tab',
    'show.bs.tab link-filtering-tab node-filtering-tab',
    'hidden.bs.tab node-filtering-tab link-filtering-tab',
    'shown.bs.tab link-filtering-tab node-filtering-tab'
  ]);
});

test('arrow keys, Home and End move between tabs and the focus follows', async () => {
  await openSettings();
  const focused = () => page.evaluate(() => document.activeElement.id);
  await page.locator('#node-filtering-tab').focus();
  await page.keyboard.press('ArrowRight');
  expect(await focused()).toBe('link-filtering-tab');
  await expect(page.locator('#link-filtering-config')).toBeVisible();
  await expect(page.locator('#link-filtering-tab')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('End');
  expect(await focused()).toBe('agents-tab');
  await expect(page.locator('#agents-config')).toBeVisible();
  // Right from the last wraps to the first, and Left goes back
  await page.keyboard.press('ArrowRight');
  expect(await focused()).toBe('node-filtering-tab');
  await page.keyboard.press('ArrowLeft');
  expect(await focused()).toBe('agents-tab');
  await page.keyboard.press('Home');
  expect(await focused()).toBe('node-filtering-tab');
  await expect(page.locator('#node-filtering-config')).toBeVisible();
  await expect(page.locator('#agents-config')).toBeHidden();
  // Up and Down do nothing in a horizontal list
  await page.keyboard.press('ArrowDown');
  expect(await focused()).toBe('node-filtering-tab');
});

test('arrow keys skip a disabled tab', async () => {
  await openSettings();
  await page.evaluate(() => document.getElementById('link-filtering-tab').classList.add('disabled'));
  await page.locator('#node-filtering-tab').focus();
  await page.keyboard.press('ArrowRight');
  expect(await page.evaluate(() => document.activeElement.id)).toBe('style-tab');
  await page.evaluate(() => document.getElementById('link-filtering-tab').classList.remove('disabled'));
});

test('a second copy of a view switches its own tabs', async () => {
  await page.evaluate(() => MT.hideModal('global-settings-modal'));
  await page.evaluate(() => MT.loadLayout({ type: 'row', content: [
    { type: 'stack', content: [{ type: 'bubbles' }] },
    { type: 'stack', content: [{ type: 'bubbles', instance: 2 }] }
  ] }));
  await page.waitForFunction(() => layout.contentItems.length === 2 && layout.contentItems.every(i => !i.ready));
  const copy = n => page.locator('.lm_content').nth(n);
  for (const n of [0, 1]) {
    if (!(await copy(n).locator('.left-pane').isVisible())) await copy(n).locator('.settings-toggle').click();
  }
  const [first, second] = await page.evaluate(() => [...document.querySelectorAll('[role="tab"][id*="bubble-physics-tab"]')].map(t => t.id));
  expect(second).not.toBe(first);
  await page.locator(`#${second}`).click();
  await expect(page.locator(`#${second}`)).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator(`#${second}`)).toHaveClass(/\bactive\b/);
  await expect(page.locator(`#${first}`)).toHaveAttribute('aria-selected', 'false');
  // The first copy still shows its Nodes pane
  await expect(copy(0).locator('.tab-pane.active.show')).toHaveCount(1);
  await expect(copy(0).locator('[role="tab"].active')).toHaveText('Nodes');
  await expect(copy(1).locator('[role="tab"].active')).toHaveText('Layout');
  // Arrow keys work in the second copy
  await copy(1).locator('[role="tab"].active').focus();
  await page.keyboard.press('Home');
  await expect(copy(1).locator('[role="tab"].active')).toHaveText('Nodes');
  await expect(copy(0).locator('[role="tab"].active')).toHaveText('Nodes');
});

test('no errors', () => expect(errors).toEqual([]));
