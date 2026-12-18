// The global timeline (#551): the network it shows as it moves, its dates in dark mode, its
// playback, the fields it refuses, its look, and its slider from the keyboard and to axe
// (#651). (global.spec.js has its ticks, labels and scrubbing.)
const { test, expect } = require('@playwright/test');
const { watchErrors, loadNetworkFast, frames, loadAxe } = require('./helpers');

let page, errors;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await loadNetworkFast(page);
});
test.afterAll(() => page.close());
test.afterEach(async () => {
  await page.evaluate(() => MT.settings.set('node-timeline-variable', 'None'));
  await expect(page.locator('#global-timeline-wrapper')).toBeHidden();
  expect(errors).toEqual([]);
});

const set = (key, value) => page.evaluate(([key, value]) => MT.settings.set(key, value), [key, value]);
async function startTimeline() {
  await set('node-timeline-variable', 'date');
  await page.waitForFunction(() => MT.scrubTimeline && MT.setTimelinePlaying);
}

// What the network draws against what it should: the links whose nodes are both shown, and
// each node where the timeline's copy of it is (the GPU's places, read back)
const drawn = () => page.evaluate(async () => {
  const net = temp.network;
  const shown = new Set();
  session.data.nodes.forEach(d => { if (d.visible) { shown.add('' + d._id); if (d.id != null) shown.add('' + d.id); } });
  const expected = MT.getVisibleLinks().filter(l => shown.has('' + l.source) && shown.has('' + l.target)).length;
  const p = net.positions();
  const copies = new Map(session.network.timelineNodes.map(d => [d._id, d]));
  let misplaced = 0;
  net.points.forEach((d, i) => {
    const copy = copies.get(d._id);
    if (copy && (Math.abs(copy.x - p[2 * i]) > 1 || Math.abs(copy.y - p[2 * i + 1]) > 1)) misplaced++;
  });
  return { links: net.links.length, expected, points: net.points.length, shown: session.data.nodes.filter(d => d.visible).length, misplaced };
});

test('the links between the nodes shown stay drawn, between those nodes, as the timeline moves on', async () => {
  await startTimeline();
  let before = 0;
  for (const date of ['2020-02-01', '2020-05-01', '2020-08-01', '2020-12-31']) {
    await page.evaluate(date => MT.scrubTimeline(date), date);
    // Each node is drawn where it was pinned, not where the node drawn before it at that index
    // was: those were stacked on each other, with their links drawn between the wrong places
    await expect.poll(drawn).toEqual(expect.objectContaining({ misplaced: 0 }));
    const now = await drawn();
    expect(now.points).toBe(now.shown);
    expect(now.links).toBe(now.expected);
    expect(now.links).toBeGreaterThan(before);
    before = now.links;
  }
});

test('the timeline\'s dates and title follow the dark theme', async () => {
  await startTimeline();
  const colors = () => page.evaluate(() => ({
    tick: getComputedStyle(document.querySelector('#global-timeline .ticks text')).fill,
    label: getComputedStyle(document.querySelector('#global-timeline .label')).fill,
    title: getComputedStyle(document.getElementById('global-timeline-field')).color
  }));
  // The theme's text, light on dark and dark on light (#551)
  const light = await colors();
  await page.emulateMedia({ colorScheme: 'dark' });
  try {
    await expect.poll(colors).not.toEqual(light);
    const dark = await colors();
    const lightness = c => c.match(/\d+/g).slice(0, 3).map(Number).reduce((a, b) => a + b) / 3;
    for (const key of ['tick', 'label', 'title']) {
      expect(lightness(light[key])).toBeLessThan(100);
      expect(lightness(dark[key])).toBeGreaterThan(155);
    }
  } finally {
    await page.emulateMedia({ colorScheme: 'light' });
  }
});

test('playing moves the handle on every frame, and shows the network only when that changes', async () => {
  await startTimeline();
  await page.evaluate(() => {
    self.visibilityCalls = 0;
    const set = self.setNodeVisibility = MT.setNodeVisibility;
    MT.setNodeVisibility = (...args) => { self.visibilityCalls++; return set(...args); };
    // The frames that pass while it plays, counted in the page: the round trips below take longer
    // on a slow runner, and more frames (and dates) pass in them, so a fixed limit fails there (#660)
    self.playFrames = 0;
    const count = () => { self.playFrames++; self.playFrame = requestAnimationFrame(count); };
    self.playFrame = requestAnimationFrame(count);
  });
  const play = page.locator('#timeline-play-button');
  await play.click();
  await expect(play).toHaveText('Pause');
  const cx = () => page.locator('#global-timeline .handle').getAttribute('cx').then(Number);
  // (Played from the end, it starts over from the start on its first frame)
  await frames(page, 2);
  const places = [];
  for (let i = 0; i < 10; i++) {
    places.push(await cx());
    await frames(page, 2);
  }
  // It moves steadily forward from the start
  for (let i = 1; i < places.length; i++) expect(places[i]).toBeGreaterThan(places[i - 1]);
  await play.click();
  await expect(play).toHaveText('Play');
  const stopped = await cx();
  await frames(page, 5);
  expect(await cx()).toBe(stopped);
  // Fewer network updates than frames: those that pass no node's date show nothing new
  const { calls, played } = await page.evaluate(() => {
    MT.setNodeVisibility = self.setNodeVisibility;
    cancelAnimationFrame(self.playFrame);
    return { calls: self.visibilityCalls, played: self.playFrames };
  });
  expect(calls).toBeGreaterThan(0);
  expect(calls).toBeLessThan(played / 2);
});

