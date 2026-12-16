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
  // (A cell read just as its table draws again has left the page and has no color: NaN, so the
  // poll in dark() tries again)
  const lum = color => {
    if (!/[\d.]+/.test(color)) return NaN;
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
// (Polled: some colors ease in when the theme changes.) Muted text, like a table's headings,
// is a step darker than the rest, still well clear of the background.
const dark = (locator, name, light = 0.5) => expect.poll(async () => {
  const { background, text } = await shade(locator);
  return [name, background < 0.1, text > light];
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
  await dark(table.locator('.mt-table th').first(), 'table header', 0.4);
  await dark(table.locator('.mt-table tbody td').first(), 'table cell');
  expect((await shade(table.locator('.mt-table'))).background).toBeLessThan(0.1);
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

// Dark mode draws on pure black, for OLED screens (#543); the page behind and between the views
// is the menu bar's dark gray, so nothing past them breaks from the bars around them
test('in dark, the default drawing background is pure black, on a page the menu bar\'s color', async () => {
  await expect(page.locator('html')).toHaveAttribute('data-bs-theme', 'dark');
  expect(await page.evaluate(() => MT.themeBackground())).toBe('#000000');
  const navbar = await page.evaluate(() => getComputedStyle(document.querySelector('.navbar')).backgroundColor);
  expect(navbar).toBe('rgb(43, 48, 53)');
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe(navbar);
  expect(await page.evaluate(() => getComputedStyle(document.querySelector('.lm_goldenlayout')).backgroundColor)).toBe(navbar);
  expect(await page.evaluate(() => getComputedStyle(document.querySelector('.lm_content')).backgroundColor)).toBe('rgb(0, 0, 0)');
  // The views draw on this color too, since their background is automatic (the default)
  expect(await page.evaluate(() => MT.settings.get('background-color'))).toBe('#000000');
});

// Dialogs and menus are a dark gray, so they stand off the black views (#543). Bootstrap
// paints them with --bs-body-bg, which must not be the views' black
test('in dark, an open dialog is dark gray while the views are black', async () => {
  await page.click('#SettingsTab');
  await waitForModal(page, '#global-settings-modal');
  const modal = page.locator('#global-settings-modal');
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.querySelector('#global-settings-modal .modal-content')).backgroundColor)).not.toBe('rgb(0, 0, 0)');
  expect(await page.evaluate(() => getComputedStyle(document.querySelector('#global-settings-modal .modal-content')).backgroundColor)).toBe('rgb(33, 37, 41)');
  expect(await page.evaluate(() => getComputedStyle(document.querySelector('.lm_content')).backgroundColor)).toBe('rgb(0, 0, 0)');
  await modal.locator('.modal-header .btn-close').click();
  await expect(modal).toBeHidden();
});

