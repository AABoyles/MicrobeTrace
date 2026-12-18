// Small screens and large zoom (#275): the menus fold behind a toggler below
// 1200 px, the settings pane never overflows the window, and nothing makes
// the page scroll sideways at 1024 px or 320 px (400% zoom of 1280 px).
const { test, expect } = require('@playwright/test');
const { watchErrors, loadNetworkFast, launchView, closeView } = require('./helpers');

let page, errors;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  errors = watchErrors(page);
  await loadNetworkFast(page);
});
test.afterAll(() => page.close());

const overflowX = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

test('at 1280 px the menus are shown and the toggler is not', async () => {
  await expect(page.locator('.navbar-toggler')).toBeHidden();
  await expect(page.locator('#navbar-menus >> text="File"')).toBeVisible();
});

for (const width of [1024, 320]) {
  test(`at ${width} px the toggler opens and closes the menus`, async () => {
    await page.setViewportSize({ width, height: 800 });
    const toggler = page.locator('.navbar-toggler');
    await expect(toggler).toBeVisible();
    await expect(page.locator('#navbar-menus')).toBeHidden();
    await expect(toggler).toHaveAttribute('aria-expanded', 'false');
    await toggler.click();
    await expect(page.locator('#navbar-menus')).toBeVisible();
    await expect(toggler).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('#settings-tab')).toBeVisible();
    // A menu opens from it
    await page.locator('#navbar-menus .nav-link.dropdown-toggle', { hasText: 'File' }).click();
    await expect(page.locator('#new-tab')).toBeVisible();
    await page.locator('#navbar-menus .nav-link.dropdown-toggle', { hasText: 'File' }).click();
    await expect(page.locator('#new-tab')).toBeHidden();
    await expect(page.locator('#navbar-menus.collapse.show')).toBeVisible();
    await toggler.click();
    await expect(page.locator('#navbar-menus')).toBeHidden();
  });

  test(`at ${width} px the settings pane fits the window`, async () => {
    await page.setViewportSize({ width, height: 800 });
    await page.locator('.settings-toggle').first().click();
    const pane = page.locator('.left-pane:visible').first();
    await expect(pane).toBeVisible();
    await expect.poll(async () => (await pane.boundingBox()).x).toBeGreaterThanOrEqual(-1);
    const box = await pane.boundingBox();
    expect(box.width).toBeLessThanOrEqual(width);
    expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
    expect(await overflowX()).toBeLessThanOrEqual(0);
    await page.locator('.settings-toggle').first().click();
  });
}

// Phones (#603): the settings pane is a full-width sheet with a text Close, and the
// network summary along the bottom wraps its figures rather than cutting them off
for (const width of [390, 320]) {
  for (const scheme of ['light', 'dark']) {
    test(`at ${width} px in the ${scheme} theme the settings pane has a text Close that fits beside the toolbar`, async () => {
      await page.setViewportSize({ width, height: 844 });
      await page.emulateMedia({ colorScheme: scheme });
      await expect(page.locator('html')).toHaveAttribute('data-bs-theme', scheme);
      const toggle = page.locator('.settings-toggle').first();
      await toggle.click();
      const pane = page.locator('.left-pane:visible').first();
      await expect(pane).toBeVisible();
      const close = pane.locator('.pane-close');
      await expect(close).toHaveText('Close');
      await expect(close).toBeVisible();
      // (Measured once the pane has slid in: mid-slide its Close can still be over a button)
      await pane.evaluate(el => Promise.allSettled(el.getAnimations().map(a => a.finished)));
      const boxes = await page.evaluate(() => {
        const box = el => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, right: r.right, bottom: r.bottom }; };
        const pane = document.querySelector('.left-pane:not([hidden])');
        const toolbar = Array.from(pane.closest('.lm_content, .network-view').querySelectorAll('.view-controls .btn')).filter(b => b.offsetParent);
        return { close: box(pane.querySelector('.pane-close')), toolbar: toolbar.map(box) };
      });
      expect(boxes.close.right).toBeLessThanOrEqual(width);
      // The Close button sits clear of every toolbar button, not over one
      for (const b of boxes.toolbar) {
        const overlaps = boxes.close.x < b.right && b.x < boxes.close.right && boxes.close.y < b.bottom && b.y < boxes.close.bottom;
        expect(overlaps).toBe(false);
      }
      await close.click();
      await expect(pane).toBeHidden();
      await expect(toggle).not.toHaveClass(/active/);
    });
  }

  test(`at ${width} px the network summary shows every figure it has, wrapped`, async () => {
    await page.setViewportSize({ width, height: 844 });
    await page.emulateMedia({ colorScheme: 'light' });
    const summary = page.locator('#network-statistics');
    await expect(summary).toBeVisible();
    const fit = await summary.evaluate(el => ({ scroll: el.scrollWidth, client: el.clientWidth, white: getComputedStyle(el).whiteSpace }));
    expect(fit.white).toBe('normal');
    expect(fit.scroll).toBeLessThanOrEqual(fit.client + 1);
    await expect(page.locator('#number-of-total-nodes')).toHaveText(/^\d/);
    await expect(page.locator('#number-of-total-links')).toHaveText(/^[\d,]+$/);
    await expect(page.locator('#number-of-disjoint-components')).toHaveText(/^\d/);
    // Its figures are not cut off at the window's edge
    const right = await summary.evaluate(el => Array.from(el.querySelectorAll('.stat:not([hidden])'), s => s.getBoundingClientRect().right));
    for (const r of right) expect(r).toBeLessThanOrEqual(width + 1);
  });
}

// The Files view's footer buttons keep their labels on one line on a phone (#603): a button
// that doesn't fit moves to a row of its own rather than breaking its label in two
test('at 390 and 320 px the Files buttons keep their labels on one line', async () => {
  await launchView(page, 'files');
  const button = page.locator('.sequence-controls-button');
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(button).toBeVisible();
    await expect.poll(() => button.evaluate(el => getComputedStyle(el).whiteSpace)).toBe('nowrap');
    // One line: the button is no taller than Add Files beside it, and its label isn't cut off
    const [own, other] = await Promise.all([button.boundingBox(), page.locator('.file-footer label[for="data-files"]').boundingBox()]);
    expect(own.height).toBeLessThanOrEqual(other.height + 1);
    expect(await button.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    expect(own.x + own.width).toBeLessThanOrEqual(width + 1);
  }
  await closeView(page, 'files');
});

test('back at 1280 px the layout is as it was', async () => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('.navbar-toggler')).toBeHidden();
});

test('no errors', () => expect(errors).toEqual([]));
