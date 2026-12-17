// A network left alone does no work: its layout stops once it has settled, and
// nothing reads the positions back from the GPU until they change (#415). A run
// of threshold changes, as the arrow keys make, redraws the network at its
// first change and its last rather than at every step (#416).
const { test, expect } = require('@playwright/test');
const { watchErrors, loadNetwork, frames } = require('./helpers');

let page, errors;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  // Counts every synchronous read from a WebGL canvas (one into a pixel-pack
  // buffer, which doesn't wait, passes an offset instead of an array)
  await page.addInitScript(() => {
    window.readbacks = 0;
    [self.WebGLRenderingContext, self.WebGL2RenderingContext].forEach(type => {
      if (!type) return;
      const readPixels = type.prototype.readPixels;
      type.prototype.readPixels = function(...args) {
        if (typeof args[args.length - 1] !== 'number') window.readbacks++;
        return readPixels.apply(this, args);
      };
    });
  });
  errors = watchErrors(page);
  await loadNetwork(page);
  await page.waitForFunction(() => temp.network && temp.network.graph && temp.network.points.length > 0);
});
test.afterAll(() => page.close());

test('the layout stops once it has settled', async () => {
  // (It stops by 30 seconds whatever the GPU's speed, src/positions.js)
  await page.waitForFunction(() => !temp.network.graph.isSimulationRunning, null, { timeout: 45000 });
  // ...and its places are there for saving and the other views when they ask
  expect(await page.evaluate(() => {
    MT.syncLayout();
    return session.network.nodes.every(d => Number.isFinite(d.x) && Number.isFinite(d.y));
  })).toBe(true);
  expect(errors).toEqual([]);
});

test('a settled network reads nothing back from the GPU, however often it is asked', async () => {
  // Settled first, as the test before this one waits for, so this passes alone (#177)
  await page.waitForFunction(() => !temp.network.graph.isSimulationRunning, null, { timeout: 45000 });
  const before = await page.evaluate(() => [window.readbacks, temp.network.readbacks]);
  // Idle frames
  await frames(page, 30);
  expect(await page.evaluate(() => window.readbacks)).toBe(before[0]);
  // What saves, stashes and the WebMCP tools ask for: one read at most, as
  // nothing moved since the layout settled
  await page.evaluate(() => {
    for (let i = 0; i < 5; i++) MT.syncLayout();
    MT.getNetworkNodes();
    temp.network.positions();
  });
  expect(await page.evaluate(() => temp.network.readbacks)).toBeLessThanOrEqual(before[1] + 1);
  const after = await page.evaluate(() => temp.network.readbacks);
  await page.evaluate(() => MT.syncLayout());
  expect(await page.evaluate(() => temp.network.readbacks)).toBe(after);
});

test('moving the layout means the next ask reads it again', async () => {
  const before = await page.evaluate(() => temp.network.readbacks);
  await page.evaluate(() => {
    temp.network.graph.step();
    MT.syncLayout();
  });
  expect(await page.evaluate(() => temp.network.readbacks)).toBe(before + 1);
});

test('a run of threshold changes, as the arrow keys make, redraws the network at its first and last', async () => {
  // Counts the passes that work out which links are visible
  await page.evaluate(() => {
    window.linkPasses = 0;
    const setLinkVisibility = MT.setLinkVisibility;
    MT.setLinkVisibility = (...args) => {
      window.linkPasses++;
      return setLinkVisibility(...args);
    };
  });
  await page.evaluate(() => MT.settings.set('link-threshold', 0.01));
  await expect.poll(() => page.evaluate(() => window.linkPasses)).toBeGreaterThan(0);
  // (Past the debounce, so the next change starts a run of its own. The debounce
  // is a time, so a fixed wait is the point)
  await page.waitForTimeout(400);
  await page.evaluate(() => { window.linkPasses = 0; });
  // Eight steps up, 30 ms apart, each committed as the threshold box commits
  // an arrow-key step (data-setting-on="change")
  await page.evaluate(async () => {
    const input = document.getElementById('link-threshold');
    for (let i = 1; i <= 8; i++) {
      input.value = (0.01 + i * 0.001).toFixed(3);
      input.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise(resolve => setTimeout(resolve, 30));
    }
  });
  const threshold = await page.evaluate(() => MT.settings.get('link-threshold'));
  expect(threshold).toBe(0.018);
  await expect.poll(() => page.evaluate(() => MT.getVisibleLinks().every(l => l.distance <= MT.settings.get('link-threshold')))).toBe(true);
  // A pass at the first step and one after the last, each of one or two passes
  // (a second when clusters are hidden), not one for each of the eight steps
  const passes = await page.evaluate(() => window.linkPasses);
  expect(passes).toBeGreaterThan(0);
  expect(passes).toBeLessThanOrEqual(4);
  expect(errors).toEqual([]);
});
