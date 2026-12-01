// A floating legend's header is not covered by its options button, the network's
// toolbar does not sit over the legend at a phone's width, and the Save dialog's
// Format menu shows its whole choice (#428). Each is a comparison of bounding boxes.
const { test, expect } = require('@playwright/test');
const { watchErrors, loadNetwork, waitForModal } = require('./helpers');

const box = async locator => locator.first().boundingBox();
const overlap = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;


for (const [width, height] of [[1366, 768], [360, 740]]) {
  test(`legend headers are clear of the options button and the toolbar at ${width} px`, async ({ browser }) => {
    const page = await browser.newPage({ viewport: { width, height } });
    const errors = watchErrors(page);
    await loadNetwork(page);
    await page.evaluate(() => { MT.settings.set('node-color-variable', 'cluster'); MT.settings.set('link-color-variable', 'origin'); });
    await expect.poll(() => page.locator('#node-color-table th').count()).toBeGreaterThan(0);
    for (const kind of ['node', 'link']) {
      const wrapper = page.locator(`#${kind}-color-table-wrapper`);
      await expect(wrapper).toBeVisible();
      const button = await box(wrapper.locator('.floater-menu-button'));
      // The header's text, and every header cell, is clear of the button
      const heads = wrapper.locator('th');
      for (let i = 0; i < await heads.count(); i++) {
        expect(overlap(button, await box(heads.nth(i))), `${kind} header ${i}`).toBe(false);
      }
      // The header's whole text is shown, not clipped by its cell
      expect(await heads.first().evaluate(th => th.scrollWidth <= th.clientWidth + 1)).toBe(true);
      // The network's toolbar is clear of the legend
      const toolbar = page.locator('.lm_content:has(.network-view) .view-controls');
      {
        await expect(toolbar.first()).toBeVisible();
        expect(overlap(await box(toolbar), await box(wrapper)), `${kind} legend and toolbar`).toBe(false);
      }
    }
    expect(errors).toEqual([]);
    await page.close();
  });
}

test('the Save dialog’s Format menu shows its whole choice', async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  const errors = watchErrors(page);
  await loadNetwork(page);
  await page.evaluate(() => bootstrap.Modal.getOrCreateInstance(document.getElementById('session-save-modal')).show());
  await waitForModal(page, '#session-save-modal');
  const select = page.locator('#save-file-format');
  await expect(select).toBeVisible();
  const fits = await select.evaluate(el => {
    const ctx = document.createElement('canvas').getContext('2d');
    const s = getComputedStyle(el);
    ctx.font = `${s.fontSize} ${s.fontFamily}`;
    const text = el.selectedOptions[0].textContent;
    const room = el.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight);
    return { text, need: ctx.measureText(text).width, room };
  });
  expect(fits.text).toBe('MicrobeTrace session');
  expect(fits.need).toBeLessThanOrEqual(fits.room);
  expect(errors).toEqual([]);
  await page.close();
});
