// The interface light or dark as the system is: Bootstrap's theme follows the
// system's setting, and changes with it; in dark, the menu bar, panel tabs,
// toolbars, settings panes, dialogs, floating tables, table views and
// multi-selects are dark, with light text. The network, graph, sankey and tree
// draw on the theme (unless a color is chosen), and Settings has a Light, Dark
// or System choice (#427).
const { test, expect } = require('@playwright/test');
const { watchErrors, loadNetwork, launchView, waitForModal, viewsReady } = require('./helpers');

let page, errors;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage({ colorScheme: 'dark' });
  errors = watchErrors(page);
  await loadNetwork(page);
});
test.afterAll(() => page.close());

// An element's background (the first one, up its ancestors, that isn't
// see-through) and text, as relative luminance from 0 (black) to 1 (white)
const shade = locator => locator.first().evaluate(el => {
  const lum = color => {
    const [r, g, b] = color.match(/[\d.]+/g).slice(0, 3).map(v => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  // (A faint tint, like a card header's, shows what's under it)
  const seeThrough = color => color === 'transparent' || /rgba/.test(color) && +color.match(/[\d.]+/g)[3] < 0.5;
  let bg = el;
  while (bg && seeThrough(getComputedStyle(bg).backgroundColor)) bg = bg.parentElement;
  return { background: lum(getComputedStyle(bg || document.body).backgroundColor), text: lum(getComputedStyle(el).color) };
});
// (Polled: some colors ease in when the theme changes)
const dark = (locator, name) => expect.poll(async () => {
  const { background, text } = await shade(locator);
  return [name, background < 0.1, text > 0.5];
}).toEqual([name, true, true]);

test('the interface follows the system’s light or dark setting, as it changes', async () => {
  await expect(page.locator('html')).toHaveAttribute('data-bs-theme', 'dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).toHaveAttribute('data-bs-theme', 'light');
  // Light as it was
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(248, 249, 250)');
  expect(await page.locator('nav.navbar').evaluate(el => getComputedStyle(el).backgroundColor)).toBe('rgb(248, 249, 250)');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-bs-theme', 'dark');
});

test('in dark, the menu bar, tabs, toolbar and settings pane are dark', async () => {
  await dark(page.locator('nav.navbar .nav-link'), 'menu bar');
  await page.locator('nav .dropdown-toggle').first().click();
  await dark(page.locator('.dropdown-menu.show .dropdown-item'), 'menu');
  await page.keyboard.press('Escape');
  await dark(page.locator('.lm_header .lm_tab.lm_active .lm_title'), 'active tab');
  const network = page.locator('.lm_content:has(.network-view)');
  await dark(network.locator('.view-controls .btn-light'), 'toolbar button');
  await network.locator('.settings-toggle').first().click();
  const pane = network.locator('.left-pane');
  await expect(pane).toBeVisible();
  await dark(pane.locator('label').first(), 'settings pane');
  await dark(pane.locator('.card-header button').first(), 'pane section header');
  // A chosen value in a multi-select
  await dark(pane.locator('.ts-wrapper.multi .ts-control > div').first(), 'multi-select item');
  await network.locator('.settings-toggle').first().click();
  // The floating color table
  await dark(page.locator('#link-color-table td').first(), 'color table');
});

test('in dark, dialogs, the threshold histogram and table views are dark', async () => {
  await page.click('#SettingsTab');
  await waitForModal(page, '#global-settings-modal');
  const dialog = page.locator('#global-settings-modal');
  await dark(dialog.locator('.modal-title'), 'dialog');
  // The histogram's bars stand out from the dialog
  expect(await dialog.locator('#link-threshold-sparkline .bar rect').first().evaluate(el => getComputedStyle(el).fill)).not.toBe('rgb(0, 0, 0)');
  await dialog.locator('.modal-header .btn-close').click();
  await expect(dialog).toBeHidden();
  await launchView(page, 'table');
  const table = page.locator('.lm_content:has(.table-grid)');
  await dark(table.locator('.tabulator-col-title').first(), 'table header');
  await dark(table.locator('.tabulator-row .tabulator-cell').first(), 'table cell');
  expect((await shade(table.locator('.tabulator-tableholder .tabulator-table'))).background).toBeLessThan(0.1);
  expect(errors).toEqual([]);
});

// The background the page paints for a view (#427)
const paint = selector => page.locator(selector).first().evaluate(el => {
  const s = getComputedStyle(el);
  return s.backgroundColor;
});
const luminance = color => {
  const [r, g, b] = color.match(/[\d.]+/g).slice(0, 3).map(Number);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
};
// The tests after the one that opens the tree need it too, so each opens it if it isn't open (#177)
const ensureTree = async () => {
  if (await page.locator('.tree').count() === 0) await launchView(page, 'phylogenetic_tree');
  await viewsReady(page);
};
const drawn = {
  network: '.network-view',
  graph: '.graph-plot',
  sankey_diagram: '.sankey-plot',
  phylogenetic_tree: '.tree'
};

test('in dark, the network, graph, sankey and tree draw on the theme, not white', async () => {
  // The default is automatic, not a color
  expect(await page.evaluate(() => MT.settings.raw('background-color'))).toBe('auto');
  // (Each is checked as it opens: a view in a background tab draws when shown)
  for (const [name, selector] of Object.entries(drawn)) {
    if (name !== 'network') { await launchView(page, name); await viewsReady(page); }
    await expect.poll(async () => luminance(await paint(selector)), { message: name }).toBeLessThan(0.2);
  }
  // Text and gridlines contrast with it
  expect(await page.evaluate(() => MT.settings.get('background-color-contrast'))).toBe('#ffffff');
  // Following the theme as it changes
  await page.emulateMedia({ colorScheme: 'light' });
  for (const name of ['network', 'phylogenetic_tree']) {
    const selector = drawn[name];
    await expect.poll(async () => luminance(await paint(selector)), { message: name }).toBeGreaterThan(0.9);
  }
  expect(await page.evaluate(() => MT.settings.get('background-color'))).toBe('#ffffff');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect.poll(() => page.evaluate(() => MT.settings.get('background-color'))).not.toBe('#ffffff');
});

test('a color the user chose stays, and an old session’s white loads as white', async () => {
  await ensureTree();
  await page.evaluate(() => MT.settings.set('background-color', '#ffffff'));
  await expect.poll(async () => luminance(await paint('.tree'))).toBeGreaterThan(0.9);
  expect(await page.evaluate(() => MT.settings.raw('background-color'))).toBe('#ffffff');
  await page.evaluate(() => MT.settings.set('background-color', 'auto'));
  await expect.poll(async () => luminance(await paint('.tree'))).toBeLessThan(0.2);
});

test('Settings chooses Light, Dark or System, kept in this browser and not in the session', async () => {
  await ensureTree();
  await page.click('#SettingsTab');
  await waitForModal(page, '#global-settings-modal');
  const dialog = page.locator('#global-settings-modal');
  await dialog.locator('#style-tab').click();
  const choice = dialog.locator('#theme-choice');
  await expect(choice.locator('option')).toHaveText(['System', 'Light', 'Dark']);
  await choice.selectOption('light');
  await expect(page.locator('html')).toHaveAttribute('data-bs-theme', 'light');
  await expect.poll(async () => luminance(await paint('.tree'))).toBeGreaterThan(0.9);
  expect(await page.evaluate(() => localStorage.getItem('microbetrace-theme'))).toBe('light');
  expect(await page.evaluate(() => JSON.stringify(session.style.widgets).includes('microbetrace-theme'))).toBe(false);
  // A reload keeps it, though the system is dark
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-bs-theme', 'light');
  await page.click('#SettingsTab');
  await waitForModal(page, '#global-settings-modal');
  await page.locator('#global-settings-modal #style-tab').click();
  await page.locator('#theme-choice').selectOption('dark');
  await expect(page.locator('html')).toHaveAttribute('data-bs-theme', 'dark');
  await page.locator('#theme-choice').selectOption('system');
  expect(await page.evaluate(() => localStorage.getItem('microbetrace-theme'))).toBeNull();
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).toHaveAttribute('data-bs-theme', 'light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-bs-theme', 'dark');
  expect(errors).toEqual([]);
});

// "Match the theme" is on from the first load (#540): the background follows the theme, and
// the demo session (the first-run button) keeps it on rather than storing a white
test('Match the theme is on in a fresh load, and in the demo', async ({ browser }) => {
  const fresh = await browser.newPage({ colorScheme: 'light' });
  await fresh.goto('/index.html');
  await fresh.waitForFunction(() => window.MT && window.session);
  await expect(fresh.locator('#background-color-auto')).toBeChecked();
  expect(await fresh.evaluate(() => MT.settings.raw('background-color'))).toBe('auto');
  await fresh.close();
  const demo = await browser.newPage({ colorScheme: 'dark' });
  await demo.goto('/index.html#demo');
  await demo.waitForFunction(() => window.session && session.data.nodes.length > 10, null, { timeout: 120000 });
  expect(await demo.evaluate(() => MT.settings.raw('background-color'))).toBe('auto');
  await expect(demo.locator('#background-color-auto')).toBeChecked();
  await demo.close();
});

// Dark mode is pure black, for OLED screens (#543): the page and the drawing background
test('in dark, the page and the default drawing background are pure black', async () => {
  await expect(page.locator('html')).toHaveAttribute('data-bs-theme', 'dark');
  expect(await page.evaluate(() => MT.themeBackground())).toBe('#000000');
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(0, 0, 0)');
  expect(await page.evaluate(() => getComputedStyle(document.querySelector('.lm_goldenlayout')).backgroundColor)).toBe('rgb(0, 0, 0)');
  // The views draw on this color too, since their background is automatic (the default)
  expect(await page.evaluate(() => MT.settings.get('background-color'))).toBe('#000000');
});

// Dialogs and menus are a dark gray, so they stand off the black page (#543). Bootstrap
// paints them with --bs-body-bg, which must not be the page's black
test('in dark, an open dialog is dark gray while the page is black', async () => {
  await page.click('#SettingsTab');
  await waitForModal(page, '#global-settings-modal');
  const modal = page.locator('#global-settings-modal');
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.querySelector('#global-settings-modal .modal-content')).backgroundColor)).not.toBe('rgb(0, 0, 0)');
  expect(await page.evaluate(() => getComputedStyle(document.querySelector('#global-settings-modal .modal-content')).backgroundColor)).toBe('rgb(33, 37, 41)');
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(0, 0, 0)');
  await modal.locator('.modal-header .btn-close').click();
  await expect(modal).toBeHidden();
});

// The panel tabs take the page's color in both themes, so they share its background (#543)
test('the panel tabs share the page background in both themes', async () => {
  // Opens a second tab, so there is an inactive one to check
  await launchView(page, 'table');
  // The colors ease in when the theme changes, so this is polled
  const tabsAndPage = () => page.evaluate(() => ({
    page: getComputedStyle(document.body).backgroundColor,
    tabs: Array.from(document.querySelectorAll('.lm_header .lm_tab:not(.lm_active)'), el => getComputedStyle(el).backgroundColor)
  }));
  for (const scheme of ['dark', 'light']) {
    await page.emulateMedia({ colorScheme: scheme });
    await expect(page.locator('html')).toHaveAttribute('data-bs-theme', scheme);
    await expect.poll(async () => {
      const { page: pageColor, tabs } = await tabsAndPage();
      return tabs.length > 0 && tabs.every(color => color === pageColor);
    }, { message: scheme }).toBe(true);
  }
  await page.emulateMedia({ colorScheme: 'dark' });
  expect(errors).toEqual([]);
});
