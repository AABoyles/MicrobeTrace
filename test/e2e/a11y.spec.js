// Accessibility: every control has a name (a color swatch from its row, as in
// "G0 color"; a menu from its label), and every dialog from its title; the
// settings panes' tabs are wired to their panels; draggable rows and tables
// have no roles they don't play; and the timeline's Play button and the
// warnings' links can be read. axe (https://github.com/dequelabs/axe-core)
// checks them against WCAG 2.0 to 2.2 A and AA and axe's best practices, in
// light and dark: each view with its settings pane open, the dialogs (Settings,
// Save, Stash, Recall, Help, About and its confirmation, loading, licence,
// Sequence Settings and an export dialog from every view), a view with no data,
// a toast with an action, and the narrow window with the menus open.
const { test, expect } = require('@playwright/test');
const { watchErrors, open, loadNetworkFast, launchView, waitForModal, loadAxe } = require('./helpers');

let page, errors;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await loadNetworkFast(page);
});
test.afterAll(() => page.close());

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];
// What axe finds against those tags, as "rule: element" lines
async function axe(page, context = null, rules) {
  if (!(await page.evaluate(() => !!window.axe))) {
    await loadAxe(page);
  }
  return page.evaluate(async ([context, rules, tags]) => {
    const options = rules ? { runOnly: { type: 'rule', values: rules } } : { runOnly: { type: 'tag', values: tags } };
    const { violations } = await window.axe.run(context || document, { ...options, resultTypes: ['violations'] });
    return violations.flatMap(v => v.nodes.map(n => `${v.id}: ${n.target.join(' ')}`));
  }, [context, rules, TAGS]);
}
const set = (key, value) => page.evaluate(([key, value]) => MT.settings.set(key, value), [key, value]);
const views = ['table', 'aggregation', 'graph', 'heatmap', 'gantt', 'bubbles',
  'sankey_diagram', 'geo_map', 'phylogenetic_tree', 'waterfall', 'cluster_growth', 'sequences', 'network_statistics'];
async function opened(view) {
  if (!(await page.evaluate(view => layout.contentItems.some(i => i.componentType === view), view))) await launchView(page, view);
  await page.evaluate(view => { const item = layout.contentItems.find(i => i.componentType === view); item.parent.setActiveComponentItem(item, true); }, view);
}
// The views' dialogs and tabs exist only once the views are open, so the tests that count them
// open every view first and can run alone
async function openAllViews() {
  for (const view of views) await opened(view);
  await opened('network');
}
// A control's name, as far as these controls go: its own, or its label's
const unnamed = () => page.evaluate(() => Array.from(document.querySelectorAll('input:not([type=hidden]), select, textarea'))
  .filter(el => !el.getAttribute('aria-label') && !el.getAttribute('aria-labelledby') && !Array.from(el.labels || []).some(l => l.textContent.trim()))
  .map(el => (el.closest('[id]') || {}).id + ' ' + el.outerHTML.slice(0, 120)));

test('every control has a name, the color swatches from their rows', async () => {
  await set('node-color-variable', 'cluster');
  await set('node-color-table-show', true);
  await set('link-color-variable', 'origin');
  await set('link-color-table-show', true);
  await openAllViews();
  await set('polygons-show', true);
  await set('polygons-color-show', true);
  await expect(page.locator('.polygon-color-table .legend-swatch').first()).toBeAttached();
  expect(await unnamed()).toEqual([]);
  // A swatch is named for its row's value
  const row = page.locator('#node-color-table tr:has(.legend-swatch)').first();
  const value = (await row.locator('td[data-value]').textContent()).trim();
  await expect(row.locator('.legend-swatch')).toHaveAttribute('aria-label', value + ' color');
  // ...and its popover for the value, with each of its controls named
  await row.locator('.legend-swatch').click();
  const popover = page.locator('.legend-popover');
  await expect(popover).toHaveAccessibleName('Color for ' + value);
  await expect(popover.getByLabel('Custom color')).toBeVisible();
  await expect(popover.getByRole('slider', { name: 'Opacity' })).toBeVisible();
  expect(await unnamed()).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(popover).toBeHidden();
  await expect(row.locator('.legend-swatch')).toBeFocused();
  // ...and follow it when it's renamed
  await row.locator('td[data-value]').dblclick();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Renamed');
  await row.locator('td[data-value]').evaluate(td => td.blur());
  await expect(row.locator('.legend-swatch')).toHaveAttribute('aria-label', 'Renamed color');
  // The checkbox lists are groups named for what they choose, their boxes by their own labels (#563)
  await expect(page.locator('#node-tooltip-variable')).toHaveAttribute('aria-labelledby', 'node-tooltip-variable-label');
  await set('polygons-show', false);
});

