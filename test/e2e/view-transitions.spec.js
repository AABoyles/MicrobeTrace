// Quick page-wide changes (the interface theme) crossfade with a view
// transition where the browser has them and motion is allowed, and apply at
// once otherwise, with the same result and no errors (#491). These tests
// emulate each setting explicitly.
const { test, expect } = require('@playwright/test');
const { watchErrors, loadNetwork, waitForModal } = require('./helpers');

let page, errors;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await loadNetwork(page);
});
test.afterAll(() => page.close());

// Opens the Styling tab unless the theme choice is already showing, so each test can run alone
const showThemeChoice = async () => {
  if (await page.locator('#theme-choice').isVisible()) return;
  await page.click('#settings-tab');
  await waitForModal(page, '#global-settings-modal');
  await page.locator('#global-settings-modal #style-tab').click();
};
const chooseTheme = async value => {
  await showThemeChoice();
  await page.locator('#theme-choice').selectOption(value);
};
const theme = () => page.evaluate(() => document.documentElement.getAttribute('data-bs-theme'));

test('with motion allowed the theme change runs in a view transition and applies', async () => {
  await page.emulateMedia({ reducedMotion: 'no-preference', colorScheme: 'light' });
  await page.evaluate(() => {
    const real = document.startViewTransition;
    window.transitions = 0;
    if (real) document.startViewTransition = function (...args) { window.transitions++; return real.apply(this, args); };
  });
  await chooseTheme('dark');
  await expect.poll(theme).toBe('dark');
  const supported = await page.evaluate(() => typeof document.startViewTransition === 'function');
  if (supported) expect(await page.evaluate(() => window.transitions)).toBe(1);
});

test('with reduced motion the same change applies with no transition', async () => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.evaluate(() => { window.transitions = 0; });
  await showThemeChoice();
  await page.locator('#theme-choice').selectOption('light');
  expect(await theme()).toBe('light');
  await page.locator('#theme-choice').selectOption('dark');
  expect(await theme()).toBe('dark');
  expect(await page.evaluate(() => window.transitions)).toBe(0);
});

test('without startViewTransition the change still applies', async () => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.evaluate(() => { document.startViewTransition = undefined; });
  await showThemeChoice();
  await page.locator('#theme-choice').selectOption('light');
  expect(await theme()).toBe('light');
  await page.locator('#theme-choice').selectOption('dark');
  expect(await theme()).toBe('dark');
});

test('focus stays on the theme choice through a transition', async () => {
  await page.reload();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await loadNetwork(page);
  await chooseTheme('light');
  await expect.poll(theme).toBe('light');
  await page.locator('#theme-choice').focus();
  await page.locator('#theme-choice').selectOption('dark');
  await expect.poll(theme).toBe('dark');
  await expect(page.locator('#theme-choice')).toBeFocused();
});

test('no errors', () => expect(errors).toEqual([]));