test('a field of numbers that are not dates is refused for the timeline, not read as 1970', async () => {
  await set('node-timeline-variable', 'lat');
  await expect(page.locator('.toast', { hasText: 'The timeline runs along dates' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => session.style.widgets['node-timeline-variable'])).toBe('None');
  await expect(page.locator('#global-timeline-wrapper')).toBeHidden();
  expect(await page.evaluate(() => session.data.nodes.filter(d => d.visible).length)).toBe(310);
  // A field of dates still makes a timeline
  await startTimeline();
  await expect(page.locator('#global-timeline-wrapper')).toBeVisible();
});

const handle = () => page.locator('#global-timeline .handle');
const visible = () => page.evaluate(() => session.data.nodes.filter(d => d.visible).length);
const aria = () => handle().evaluate(el => ({
  now: Number(el.getAttribute('aria-valuenow')),
  min: Number(el.getAttribute('aria-valuemin')),
  max: Number(el.getAttribute('aria-valuemax')),
  text: el.getAttribute('aria-valuetext')
}));

test('the timeline\'s handle is a slider that the keyboard moves through the dates (#651)', async () => {
  await startTimeline();
  const slider = page.getByRole('slider', { name: 'Timeline date' });
  await expect(slider).toHaveCount(1);
  // It starts at the end, with every node shown, and says its date in full
  let now = await aria();
  expect(now.now).toBe(now.max);
  expect(now.min).toBeLessThan(now.max);
  expect(now.text).toBe('December 30, 2020');
  expect(await visible()).toBe(310);
  // Tab reaches it from the Play button
  await page.locator('#timeline-play-button').focus();
  await page.keyboard.press('Tab');
  if (!(await slider.evaluate(el => el === document.activeElement))) {
    // (The title, editable, comes between them)
    await page.keyboard.press('Tab');
  }
  await expect(slider).toBeFocused();
  // Home: the start of the track, before every date, showing only the undated nodes
  await page.keyboard.press('Home');
  now = await aria();
  expect(now.now).toBe(now.min);
  await expect(page.locator('#global-timeline .label')).toHaveText('Jan 1');
  const undated = await visible();
  expect(undated).toBeLessThan(310);
  // Each arrow step reaches the next date a node has, and shows more nodes
  let before = undated;
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('ArrowRight');
    await expect.poll(visible).toBeGreaterThan(before);
    before = await visible();
  }
  const third = await aria();
  await page.keyboard.press('ArrowLeft');
  expect((await aria()).now).toBeLessThan(third.now);
  expect(await visible()).toBeLessThan(before);
  // Page Up moves on by a tenth of the span, and the label and the text follow
  const was = await aria();
  await page.keyboard.press('PageUp');
  now = await aria();
  expect(now.now - was.now).toBeCloseTo((now.max - now.min) / 10, -3);
  expect(now.text).toMatch(/^[A-Z][a-z]+ \d{1,2}, 2020$/);
  expect(now.text.startsWith(await page.locator('#global-timeline .label').textContent().then(t => t.split(' ')[0]))).toBe(true);
  await page.keyboard.press('PageDown');
  expect((await aria()).now).toBeCloseTo(was.now, -3);
  // End: the whole network again
  await page.keyboard.press('End');
  now = await aria();
  expect(now.now).toBe(now.max);
  await expect.poll(visible).toBe(310);
  // The handle is drawn where its value says, with the track filled up to it
  const [cx, fill, x2] = await page.evaluate(() => [
    document.querySelector('#global-timeline .handle').getAttribute('cx'),
    document.querySelector('#global-timeline .track-fill').getAttribute('x2'),
    document.querySelector('#global-timeline .track').getAttribute('x2')
  ].map(Number));
  expect(cx).toBeCloseTo(x2);
  expect(fill).toBeCloseTo(cx);
});

test('a key on the slider stops playing, and pressing the track focuses the handle (#651)', async () => {
  await startTimeline();
  const play = page.locator('#timeline-play-button');
  await play.click();
  await expect(play).toHaveText('Pause');
  await handle().focus();
  await page.keyboard.press('Home');
  await expect(play).toHaveText('Play');
  const now = await aria();
  expect(now.now).toBe(now.min);
  await page.locator('#timeline-play-button').focus();
  const track = await page.locator('#global-timeline .track-overlay').boundingBox();
  await page.mouse.click(track.x + track.width / 2, track.y + track.height / 2);
  await expect(handle()).toBeFocused();
  // (Focused by the pointer, it shows no focus ring)
  expect(await handle().evaluate(el => el.matches(':focus-visible'))).toBe(false);
});

test('the timeline looks like the app\'s range inputs, and axe finds nothing in it, light or dark (#551, #651)', async () => {
  await startTimeline();
  await loadAxe(page);
  const run = () => page.evaluate(async () => {
    const { violations } = await window.axe.run('#global-timeline-wrapper', {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] },
      resultTypes: ['violations']
    });
    return violations.flatMap(v => v.nodes.map(n => `${v.id}: ${n.target.join(' ')}`));
  });
  // The handle and the filled track take the theme's primary color, as a range input's thumb
  const colors = () => page.evaluate(() => {
    const primary = document.createElement('span');
    primary.style.color = 'var(--bs-primary)';
    document.body.append(primary);
    const want = getComputedStyle(primary).color;
    primary.remove();
    return {
      want,
      handle: getComputedStyle(document.querySelector('#global-timeline .handle')).fill,
      fill: getComputedStyle(document.querySelector('#global-timeline .track-fill')).stroke
    };
  });
  const light = await colors();
  expect(light.handle).toBe(light.want);
  expect(light.fill).toBe(light.want);
  expect(await run()).toEqual([]);
  await page.emulateMedia({ colorScheme: 'dark' });
  try {
    await expect.poll(() => colors().then(c => c.handle === c.want)).toBe(true);
    expect(await run()).toEqual([]);
  } finally {
    await page.emulateMedia({ colorScheme: 'light' });
  }
});