test('each dialog is named by its title', async () => {
  await openAllViews();
  // (With the dialogs fetched when they first open, #663)
  await page.evaluate(() => import('/src/dialogs.js').then(m => m.loadAllDialogs()));
  const dialogs = await page.evaluate(() => Array.from(document.querySelectorAll('.modal'), modal => {
    const title = document.getElementById(modal.getAttribute('aria-labelledby'));
    return [modal.id || modal.className, title && modal.contains(title) && title.classList.contains('modal-title') && title.textContent.trim() !== ''];
  }));
  expect(dialogs.length).toBeGreaterThan(20);
  expect(dialogs.filter(([, named]) => !named)).toEqual([]);
});

test('the settings panes’ tabs are wired to their panels', async () => {
  await openAllViews();
  const tabs = await page.evaluate(() => Array.from(document.querySelectorAll('[role="tab"]'), tab => {
    const panel = document.getElementById(tab.getAttribute('aria-controls'));
    return {
      tab: tab.id,
      panel: !!panel && panel.getAttribute('role') === 'tabpanel' && tab.getAttribute('href') === '#' + panel.id && panel.getAttribute('aria-labelledby') === tab.id,
      inList: tab.parentElement.closest('[role="tablist"]') != null && (tab.parentElement.getAttribute('role') === 'presentation' || tab.parentElement.getAttribute('role') === 'tablist'),
      selected: tab.getAttribute('aria-selected') === String(tab.classList.contains('active'))
    };
  }));
  expect(tabs.length).toBeGreaterThan(20);
  expect(tabs.filter(t => !t.panel || !t.inList || !t.selected)).toEqual([]);
  expect(new Set(tabs.map(t => t.tab)).size).toBe(tabs.length);
  // Switching tabs moves the selection
  await opened('phylogenetic_tree');
  const view = page.locator('.lm_content:has(.tree)');
  if (!(await view.locator('.left-pane').isVisible())) await view.locator('.settings-toggle').click();
  await view.locator('#tree-leaf-tab').click();
  await expect(view.locator('#tree-leaf-tab')).toHaveAttribute('aria-selected', 'true');
  await expect(view.locator('#tree-tab')).toHaveAttribute('aria-selected', 'false');
  await expect(view.locator('#tree-leaf-configurations')).toBeVisible();
});

test('draggable rows and tables have only the roles they play', async () => {
  await opened('sankey_diagram');
  const roles = await page.evaluate(() => ({
    options: document.querySelectorAll('[role="option"][draggable], [aria-grabbed]').length,
    groups: document.querySelectorAll('[role="columngroup"], [aria-title]').length,
    // Tables are native tables, with no roles put on their parts
    tables: Array.from(document.querySelectorAll('.mt-table'), el => el.firstElementChild.localName),
    parts: document.querySelectorAll('.mt-table :is(thead, tbody, tr, th, td)[role]').length
  }));
  expect(roles.options).toBe(0);
  expect(roles.groups).toBe(0);
  expect(roles.tables.length).toBeGreaterThan(0);
  expect(roles.tables.every(t => t === 'table')).toBe(true);
  expect(roles.parts).toBe(0);
});

// The scans below run in both themes; the app follows the system's setting
const themes = ['light', 'dark'];
async function theme(page, scheme) {
  await page.emulateMedia({ colorScheme: scheme });
  await expect(page.locator('html')).toHaveAttribute('data-bs-theme', scheme);
  // (Some colors ease in when the theme changes)
  // (Animations include the CSS transitions the colors ease through)
  await page.evaluate(() => Promise.allSettled(document.getAnimations().map(a => a.finished)));
}
// Shows a dialog, scans it, and closes it. (Opened by its ID: the global dialogs only needed
// once open are fetched the first time they open, #663.)
async function scanDialog(page, selector, found, label) {
  await page.evaluate(selector => import('/src/dialogs.js').then(m => m.openDialog(selector.slice(1))), selector);
  await waitForModal(page, selector);
  found.push(...(await axe(page, selector)).map(v => `${label || selector} › ${v}`));
  await page.evaluate(selector => MT.dialog(document.querySelector(selector)).hide(), selector);
  await expect(page.locator(selector)).toBeHidden();
}

