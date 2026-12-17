// Every view opens cleanly on an empty session: no page error, no console error or
// warning, and no failed request (#606). The views with nothing to show say so in their
// own note rather than throwing or logging.
const { test, expect } = require('@playwright/test');
const { watchErrors, open, launchView, closeView, frames, viewsReady } = require('./helpers');

test('every view opens with no data and logs no errors or warnings', async ({ page }) => {
  test.setTimeout(120000);
  const errors = watchErrors(page);
  page.on('console', m => {
    if (m.type() === 'warning') errors.push(`[warning] ${m.text()}`);
  });
  await open(page);
  // MT.views has a key for each view, so the list is the app's own, not a copy of it
  const views = await page.evaluate(() => Object.keys(MT.views));
  expect(views.length).toBeGreaterThan(10);
  const failures = {};
  for (const view of views) {
    const before = errors.length;
    await launchView(page, view);
    await frames(page, 3);
    // Lets the view's own async setup finish, so its errors are caught before it closes
    await viewsReady(page);
    await closeView(page, view);
    if (errors.length > before) failures[view] = errors.slice(before);
  }
  expect(failures).toEqual({});
});
