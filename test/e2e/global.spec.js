// The page around the views: filtering, the color tables and colors, the
// network statistics, search, the global timeline, saving and reopening
// sessions, stashes, shortcuts and New Session.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { watchErrors, loadNetworkFast, waitForModal, launchView, closeView, showSearch } = require('./helpers');

let page, errors;
// Where the saved session is kept, between the tests that save and open it
const saved = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mt-global-')), 'global-test.microbetrace');
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await loadNetworkFast(page);
});
test.afterAll(() => page.close());

const dialog = () => page.locator('#global-settings-modal');
const stat = id => page.locator('#' + id).textContent().then(t => parseInt(t.replace(/,/g, '')));
const get = key => page.evaluate(key => session.style.widgets[key], key);
const set = (key, value) => page.evaluate(([key, value]) => MT.settings.set(key, value), [key, value]);
const visible = () => page.evaluate(() => session.data.nodes.filter(d => d.visible).length);

async function openSettings(tab) {
  if (!await dialog().isVisible()) {
    await page.click('#settings-tab');
    await waitForModal(page, '#global-settings-modal');
  }
  await dialog().locator('.nav-link', { hasText: tab }).click();
}
async function closeSettings() {
  await dialog().locator('.modal-header .btn-close').click();
  await expect(dialog()).toBeHidden();
}
// Tests that need the node color table color by group and start with the dialog closed, with
// the table's defaults, so each can run alone
async function colorByGroup() {
  if (await dialog().isVisible()) await closeSettings();
  await set('node-color-variable', 'group');
  await set('node-color-table-show', true);
  await set('node-color-table-counts', true);
  await expect(page.locator('#node-color-table-wrapper')).toBeVisible();
}

test('links start colored by origin only when they come from several files (#545)', async () => {
  // The fixture's links come from two files, so they are colored by origin when the network opens
  expect(await page.evaluate(() => MT.countLinkOrigins(session.data.graph))).toBe(2);
  // The network sets it when it opens, which can follow the load a moment later
  await expect.poll(() => get('link-color-variable')).toBe('origin');
});

test('a link color of None stays None when the network is reopened (#545)', async () => {
  // The links come from two files, so a fresh load colors them by origin; the user then chooses None
  await set('link-color-variable', 'None');
  await closeView(page, 'network');
  await launchView(page, 'network');
  // Opening the view is no longer a decision about the links' colors, so the choice holds
  await expect.poll(() => page.evaluate(() => layout.contentItems.some(i => i.componentType === 'network'))).toBe(true);
  expect(await get('link-color-variable')).toBe('None');
  // The network is a single view, so opening it again shows the same one, which keeps the choice too
  await page.evaluate(() => MT.launchView('network'));
  expect(await get('link-color-variable')).toBe('None');
});

test('a saved session opens with the link color it was saved with (#545)', async () => {
  await set('link-color-variable', 'None');
  const saved = JSON.parse(await page.evaluate(() => MT.sessionJSON()));
  await page.evaluate(s => MT.applySession(s), saved);
  await page.waitForFunction(() => layout.contentItems.some(i => i.componentType === 'network') && session.data.clusters.length > 0);
  expect(await get('link-color-variable')).toBe('None');
});

test('the link threshold filters the links', async () => {
  await openSettings('Link Filtering');
  const threshold = dialog().locator('input[data-setting="link-threshold"]');
  await expect(threshold).toHaveValue('0.015');
  await threshold.fill('0.005');
  await threshold.press('Enter');
  await expect.poll(() => stat('number-of-visible-links')).toBeLessThan(299);
  expect(await get('link-threshold')).toBe(0.005);
  // A click on the histogram sets it too. A tenth of the way along (about 0.024,
  // some 500 links), not at the far end: that is the largest distance, which makes
  // all 44,849 pairs links, and drawing those in software WebGL on a busy CI runner
  // kept the page from taking the next key press for over 20 s (#177)
  const sparkline = dialog().locator('#link-threshold-sparkline');
  const box = await sparkline.boundingBox();
  await page.mouse.click(box.x + box.width * 0.1, box.y + box.height / 2);
  await expect.poll(() => get('link-threshold')).toBeGreaterThan(0.005);
  await threshold.fill('0.015');
  await threshold.press('Enter');
  await expect.poll(() => stat('number-of-visible-links')).toBe(299);
});