for (const scheme of themes) {
  test(`axe finds nothing in each view, with its settings pane open (${scheme})`, async () => {
    await theme(page, scheme);
    const found = [];
    for (const view of ['network', ...views]) {
      await opened(view);
      // The whole page once, then each view on its own
      await page.evaluate(view => {
        document.querySelectorAll('[data-audit]').forEach(el => el.removeAttribute('data-audit'));
        layout.contentItems.find(i => i.componentType === view).element.setAttribute('data-audit', '');
      }, view);
      const root = page.locator('[data-audit]'), toggle = root.locator('.settings-toggle').first();
      const pane = await toggle.count() > 0;
      if (pane && !(await toggle.evaluate(b => b.classList.contains('active')))) await toggle.click();
      if (pane) await root.locator('.left-pane').evaluate(el => Promise.allSettled(el.getAnimations().map(a => a.finished)));
      found.push(...(await axe(page, view === 'network' ? null : '[data-audit]')).map(v => `${view} › ${v}`));
      if (pane) await toggle.click();
    }
    expect(found).toEqual([]);
  });

  test(`axe finds nothing in the main dialogs (${scheme})`, async () => {
    await theme(page, scheme);
    const found = [];
    // With the threshold sweep open and drawn, so its chart and table are checked too (#452)
    await page.evaluate(() => { document.getElementById('threshold-sweep').open = true; });
    await expect(page.locator('#threshold-sweep tbody tr').first()).toBeAttached();
    for (const dialog of ['#global-settings-modal', '#session-save-modal', '#session-stash-modal', '#session-recall-modal',
      '#help-modal', '#about-modal', '#delete-everything-modal', '#license-agreement', '#loading-information-modal',
      '#exit-modal', '#replace-modal', '#recover-modal']) await scanDialog(page, dialog, found);
    // Sequence Settings is part of the Files view
    await launchView(page, 'files');
    await scanDialog(page, '#sequence-controls-modal', found);
    await page.evaluate(() => layout.contentItems.find(i => i.componentType === 'files').remove());
    expect(found).toEqual([]);
  });

  test(`axe finds nothing in each view's export dialog (${scheme})`, async () => {
    await theme(page, scheme);
    const found = [];
    for (const view of ['network', ...views]) {
      await opened(view);
      const root = page.locator('.lm_content:visible', { has: page.locator('button[title^="Export"]') }).first();
      const button = root.locator('button[title^="Export"]').first();
      if (!(await button.count())) continue;
      await button.click();
      await waitForModal(page, '.modal.show');
      const id = await page.locator('.modal.show').first().getAttribute('id');
      found.push(...(await axe(page, '.modal.show')).map(v => `${view} export › ${v}`));
      await page.locator('.modal.show .modal-header .btn-close').first().click();
      await expect(page.locator('#' + id)).toBeHidden();
    }
    expect(found).toEqual([]);
  });

  test(`axe finds nothing in a toast with an action (${scheme})`, async () => {
    await theme(page, scheme);
    await page.evaluate(scheme => MT.toast.warning(`Two things differ (${scheme}).`, 0, () => {}, { action: 'Review' }), scheme);
    const toast = page.locator('.mt-toast-container .toast', { hasText: `Two things differ (${scheme}).` });
    await expect(toast.locator('.toast-action')).toBeVisible();
    expect(await axe(page, '.mt-toast-container')).toEqual([]);
    await toast.locator('.toast-close').click();
    await expect(toast).toBeHidden();
  });

  test(`axe finds nothing in the empty state of a view (${scheme})`, async ({ browser }) => {
    const fresh = await browser.newPage({ colorScheme: scheme });
    await open(fresh);
    await fresh.evaluate(() => MT.launchView('gantt'));
    await expect(fresh.locator('.view-needs')).toBeVisible();
    // (A pane still sliding in would be scanned partway across the window)
    await fresh.evaluate(() => Promise.allSettled(document.getAnimations().map(a => a.finished)));
    expect(await axe(fresh)).toEqual([]);
    await fresh.close();
  });

  test(`axe finds nothing in a narrow window with the menus open (${scheme})`, async () => {
    await theme(page, scheme);
    await page.setViewportSize({ width: 320, height: 800 });
    const toggler = page.locator('.navbar-toggler');
    await toggler.click();
    await expect(page.locator('#navbar-menus')).toBeVisible();
    // (The menus' slide-down transitions have ended)
    await page.evaluate(() => Promise.allSettled(document.getAnimations().map(a => a.finished)));
    const found = (await axe(page)).map(v => `menus › ${v}`);
    await page.locator('#navbar-menus .nav-link.dropdown-toggle', { hasText: 'File' }).click();
    await expect(page.locator('#new-tab')).toBeVisible();
    found.push(...(await axe(page)).map(v => `File menu › ${v}`));
    await page.locator('#navbar-menus .nav-link.dropdown-toggle', { hasText: 'File' }).click();
    await toggler.click();
    await page.setViewportSize({ width: 1280, height: 720 });
    expect(found).toEqual([]);
  });
}

test('the timeline’s Play button can be read', async () => {
  await theme(page, 'light');
  await set('node-timeline-variable', 'date');
  await expect(page.locator('#timeline-play-button')).toBeVisible();
  expect(await axe(page, '#timeline-play-button', ['color-contrast'])).toEqual([]);
  await set('node-timeline-variable', 'None');
  expect(errors).toEqual([]);
});

test('the links in the alignment warning can be read', async ({ browser }) => {
  const fresh = await browser.newPage();
  await open(fresh);
  await fresh.locator('button', { hasText: 'Sequence Settings' }).click();
  await waitForModal(fresh, '#sequence-controls-modal');
  const alert = '#sequence-controls-modal .alert-warning';
  await expect(fresh.locator(alert)).toBeVisible();
  expect(await axe(fresh, alert, ['color-contrast'])).toEqual([]);
  await fresh.close();
});
