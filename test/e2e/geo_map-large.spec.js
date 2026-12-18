// @ts-check
// The map with a large network: 10,000 nodes and 70,000 links pan at several frames a second
// (#528). Each frame took about 7 seconds: the map's canvas is drawn by the CPU (#508), and it
// filled one path of every link of a color, which a CPU draws ten times slower than the links
// one by one. (On the GPU, where the nodes and links are drawn now, either is quick; the test
// runner has none, so this checks the CPU's way, timing each frame as it is shown, #658.)
const { test, expect } = require('@playwright/test');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { watchErrors, open, launchView, frames } = require('./helpers');

const N = 10000, L = 70000;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-map-large-'));
const nodesFile = path.join(dir, 'nodes.csv'), linksFile = path.join(dir, 'links.csv');
(() => {
  let seed = 7;
  const random = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  // Across the contiguous United States, each linked to others anywhere in it
  let out = 'id,lat,lon\n';
  for (let i = 0; i < N; i++) out += `n${i},${(25 + random() * 23).toFixed(4)},${(-123 + random() * 53).toFixed(4)}\n`;
  fs.writeFileSync(nodesFile, out);
  out = 'source,target,distance\n';
  const seen = new Set();
  while (seen.size < L) {
    const a = Math.floor(random() * N), b = Math.floor(random() * N);
    if (a === b || seen.has(a + ' ' + b) || seen.has(b + ' ' + a)) continue;
    seen.add(a + ' ' + b);
    out += `n${a},n${b},${(random() * 0.01).toFixed(4)}\n`;
  }
  fs.writeFileSync(linksFile, out);
})();

test('a map of 10,000 nodes and 70,000 links pans at several frames a second (#528)', { tag: '@slow' }, async ({ page }) => {
  test.setTimeout(240000);
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 1400, height: 900 });
  await open(page);
  await page.setInputFiles('#data-files', [nodesFile, linksFile]);
  await page.waitForFunction(() => document.querySelectorAll('#file-table .file-table-row').length === 2);
  await page.click('#launch');
  await page.waitForFunction(n => session.data.nodes.length >= n && document.getElementById('number-of-nodes').textContent !== '', N, { timeout: 120000 });
  await page.waitForFunction(() => !layout.contentItems.some(i => i.componentType === 'files'));
  // The map alone, so no other view's drawing shares the frames
  await page.evaluate(() => layout.contentItems.slice().forEach(i => i.remove()));
  await launchView(page, 'geo_map');
  await page.waitForFunction(([n, l]) => temp.geoMap && temp.geoMap.drawn.nodes.length === n && temp.geoMap.drawn.links.length === l, [N, L], { timeout: 120000 });
  // Each draw of the map while it is dragged (#528)
  await page.evaluate(() => {
    self.mapFrames = [];
    let last = null;
    const watch = () => {
      const drawn = temp.geoMap.drawn;
      if (drawn !== last) self.mapFrames.push({ links: (last = drawn).links.length });
      self.mapWatch = requestAnimationFrame(watch);
    };
    requestAnimationFrame(watch);
  });
  const box = await page.locator('canvas.map-canvas').boundingBox();
  if (!box) throw new Error('The map has no canvas');
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  // How long each move takes to show (#658): from the move until its frame is drawn and then two
  // more animation frames have come. The page's draw is only a list of work for the GPU, which
  // paints the marks canvas; without a GPU that is SwiftShader, far behind the page, and the
  // browser holds back the next animation frame until the last is painted. Timing the draws
  // alone passed while the screen showed a frame every few seconds.
  const shown = [];
  for (let i = 1; i <= 12; i++) {
    const drawn = await page.evaluate(() => self.mapFrames.length);
    const start = Date.now();
    await page.mouse.move(x - i * 5, y + i * 2);
    await page.waitForFunction(n => self.mapFrames.length > n, drawn, { timeout: 60000 });
    await frames(page, 2);
    shown.push(Date.now() - start);
  }
  await page.mouse.up();
  await frames(page, 2);
  const seen = await page.evaluate(() => { cancelAnimationFrame(self.mapWatch); return self.mapFrames; });
  expect(seen.length).toBeGreaterThanOrEqual(12);
  expect(seen.every(f => f.links === 70000)).toBe(true);
  shown.sort((a, b) => a - b);
  // Measured so, with SwiftShader on a laptop's CPU, a move showed in 80 to 165 ms, but one move in
  // each run (the eighth or ninth) took 14 to 22 s, the software GPU stalling (#658). The median is
  // what's checked, as before, and a CI runner is about 3 times slower; the stall (#661) was
  // the software GPU, so the marks are drawn by the CPU where there is none, and the slowest move
  // is checked too (a stall is seconds; a CI runner is about 3 times slower than 150 ms).
  expect(shown[Math.floor(shown.length / 2)], 'ms for each move to show: ' + shown.join(', ')).toBeLessThan(1000);
  expect(shown[shown.length - 1], 'ms for the slowest move to show: ' + shown.join(', ')).toBeLessThan(5000);
  expect(errors).toEqual([]);
  // Leave the browser idle for the next spec in this worker (#650). When the test counted the
  // page's draws rather than the frames shown, the software GPU went on drawing for half a minute
  // after the drag, and the next spec's browser.newPage waited for it, past its 90 s on CI. Timed
  // as shown, nothing is left behind, but closing the map keeps the next spec clear of it.
  await page.evaluate(() => layout.contentItems.slice().forEach(i => i.remove()));
  await frames(page, 5);
});