test('the minimum cluster size, under Node Filtering, hides small clusters', async () => {
  await openSettings('Node Filtering');
  const size = dialog().locator('input[data-setting="cluster-minimum-size"]');
  await size.fill('5');
  await size.press('Enter');
  await expect.poll(visible).toBeLessThan(310);
  // Link Filtering's threshold stays, whatever the minimum cluster size
  await openSettings('Link Filtering');
  await expect(page.locator('#link-threshold')).toBeVisible();
  await openSettings('Node Filtering');
  await size.fill('1');
  await size.press('Enter');
  await expect.poll(visible).toBe(310);
});

test('nearest neighbor and minimum spanning tree pruning each keep fewer links', async () => {
  await openSettings('Link Filtering');
  const prune = value => dialog().locator('label', { has: page.locator(`input[data-setting="link-prune"][value="${value}"]`) }).click();
  const clusters = () => page.evaluate(() => session.data.clusters.filter(c => c.visible !== false).length);
  const unpruned = await clusters();
  // The links each method keeps, computed directly (the flags are left as they would be)
  const expected = value => page.evaluate(async value => {
    await (value === 'nn' ? MT.computeNN() : MT.computeMST());
    const g = session.data.graph;
    return g.computeVisible(MT.settings.get('link-sort-variable'), parseFloat(MT.settings.get('link-threshold')), true, () => true).length;
  }, value);
  for (const value of ['nn', 'mst']) {
    await prune(value);
    await expect(dialog().locator('.filtering-epsilon-row')).toBeVisible();
    const want = await expected(value);
    expect(want).toBeLessThan(299);
    await expect.poll(() => stat('number-of-visible-links'), { timeout: 30000 }).toBe(want);
    // The minimum spanning tree keeps every cluster connected
    if (value === 'mst') expect(await clusters()).toBe(unpruned);
  }
  await prune('none');
  await expect(dialog().locator('.filtering-epsilon-row')).toBeHidden();
  await expect.poll(() => stat('number-of-visible-links')).toBe(299);
});

test('a session saved with the old Nearest Neighbor switch prunes by minimum spanning tree', async () => {
  const prune = await page.evaluate(() => {
    const style = JSON.parse(JSON.stringify(session.style));
    delete style.widgets['link-prune'];
    style.widgets['link-show-nn'] = true;
    MT.applyStyle(style);
    return [session.style.widgets['link-prune'], 'link-show-nn' in session.style.widgets];
  });
  expect(prune).toEqual(['mst', false]);
  await page.evaluate(() => MT.settings.set('link-prune', 'none'));
  await expect.poll(() => stat('number-of-visible-links'), { timeout: 30000 }).toBe(299);
});

// Node borders were settings until #544 removed them; a session that still has them opens as before
test('a session saved with the removed node border settings still opens and draws', async () => {
  const before = await page.evaluate(() => session.data.nodes.length);
  await page.evaluate(() => {
    const style = JSON.parse(JSON.stringify(session.style));
    style.widgets['node-color-border'] = '#ff0000';
    style.widgets['node-border-width'] = 5;
    MT.applyStyle(style);
  });
  expect(await page.evaluate(() => session.data.nodes.length)).toBe(before);
  await expect.poll(() => stat('number-of-visible-links')).toBe(299);
});

