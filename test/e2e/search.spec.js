// The network search box: hidden until Edit > Find or Ctrl+F opens it, with a button that closes it;
// and it takes typed text literally unless the regular-expression button is on (#402).
const { test, expect } = require('@playwright/test');
const { watchErrors, loadNetwork, showSearch } = require('./helpers');

let page, errors;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await loadNetwork(page);
});
test.afterAll(() => page.close());

const selected = () => page.evaluate(() => session.data.nodes.filter(n => n.selected).length);

test('the search is hidden until Edit > Find or Ctrl+F opens it, and its button closes it', async () => {
  const form = page.locator('#search-form'), box = page.locator('#search');
  await page.evaluate(() => MT.showSearch(false));
  await expect(form).toBeHidden();
  // Edit > Find, which shows its shortcut, opens it with the focus in the box
  await page.locator('nav .dropdown-toggle', { hasText: 'Edit' }).click();
  const find = page.locator('#FindButton');
  await expect(find).toHaveText(/^Find\s*(Ctrl\+|⌘)F$/);
  await find.click();
  await expect(form).toBeVisible();
  await expect(box).toBeFocused();
  // Its close button hides it, and gives the focus to the page
  await page.getByRole('button', { name: 'Close search' }).click();
  await expect(form).toBeHidden();
  await expect(box).not.toBeFocused();
  // Ctrl+F opens it again, with what was typed selected, to type over
  await box.evaluate(el => { el.value = 'S1'; });
  await page.locator('#main-panel').focus();
  await page.keyboard.press('Control+f');
  await expect(form).toBeVisible();
  await expect(box).toBeFocused();
  expect(await box.evaluate(el => [el.selectionStart, el.selectionEnd])).toEqual([0, 2]);
  await box.evaluate(el => { el.value = ''; });
  expect(errors).toEqual([]);
});

test('regex characters in the search box are plain text until the regex button is on', async () => {
  await showSearch(page);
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
  await showSearch(page);
  const started = Date.now();
  await page.fill('#search', '(a|a)*bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb(');
  await expect(page.locator('#search')).toHaveClass(/is-invalid/);
  expect(Date.now() - started).toBeLessThan(5000);
  await page.fill('#search', '');
  expect(errors).toEqual([]);
});

test('opening the search does not make the menu bar taller', async () => {
  const height = () => page.locator('nav.navbar').evaluate(el => el.getBoundingClientRect().height);
  await page.evaluate(() => MT.showSearch(false));
  const closed = await height();
  await page.evaluate(() => MT.showSearch(true));
  await expect(page.locator('#search-form')).toBeVisible();
  expect(await height()).toBe(closed);
  await page.evaluate(() => MT.showSearch(false));
});
