// @ts-check
// The map with a large network: 10,000 nodes and 70,000 links pan at several frames a second
// (#528). Each frame took about 7 seconds: the map's canvas is drawn by the CPU (#508), and it
// filled one path of every link of a color, which a CPU draws ten times slower than the links
// one by one. (On the GPU, where the nodes and links are drawn now, either is quick; the test
// runner has none, so this checks the CPU's way.)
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
  await page.waitForFunction(n => session.data.nodes.length >= n && document.getElementById('numberOfNodes').textContent !== '', N, { timeout: 120000 });
  await page.waitForFunction(() => !layout.contentItems.some(i => i.componentType === 'files'));
  // The map alone, so no other view's drawing shares the frames
  await page.evaluate(() => layout.contentItems.slice().forEach(i => i.remove()));
  await launchView(page, 'geo_map');
  await page.waitForFunction(([n, l]) => temp.geoMap && temp.geoMap.drawn.nodes.length === n && temp.geoMap.drawn.links.length === l, [N, L], { timeout: 120000 });
  // When each frame is drawn while the map is dragged
  await page.evaluate(() => {
    self.mapFrames = [];
    let last = null;
    const watch = t => {
      const drawn = temp.geoMap.drawn;
      if (drawn !== last) self.mapFrames.push({ t, links: (last = drawn).links.length });
      self.mapWatch = requestAnimationFrame(watch);
    };
    requestAnimationFrame(watch);
  });
  const box = await page.locator('canvas.map-canvas').boundingBox();
  if (!box) throw new Error('The map has no canvas');
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  // (Each move once the frame of the last is drawn, however fast the frames come)
  for (let i = 1; i <= 12; i++) {
    const drawn = await page.evaluate(() => self.mapFrames.length);
    await page.mouse.move(x - i * 5, y + i * 2);
    await page.waitForFunction(n => self.mapFrames.length > n, drawn, { timeout: 60000 });
  }
  await page.mouse.up();
  // The last move's frame is drawn, and its observer's entry too
  await frames(page, 2);
  const seen = await page.evaluate(() => { cancelAnimationFrame(self.mapWatch); return self.mapFrames; });
  expect(seen.length).toBeGreaterThanOrEqual(12);
  expect(seen.every(f => f.links === 70000)).toBe(true);
  const gaps = seen.slice(1).map((f, i) => f.t - seen[i].t).sort((a, b) => a - b);
  // About 80 ms on a laptop's CPU, where it took about 7,000; a CI runner is slower
  expect(gaps[Math.floor(gaps.length / 2)], 'ms between frames: ' + gaps.map(Math.round).join(', ')).toBeLessThan(1000);
  expect(errors).toEqual([]);
  // Leave the browser idle for the next spec in this worker (#650). Without a GPU the links are
  // drawn in software (SwiftShader), well behind the page: the frames above count the page's
  // draws, not the GPU's, which went on for half a minute or more after the drag. The next
  // spec's browser.newPage waited for them, past its 90 s on CI. With the map closed, the page's
  // frames come once the GPU has caught up.
  await page.evaluate(() => layout.contentItems.slice().forEach(i => i.remove()));
  await frames(page, 5);
});
