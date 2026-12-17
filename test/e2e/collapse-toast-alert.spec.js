// The app's own collapsing sections, toasts and dismissable alerts, in place of Bootstrap's
// Collapse, Toast and Alert (#565).
const { test, expect } = require('@playwright/test');
const { watchErrors, loadNetwork } = require('./helpers');

let page, errors;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await loadNetwork(page);
  await page.waitForFunction(() => temp.network && temp.network.points.length > 0);
});
test.afterAll(() => page.close());

const view = () => page.locator('.lm_content:has(button[title="Export Network"])').first();
const pane = () => view().locator('.left-pane');
const section = id => pane().locator('#' + id);
const toggle = id => pane().locator(`button[data-bs-target="#${id}"]`);

async function openNodeSettings() {
  if (!await pane().isVisible()) await view().locator('button[title="Network Settings"]').click();
  await expect(pane()).toBeVisible();
  await pane().locator('.nav-link', { hasText: 'Nodes' }).click();
}

test('a section opens and shuts by click and by keyboard, and its button says which', async () => {
  await openNodeSettings();
  // The labels section starts open and the shapes one shut, in one accordion
  await expect(section('node-controls-labels')).toBeVisible();
  await expect(section('node-controls-shapes')).toBeHidden();
  await expect(toggle('node-controls-shapes')).toHaveAttribute('aria-expanded', 'false');

  await toggle('node-controls-shapes').click();
  await expect(section('node-controls-shapes')).toBeVisible();
  await expect(toggle('node-controls-shapes')).toHaveAttribute('aria-expanded', 'true');
  await expect(toggle('node-controls-shapes')).not.toHaveClass(/collapsed/);
  // Opening one shuts the other
  await expect(section('node-controls-labels')).toBeHidden();
  await expect(toggle('node-controls-labels')).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle('node-controls-labels')).toHaveClass(/collapsed/);

  // The keyboard: Enter shuts it, and Space opens it again
  await toggle('node-controls-shapes').focus();
  await page.keyboard.press('Enter');
  await expect(section('node-controls-shapes')).toBeHidden();
  await expect(toggle('node-controls-shapes')).toHaveAttribute('aria-expanded', 'false');
  await page.keyboard.press('Space');
  await expect(section('node-controls-shapes')).toBeVisible();
  await expect(toggle('node-controls-shapes')).toHaveAttribute('aria-expanded', 'true');
});

test('the menus\' toggle on a narrow window shows and hides them', async () => {
  await page.setViewportSize({ width: 600, height: 800 });
  const toggler = page.locator('.navbar-toggler');
  await expect(page.locator('#navbar-menus')).toBeHidden();
  await toggler.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#navbar-menus')).toBeVisible();
  await expect(toggler).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Space');
  await expect(page.locator('#navbar-menus')).toBeHidden();
  await expect(toggler).toHaveAttribute('aria-expanded', 'false');
  await page.setViewportSize({ width: 1280, height: 720 });
});

test('a toast shows, closes by its button, and hides on its own', async () => {
  await page.evaluate(() => {
    MT.toast.info('Closed by hand', 60);
    MT.toast.success('Hides itself', 0.6);
  });
  const hand = page.locator('.mt-toast-container .toast', { hasText: 'Closed by hand' });
  const own = page.locator('.mt-toast-container .toast', { hasText: 'Hides itself' });
  await expect(hand).toBeVisible();
  await expect(hand).toHaveAttribute('role', 'status');
  await expect(own).toBeVisible();
  await expect(own).toBeHidden({ timeout: 5000 });
  await expect(hand).toBeVisible();
  await hand.getByRole('button', { name: 'Dismiss notification' }).click();
  await expect(hand).toBeHidden();
});

test('a toast waits while the pointer is on it, and a problem is announced as an alert', async () => {
  // (A long delay, so that the hover below lands well before the toast would hide on its own)
  await page.evaluate(() => MT.toast.warning('Held while read', 3));
  const toast = page.locator('.mt-toast-container .toast', { hasText: 'Held while read' });
  await expect(toast).toHaveAttribute('role', 'alert');
  await toast.hover();
  // Checks that the toast is NOT hidden: longer than its 3 s, so it would have
  // gone by now if the hover did not hold it (a fixed wait is the point)
  await page.waitForTimeout(3500);
  await expect(toast).toBeVisible();
  await page.mouse.move(5, 5);
  await expect(toast).toBeHidden({ timeout: 5000 });
});

test('an alert closes with its button, by click and by keyboard', async () => {
  await page.evaluate(() => {
    for (const name of ['one', 'two']) {
      const alert = document.createElement('div');
      alert.className = 'alert alert-warning alert-dismissible';
      alert.setAttribute('role', 'alert');
      alert.id = 'test-alert-' + name;
      const text = document.createElement('p');
      text.textContent = 'Alert ' + name;
      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'btn-close';
      close.setAttribute('data-bs-dismiss', 'alert');
      close.setAttribute('aria-label', 'Close');
      alert.append(text, close);
      document.body.prepend(alert);
    }
  });
  await expect(page.locator('#test-alert-one')).toBeVisible();
  await page.locator('#test-alert-one').getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('#test-alert-one')).toHaveCount(0);
  await page.locator('#test-alert-two').getByRole('button', { name: 'Close' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#test-alert-two')).toHaveCount(0);
});

test('no errors were logged', () => {
  expect(errors).toEqual([]);
});
