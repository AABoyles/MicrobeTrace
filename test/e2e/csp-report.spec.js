// A content security policy violation is written to the loading log (src/csp-report.js, #670), so
// a break of the policy outside Chromium (where Trusted Types is not enforced) is not silent. The
// line names the directive and the source kind, and the page makes no request for it.
const { test, expect } = require('@playwright/test');
const { watchErrors } = require('./helpers');

test('a policy violation lands in the loading log, and the page keeps working', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/index.html');
  // An inline stylesheet is blocked by style-src (no 'unsafe-inline'). A style element is used, not
  // a script, because Trusted Types refuses a script's textContent before the policy can see it.
  await page.evaluate(() => {
    const style = document.createElement('style');
    style.textContent = 'p { color: red; }';
    document.head.appendChild(style);
  });
  await expect.poll(() => page.evaluate(() => session.messages.join('\n'))).toMatch(/Blocked by the content security policy: style-src\S* for inline/);
  // The browser's console error for the blocked style is the violation the test made; nothing else may fail
  expect(errors.filter(e => !/Refused to|Content Security Policy/.test(e))).toEqual([]);
});
