// The network search box takes typed text literally unless the regular-expression button is on (#402).
const { test, expect } = require('@playwright/test');
const { watchErrors, loadNetwork } = require('./helpers');

let page, errors;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await loadNetwork(page);
});
test.afterAll(() => page.close());

const selected = () => page.evaluate(() => session.data.nodes.filter(n => n.selected).length);

test('regex characters in the search box are plain text until the regex button is on', async () => {
  const button = page.locator('#regexbutton');
  await expect(button).toHaveAttribute('aria-pressed', 'false');
  await expect(button).toHaveAttribute('title', /regular expression/i);
  // "." would match every character as a pattern, but here it is a full stop
  await page.fill('#search', 'S.');
  await expect(page.locator('#search')).toHaveClass(/is-invalid/);
  expect(await selected()).toBe(0);
  // With the button on, the same text is a pattern
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#search')).not.toHaveClass(/is-invalid/);
  expect(await selected()).toBeGreaterThan(0);
  await button.click();
  await page.fill('#search', '');
});

test('a pattern that backtracks badly does not freeze the page while regex is off', async () => {
  const started = Date.now();
  await page.fill('#search', '(a|a)*bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb(');
  await expect(page.locator('#search')).toHaveClass(/is-invalid/);
  expect(Date.now() - started).toBeLessThan(5000);
  await page.fill('#search', '');
  expect(errors).toEqual([]);
});
