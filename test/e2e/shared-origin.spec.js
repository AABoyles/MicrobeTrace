// The page shares its origin with other sites on some hosts (#396, #397, #401):
// Delete everything leaves their storage alone, and another origin can't frame the app.
const { test, expect } = require('@playwright/test');
const { open, waitForModal } = require('./helpers');

test.use({ serviceWorkers: 'allow' });

test('Delete everything keeps another site\'s localStorage and cache', async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    localStorage.setItem('foreign-key', 'keep');
    localStorage.setItem('MT.debug', '1');
    await (await caches.open('foreign-cache')).put('/foreign', new Response('x'));
    await caches.open('microbetrace-test');
  });
  await page.click('button.nav-link:text-is("Help")');
  await page.click('#about-tab');
  await waitForModal(page, '#about-modal');
  await page.click('#delete-everything');
  await waitForModal(page, '#delete-everything-modal');
  await Promise.all([page.waitForNavigation(), page.click('#delete-everything-confirm')]);
  await page.waitForSelector('#data-files', { state: 'attached' });
  const left = await page.evaluate(async () => ({
    foreign: localStorage.getItem('foreign-key'),
    debug: localStorage.getItem('MT.debug'),
    caches: await caches.keys()
  }));
  expect(left.foreign).toBe('keep');
  expect(left.debug).toBeNull();
  expect(left.caches).toContain('foreign-cache');
  expect(left.caches).not.toContain('microbetrace-test');
});

// A bare page that frames `src`; the app's own CSP would block frames, so it isn't the parent
const parentPage = async (page, origin, src) => {
  await page.route(origin + '/parent-test.html', route => route.fulfill({
    contentType: 'text/html', body: `<!doctype html><iframe id="f" src="${src}" width="800" height="600"></iframe>`
  }));
  await page.goto(origin + '/parent-test.html');
  return page.frameLocator('#f');
};

test('a page on another origin sees a link, not the app', async ({ page, baseURL }) => {
  const framed = `http://127.0.0.1:${new URL(baseURL).port}/index.html`;
  // The server's own X-Frame-Options and frame-ancestors would block the frame before the page's check runs,
  // and GitHub Pages sends none, so take it off here
  await page.route(framed, async route => {
    const response = await route.fetch();
    const headers = { ...response.headers() };
    delete headers['x-frame-options'];
    // frame-ancestors 'self' in the CSP header blocks the frame too (#487)
    headers['content-security-policy'] = headers['content-security-policy'].replace(/ frame-ancestors [^;]*;/, '');
    await route.fulfill({ response, headers });
  });
  const inner = await parentPage(page, baseURL, framed);
  await expect(inner.locator('#framed-notice a')).toHaveText('Open MicrobeTrace Classic in its own tab');
  await expect(inner.locator('#data-files')).toHaveCount(0);
});

test('a same-origin frame still runs the app', async ({ page, baseURL }) => {
  const inner = await parentPage(page, baseURL, '/index.html');
  await expect(inner.locator('#data-files')).toBeAttached();
  await expect(inner.locator('#framed-notice')).toHaveCount(0);
});