// The active panel tab takes the drawing background, so it joins the view under it, and its text
// takes the contrast color; inactive tabs are a neutral gray in both themes (#543)
test('the active panel tab takes the drawing background, and inactive tabs are gray', async () => {
  // Opens a second tab, so there is an inactive one to check (the table is the active one)
  // The page sets the colors on load, before any change (the active tab's fallback is the page's black)
  expect(await page.evaluate(() => document.documentElement.style.getPropertyValue('--mt-view-bg'))).toBe('#000000');
  await launchView(page, 'table');
  await viewsReady(page);
  const tabColors = () => page.evaluate(() => {
    const active = document.querySelector('.lm_header .lm_tab.lm_active');
    const inactive = document.querySelector('.lm_header .lm_tab:not(.lm_active)');
    return {
      setting: MT.settings.get('background-color'),
      active: [getComputedStyle(active).backgroundColor, getComputedStyle(active).color],
      inactive: getComputedStyle(inactive).backgroundColor
    };
  });
  const rgb = hex => `rgb(${[1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`;
  // The colors ease in when the theme changes, so these are polled
  const expectTabs = async (scheme, background, text, gray) => {
    await page.emulateMedia({ colorScheme: scheme });
    await expect(page.locator('html')).toHaveAttribute('data-bs-theme', scheme);
    await expect.poll(async () => {
      const { setting, active, inactive } = await tabColors();
      return { setting, active, inactive };
    }).toEqual({ setting: background, active: [rgb(background), text], inactive: gray });
  };
  await expectTabs('light', '#ffffff', 'rgb(0, 0, 0)', 'rgb(233, 236, 239)');
  await expectTabs('dark', '#000000', 'rgb(255, 255, 255)', 'rgb(52, 58, 64)');
  // A color the user picks (white text on this blue, since it is dark)
  await page.evaluate(() => MT.settings.set('background-color', '#336699'));
  await expect.poll(() => page.evaluate(() => document.querySelector('.lm_header .lm_tab.lm_active') && getComputedStyle(document.querySelector('.lm_header .lm_tab.lm_active')).backgroundColor)).toBe('rgb(51, 102, 153)');
  expect(await tabColors()).toEqual({ setting: '#336699', active: ['rgb(51, 102, 153)', 'rgb(255, 255, 255)'], inactive: 'rgb(52, 58, 64)' });
  // Back to auto: the theme's color again
  await page.evaluate(() => MT.settings.set('background-color', 'auto'));
  await expectTabs('dark', '#000000', 'rgb(255, 255, 255)', 'rgb(52, 58, 64)');
  // A light color picked in dark mode gets black text, and its close button is not inverted
  await page.evaluate(() => MT.settings.set('background-color', '#ffffff'));
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.querySelector('.lm_header .lm_tab.lm_active .lm_close_tab')).filter)).toBe('none');
  expect(await tabColors()).toEqual({ setting: '#ffffff', active: ['rgb(255, 255, 255)', 'rgb(0, 0, 0)'], inactive: 'rgb(52, 58, 64)' });
  await page.evaluate(() => MT.settings.set('background-color', 'auto'));
  expect(errors).toEqual([]);
});

test('the tab strip and a panel’s buttons are the menu bar’s color, and tabs share their panel’s border, in both themes', async () => {
  await launchView(page, 'table');
  const colors = () => page.evaluate(() => {
    const css = selector => getComputedStyle(document.querySelector(selector));
    const controls = document.querySelector('.lm_header .lm_controls');
    const header = controls.closest('.lm_header');
    return { nav: css('nav.navbar').backgroundColor, header: css('.lm_header').backgroundColor,
      controls: css('.lm_header .lm_controls').backgroundColor, panel: css('.lm_content').borderTopColor,
      tabs: [...document.querySelectorAll('.lm_header .lm_tab')].map(tab => getComputedStyle(tab).borderTopColor),
      top: controls.getBoundingClientRect().top - header.getBoundingClientRect().top };
  });
  for (const scheme of ['dark', 'light']) {
    await page.emulateMedia({ colorScheme: scheme });
    await expect.poll(async () => { const c = await colors(); return c.header === c.nav && c.controls === c.nav; }).toBe(true);
    const c = await colors();
    expect(c.tabs.length).toBeGreaterThan(1);
    expect(c.tabs.every(color => color === c.panel)).toBe(true);
    expect(c.top).toBe(0);
  }
  await page.emulateMedia({ colorScheme: 'dark' });
  expect(errors).toEqual([]);
});

test('the network summary along the bottom is the menu bar’s color, in both themes', async () => {
  // (Its color, whether or not it shows now)
  const colors = () => page.evaluate(() => [document.querySelector('nav.navbar'), document.getElementById('network-statistics')].map(el => getComputedStyle(el).backgroundColor));
  for (const scheme of ['dark', 'light']) {
    await page.emulateMedia({ colorScheme: scheme });
    await expect.poll(async () => { const [nav, summary] = await colors(); return nav === summary; }).toBe(true);
  }
  await page.emulateMedia({ colorScheme: 'dark' });
  expect(errors).toEqual([]);
});
