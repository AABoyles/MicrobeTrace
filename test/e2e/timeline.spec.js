// The global timeline (#551): the network it shows as it moves, its dates in dark mode, its
// playback, and the fields it refuses. (global.spec.js has its ticks, labels and scrubbing.)
const { test, expect } = require('@playwright/test');
const { watchErrors, loadNetworkFast, frames } = require('./helpers');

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
  const calls = await page.evaluate(() => { MT.setNodeVisibility = self.setNodeVisibility; return self.visibilityCalls; });
  expect(calls).toBeGreaterThan(0);
  expect(calls).toBeLessThan(20);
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