test('coloring nodes by a variable lists its values in the node color table', async () => {
  await openSettings('Styling');
  await dialog().locator('select[data-setting="node-color-variable"]').selectOption('group');
  const table = page.locator('#node-color-table');
  const groups = await page.evaluate(() => new Set(session.data.nodes.filter(d => d.visible).map(d => d.group)).size);
  await expect(table.locator('.legend-swatch')).toHaveCount(groups);
  await expect(page.locator('#node-color-table-wrapper')).toBeVisible();
  await expect(dialog().locator('.node-color-value-row')).toBeHidden();
  // Changing a value's color, in its swatch's popover, changes the map and the swatch
  const first = await table.locator('td[data-value]').first().getAttribute('data-value');
  await table.locator('.legend-swatch').first().click();
  const popover = page.locator('.legend-popover');
  await expect(popover).toBeVisible();
  await popover.getByLabel('Custom color').evaluate(el => { el.value = '#123456'; el.dispatchEvent(new Event('change')); });
  expect(await page.evaluate(v => temp.style.nodeColorMap(v), first)).toBe('#123456');
  expect(await table.locator('.legend-swatch').first().evaluate(el => getComputedStyle(el).backgroundColor)).toBe('rgb(18, 52, 86)');
  // ...or one of the palette's
  await popover.getByRole('button', { name: '#e69f00' }).click();
  expect(await page.evaluate(v => temp.style.nodeColorMap(v), first)).toBe('#e69f00');
  await expect(popover.getByRole('button', { name: '#e69f00' })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(popover).toBeHidden();
});

test("the node color table's menu toggles counts and hides it", async () => {
  await colorByGroup();
  const wrapper = page.locator('#node-color-table-wrapper');
  await expect(wrapper.locator('th', { hasText: 'Count' })).toHaveCount(1);
  await wrapper.dispatchEvent('contextmenu');
  await page.locator('#node-color-table-context button', { hasText: 'Show Counts' }).click();
  await expect(wrapper.locator('th', { hasText: 'Count' })).toHaveCount(0);
  await wrapper.dispatchEvent('contextmenu');
  await page.locator('#node-color-table-context button', { hasText: 'Hide' }).click();
  await expect(wrapper).toBeHidden();
  expect(await get('node-color-table-show')).toBe(false);
  await set('node-color-table-show', true);
  await expect(wrapper).toBeVisible();
  await set('node-color-table-counts', true);
});

// The color table's sorting, frequencies, transparency and title, pinned down
// before the function that draws it was split into helpers (#434)
test('the node color table sorts, shows frequencies, sets transparency and keeps its title', async () => {
  await colorByGroup();
  const table = page.locator('#node-color-table');
  const values = () => table.locator('td[data-value]').evaluateAll(tds => tds.map(td => td.dataset.value));
  const counts = () => table.locator('tbody tr').evaluateAll(trs => trs.map(tr => +tr.cells[2].textContent));
  const sortBy = name => table.getByRole('button', { name }).click();
  // Sorted by count, a click on Value sorts the names A to Z, and the next Z to A
  await set('node-color-table-name-sort', 'ASC');
  await set('node-color-table-counts-sort', 'DESC');
  await page.evaluate(() => MT.showColorTable('node'));
  await sortBy('Value');
  expect([await get('node-color-table-name-sort'), await get('node-color-table-counts-sort')]).toEqual(['ASC', '']);
  const ascending = await values();
  expect(ascending).toEqual([...ascending].sort());
  await sortBy('Value');
  expect(await get('node-color-table-name-sort')).toBe('DESC');
  expect(await values()).toEqual([...ascending].reverse());
  await sortBy('Count');
  expect([await get('node-color-table-name-sort'), await get('node-color-table-counts-sort')]).toEqual(['', 'ASC']);
  const up = await counts();
  expect(up).toEqual([...up].sort((a, b) => a - b));
  await sortBy('Count');
  const down = await counts();
  expect(down).toEqual([...down].sort((a, b) => b - a));

  const toggleFrequencies = async () => {
    await page.locator('#node-color-table-wrapper').dispatchEvent('contextmenu');
    await page.locator('#node-color-table-context button', { hasText: 'Show Frequencies' }).click();
  };
  await toggleFrequencies();
  await expect(table.locator('th')).toHaveText(['Color', /Value/, /Count/, 'Frequency']);
  const frequency = await table.locator('tbody tr').first().locator('td').nth(3).textContent();
  expect(frequency).toBe((down[0] / await visible()).toLocaleString());
  await toggleFrequencies();
  await expect(table.locator('th')).toHaveCount(3);

  // The first row's transparency, in its swatch's popover
  const first = (await values())[0];
  await table.locator('.legend-swatch').first().click();
  const popover = page.locator('.legend-popover');
  await expect(popover).toBeVisible();
  await popover.getByRole('slider', { name: 'Opacity' }).evaluate(el => { el.value = '0.5'; el.dispatchEvent(new Event('input')); el.dispatchEvent(new Event('change')); });
  await expect(popover.locator('output')).toHaveText('50%');
  expect(await page.evaluate(v => [session.style.nodeAlphas[0], temp.style.nodeAlphaMap(v)], first)).toEqual([0.5, 0.5]);
  expect(await table.locator('.legend-swatch').first().evaluate(el => getComputedStyle(el).opacity)).toBe('0.5');
  await page.keyboard.press('Escape');
  await expect(popover).toBeHidden();

  // A new title is kept for the variable
  const title = page.locator('#node-color-table-wrapper .legend-title');
  await expect(title).toHaveText('Node Group');
  await title.evaluate(el => { el.textContent = 'Groups'; el.dispatchEvent(new FocusEvent('focusout')); });
  expect(await page.evaluate(() => [session.style.overwrite.nodeColorHeaderVariable, session.style.overwrite.nodeColorHeaderTitle])).toEqual(['group', 'Groups']);
  await page.evaluate(() => MT.showColorTable('node'));
  await expect(title).toHaveText('Groups');
  await set('node-color-table-counts-sort', '');
});

test('coloring links by origin lists the files', async () => {
  await set('link-color-variable', 'origin');
  await expect(page.locator('#link-color-table .legend-swatch')).toHaveCount(2);
  await set('link-color-variable', 'None');
  await expect(page.locator('#link-color-table-wrapper')).toBeHidden();
});

test('the link transparency is set in Styling while the links are one color (#546)', async () => {
  await openSettings('Styling');
  await set('link-color-variable', 'None');
  const row = dialog().locator('.link-opacity-value-row');
  await expect(row).toBeVisible();
  await row.locator('input[type=range]').evaluate(el => { el.value = '0.25'; el.dispatchEvent(new Event('input')); el.dispatchEvent(new Event('change')); });
  expect(await get('link-opacity')).toBe(0.25);
  await expect.poll(() => page.evaluate(() => temp.network.graph.config.linkOpacity)).toBe(0.75);
  // Colored by a field, the row is hidden, as the single color picker is
  await set('link-color-variable', 'origin');
  await expect(row).toBeHidden();
  await set('link-color-variable', 'None');
  await expect(row).toBeVisible();
  await set('link-opacity', 0);
  await closeSettings();
});

test('the background color sets its contrasting color', async () => {
  await openSettings('Styling');
  await dialog().locator('input[data-setting="background-color"]').evaluate(el => { el.value = '#000000'; el.dispatchEvent(new Event('change')); });
  expect(await get('background-color-contrast')).toBe('#ffffff');
  await set('background-color', '#ffffff');
  expect(await get('background-color-contrast')).toBe('#000000');
  await closeSettings();
});

// The network summary is one line along the bottom of the page, under every view, and the View
// menu turns it on and off (#529)
test('the network summary is a line under the views that the View menu turns off', async () => {
  const summary = page.locator('#network-statistics');
  const toggle = page.locator('#network-summary-toggle');
  const viewsBottom = () => page.evaluate(() => document.querySelector('.lm_goldenlayout').getBoundingClientRect().bottom);
  await expect(summary).toBeVisible();
  await expect(summary).toHaveText(/^\s*310 total nodes, 310 visible nodes, \d+ singletons, \d+ selected\s*\u00b7\s*\d[\d,]* total links, 299 visible links\s*\u00b7\s*\d+ clusters\s*$/, { useInnerText: true });
  // One line, along the bottom of the page, with the views above it
  const box = await summary.boundingBox();
  const lineHeight = await summary.evaluate(el => parseFloat(getComputedStyle(el).lineHeight));
  expect(box.height).toBeLessThan(lineHeight * 1.5 + 8);
  expect(Math.round(box.y + box.height)).toBe(page.viewportSize().height);
  await expect.poll(viewsBottom).toBeLessThanOrEqual(box.y + 1);
  // It stays with another view in front
  await launchView(page, 'table');
  await expect(summary).toBeVisible();
  // The View menu turns it off, and the views take its room
  await page.locator('nav .dropdown-toggle', { hasText: 'View' }).click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await toggle.click();
  await expect(summary).toBeHidden();
  expect(await get('network-statistics-show')).toBe(false);
  await expect.poll(viewsBottom).toBeGreaterThan(box.y + box.height - 1);
  await page.locator('nav .dropdown-toggle', { hasText: 'View' }).click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await toggle.click();
  await expect(summary).toBeVisible();
  expect(await get('network-statistics-show')).toBe(true);
  await closeView(page, 'table');
});

// Its menu hides it, and turns each figure on and off (#529)
test('the network summary\'s menu hides it and chooses its figures', async () => {
  const summary = page.locator('#network-statistics');
  const menu = page.locator('#network-statistics-context');
  const item = name => menu.getByRole('menuitemcheckbox', { name, exact: true });
  const hide = menu.getByRole('menuitem', { name: 'Hide the Summary' });
  await expect(summary).toBeVisible();
  await summary.click({ button: 'right' });
  await expect(menu).toBeVisible();
  // Inside the window, though the summary is at its bottom
  const box = await menu.boundingBox();
  expect(box.y + box.height).toBeLessThanOrEqual(page.viewportSize().height);
  // Turning figures off leaves the menu open, and the commas and dots follow
  await item('Total Nodes').click();
  await item('Singletons').click();
  await expect(item('Total Nodes')).toHaveAttribute('aria-checked', 'false');
  await expect(menu).toBeVisible();
  await expect(summary).toHaveText(/^\s*310 visible nodes, \d+ selected\s*\u00b7\s*\d[\d,]* total links, 299 visible links\s*\u00b7\s*\d+ clusters\s*$/, { useInnerText: true });
  expect(await page.evaluate(() => MT.networkSummaryText())).toMatch(/^310 visible nodes, \d+ selected · \d[\d,]* total links, 299 visible links · \d+ clusters$/);
  // A group with nothing in it goes, with its dot
  await item('Clusters').click();
  await expect(summary).not.toContainText('clusters', { useInnerText: true });
  expect(await page.evaluate(() => MT.networkSummaryText())).not.toMatch(/·\s*$/);
  // The last figure shown can't be turned off
  for (const name of ['Visible Nodes', 'Selected', 'Total Links']) await item(name).click();
  await expect(item('Visible Links')).toBeDisabled();
  await expect(summary).toHaveText(/^\s*299 visible links\s*$/, { useInnerText: true });
  await page.keyboard.press('Escape');
  await page.mouse.click(5, 300);
  await expect(menu).toBeHidden();
  await set('network-statistics-items', await page.evaluate(() => MT.defaultWidgets['network-statistics-items']));
  // By keyboard: Shift+F10 opens it on its first item, and Escape gives the focus back
  await summary.focus();
  await page.keyboard.press('Shift+F10');
  await expect(menu).toBeVisible();
  await expect(hide).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(item('Total Nodes')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(summary).toBeFocused();
  // Hide the Summary hides it, as the View menu does
  await summary.click({ button: 'right' });
  await hide.click();
  await expect(summary).toBeHidden();
  await expect(menu).toBeHidden();
  expect(await get('network-statistics-show')).toBe(false);
  await set('network-statistics-show', true);
  await expect(summary).toBeVisible();
});

test('searching selects the matching nodes', async () => {
  await showSearch(page);
  const selected = () => page.evaluate(() => session.data.nodes.filter(d => d.selected).length);
  await page.fill('#search', 'S10');
  await expect.poll(selected).toBeGreaterThan(1);
  await expect.poll(() => stat('number-of-selected-nodes')).toBe(await selected());
  await expect(page.locator('#search-results li').first()).toBeVisible();
  // Whole words only: just S10 itself
  await page.click('#wholewordbutton');
  await expect.poll(selected).toBe(1);
  await page.click('#wholewordbutton');
  await page.fill('#search', '');
  await expect.poll(selected).toBe(0);
});

test('dates are read as local days, times and spreadsheet values', async () => {
  const read = values => page.evaluate(values => values.map(v => {
    const time = MT.parseDate(v);
    return time && [time.getFullYear(), time.getMonth() + 1, time.getDate(), time.getHours(), time.getMinutes()];
  }), values);
  expect(await read(['2020-03-14', '20200314', '2020-03', '2020', ' 2020-03-14 ', '2020-03-14T10:30', '3/14/2020', 'March 14, 2020']))
    .toEqual([[2020, 3, 14, 0, 0], [2020, 3, 14, 0, 0], [2020, 3, 1, 0, 0], [2020, 1, 1, 0, 0], [2020, 3, 14, 0, 0], [2020, 3, 14, 10, 30], [2020, 3, 14, 0, 0], [2020, 3, 14, 0, 0]]);
  expect(await read(['', null, undefined, 'not a date', '2020-02-30', '2020-13-01'])).toEqual([null, null, null, null, null, null]);
  expect(await page.evaluate(() => [MT.parseDate(0).getTime(), MT.parseDate(new Date(5)).getTime()])).toEqual([0, 5]);
});

test('the global timeline shows the network up to its date', async () => {
  await openSettings('Node Filtering');
  await dialog().locator('select[data-setting="node-timeline-variable"]').selectOption('date');
  await closeSettings();
  const timeline = page.locator('#global-timeline-wrapper');
  await expect(timeline).toBeVisible();
  await expect(page.locator('#global-timeline-field')).toHaveText('Date');
  const track = page.locator('#global-timeline .track-overlay');
  const box = await track.boundingBox();
  await page.mouse.click(box.x + box.width / 3, box.y + box.height / 2);
  await expect.poll(visible).toBeLessThan(310);
  await set('node-timeline-variable', 'None');
  await expect(timeline).toBeHidden();
  await expect.poll(visible).toBe(310);
});

// What the timeline draws and how its Play button and handle behave, pinned
// down before the function that draws it was split into helpers (#434)
test('the global timeline labels its ticks and handle, plays, pauses and scrubs', async () => {
  await set('node-timeline-variable', 'date');
  await page.waitForFunction(() => MT.setTimelinePlaying && MT.scrubTimeline);
  const ticks = () => page.locator('#global-timeline .ticks text').allTextContents();
  const label = page.locator('#global-timeline .label');
  const play = page.locator('#timeline-play-button');
  const handleX = () => page.locator('#global-timeline .handle').getAttribute('cx').then(Number);
  expect(await ticks()).toEqual(['Jan 2020', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec', 'Jan 2021']);
  // The handle starts at the end of the track, on the last date
  await expect(label).toHaveText('Dec 30');
  const end = Number(await page.locator('#global-timeline .track').getAttribute('x2'));
  expect(await handleX()).toBeCloseTo(end);
  await expect(play).toHaveText('Play');
  await play.click();
  await expect(play).toHaveText('Pause');
  // Played from the end, it starts over from the beginning
  await expect.poll(handleX).toBeLessThan(end / 2);
  await play.click();
  await expect(play).toHaveText('Play');
  await page.evaluate(() => MT.setTimelinePlaying(1));
  await expect(play).toHaveText('Pause');
  await page.evaluate(() => MT.setTimelinePlaying(0));
  await expect(play).toHaveText('Play');
  await page.evaluate(() => MT.scrubTimeline('2020-03-14'));
  await expect(label).toHaveText('Mar 14');
  expect(await handleX()).toBeLessThan(end / 4);
  await expect.poll(visible).toBe(84);
  await set('node-timeline-variable', 'None');
  await expect(page.locator('#global-timeline-wrapper')).toBeHidden();
  await expect(page.locator('#global-timeline-field')).toHaveText('');
  await expect.poll(visible).toBe(310);
});

// Saving, starting over and opening the file again are one scenario: the file is what the
// first step writes and the last reads
test('Ctrl+S opens the save dialog, which saves the session, New Session starts over, and a saved session opens', async () => {
  await colorByGroup();
  await test.step('Ctrl+S opens the save dialog, which saves the session', async () => {
    await page.keyboard.press('Control+s');
    await waitForModal(page, '#session-save-modal');
    const modal = page.locator('#session-save-modal');
    await modal.locator('#save-file-name').fill('global-test');
    await modal.locator('#save-file-compress').uncheck();
    const [download] = await Promise.all([page.waitForEvent('download'), modal.locator('#save-data').click()]);
    expect(download.suggestedFilename()).toBe('global-test.microbetrace');
    fs.copyFileSync(await download.path(), saved);
    // Saving closes the dialog
    await expect(modal).toBeHidden();
  });
  await test.step('New Session starts over with the default settings', async () => {
    expect(await get('node-color-variable')).toBe('group');
    await page.locator('nav .dropdown-toggle', { hasText: 'File' }).click();
    await page.click('#new-tab');
    await waitForModal(page, '#exit-modal');
    await page.click('#exit-button');
    await page.waitForFunction(() => layout.contentItems.some(i => i.componentType === 'files'));
    expect(await get('node-color-variable')).toBe('None');
    expect(await page.evaluate(() => MT.defaultWidgets['node-color-variable'])).toBe('None');
    await expect(page.locator('#node-color-table-wrapper')).toBeHidden();
  });
  await test.step('a saved session opens as it was saved', async () => {
    await page.setInputFiles('#open-tab', saved);
    await page.waitForFunction(() => session.data.nodes.length === 310 && document.getElementById('number-of-nodes').textContent === '310', null, { timeout: 60000 });
    expect(await get('node-color-variable')).toBe('group');
    await expect(page.locator('#node-color-table-wrapper')).toBeVisible();
    await openSettings('Styling');
    await expect(dialog().locator('select[data-setting="node-color-variable"]')).toHaveValue('group');
    await closeSettings();
  });
});

test('a stashed session can be recalled', async () => {
  await colorByGroup();
  await page.locator('nav .dropdown-toggle', { hasText: 'File' }).click();
  await page.click('#stash-data-tab');
  await waitForModal(page, '#session-stash-modal');
  await page.fill('#stash-name', 'global-stash');
  await page.click('#stash-data');
  await expect(page.locator('.mt-toast-container .toast', { hasText: 'Stashed' })).toBeVisible();
  // Stashing closes the dialog
  await expect(page.locator('#session-stash-modal')).toBeHidden();
  // Recalled into a new session
  await page.locator('nav .dropdown-toggle', { hasText: 'File' }).click();
  await page.click('#new-tab');
  await waitForModal(page, '#exit-modal');
  await page.click('#exit-button');
  await page.waitForFunction(() => session.data.nodes.length === 0);
  await page.locator('nav .dropdown-toggle', { hasText: 'File' }).click();
  await page.click('#recall-data-tab');
  await waitForModal(page, '#session-recall-modal');
  const row = page.locator('#recall-stashes-available tbody tr', { hasText: 'global-stash' });
  await expect(row).toHaveCount(1);
  await row.click();
  await expect(row).toHaveAttribute('aria-selected', 'true');
  await page.click('#recall-load-stash');
  await page.waitForFunction(() => session.data.nodes.length === 310 && document.getElementById('number-of-nodes').textContent === '310', null, { timeout: 60000 });
  expect(await get('node-color-variable')).toBe('group');
  expect(errors).toEqual([]);
});
