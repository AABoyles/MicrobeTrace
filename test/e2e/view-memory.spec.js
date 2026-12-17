// Closing a view lets it go (#419). Golden Layout kept every closed view's
// container in a map, so its elements, its table and everything its code held
// stayed in memory, and the heap grew with each view opened and closed; a view
// closed with its settings pane open was also kept by the pane's resize
// observer and by Escape's list of open panes.
const { test, expect } = require('@playwright/test');
const { loadNetwork, launchView, closeView, viewsReady, frames, watchErrors } = require('./helpers');
const { untilStill } = require('./helpers');

// The heap after garbage collection (several passes: one can leave what the next frees)
// and the page's count of elements, text and other nodes, in the page or not
// (which, unlike the heap, has no compiled code in it)
async function heapReader(page) {
  const cdp = await page.context().newCDPSession(page);
  const heap = async () => {
    for (let i = 0; i < 3; i++) await cdp.send('HeapProfiler.collectGarbage');
    return (await cdp.send('Runtime.getHeapUsage')).usedSize;
  };
  heap.nodes = async () => {
    await heap();
    return (await cdp.send('Memory.getDOMCounters')).nodes;
  };
  return heap;
}

// Opens the view's settings pane, if it has one (the table has none)
async function openPane(page) {
  const toggle = page.locator('.lm_content .settings-toggle');
  if (await toggle.count()) await toggle.first().click();
}

// Opens a view, waits for its first draw, and closes it. With weak, its root
// is kept in a WeakRef first, which doesn't keep it alive.
async function cycle(page, view, { pane = false, weak = false } = {}) {
  await launchView(page, view);
  await viewsReady(page);
  if (weak) await page.evaluate(view => {
    const item = layout.contentItems.find(i => i.componentType === view);
    (window.closedViews ||= []).push({ view, root: new WeakRef(item.container.element) });
  }, view);
  if (pane) await openPane(page);
  await frames(page, 5);
  await closeView(page, view);
  await frames(page, 5);
}

const closeAll = page => page.evaluate(() => layout.contentItems.slice().forEach(i => i.remove()));

test('a closed view is let go, with or without its settings pane open', async ({ page }) => {
  test.setTimeout(120000);
  const errors = watchErrors(page);
  await loadNetwork(page);
  const heap = await heapReader(page);
  await closeAll(page);
  // Each view's first copies are checked; another is opened after them because
  // a view's module may keep its last copy (the network keeps its ctx)
  for (const view of ['table', 'bubbles', 'aggregation', 'gantt', 'phylogenetic_tree', 'network']) {
    await cycle(page, view, { weak: true });
    await cycle(page, view, { weak: true, pane: true });
    await cycle(page, view);
  }
  // A closed view is let go once the garbage collector has run, and the
  // network's timers and transitions on the way out have ended: poll until
  // no closed view is still held (heap() collects garbage each time it reads)
  await expect.poll(async () => {
    await heap();
    return page.evaluate(() => window.closedViews.filter(c => c.root.deref()).map(c => c.view));
  }, { message: 'closed views still in memory', timeout: 20000 }).toEqual([]);
  expect(errors).toEqual([]);
});

test('the heap stays level as views open and close', { tag: '@slow' }, async ({ page }) => {
  test.setTimeout(240000);
  const errors = watchErrors(page);
  await loadNetwork(page);
  const heap = await heapReader(page);
  await closeAll(page);
  const views = ['table', 'bubbles', 'aggregation', 'gantt', 'network'];
  // Some rounds first, for the libraries, caches and compiled code the views
  // keep once they've been opened (the table's settle after about ten)
  for (let round = 0; round < 4; round++) for (const view of views) await cycle(page, view, { pane: true });
  const before = await heap(), nodesBefore = await heap.nodes();
  for (let round = 0; round < 6; round++) for (const view of views) await cycle(page, view, { pane: true });
  // The heap is read once it stops moving, so the network's timers and the
  // transitions of the last cycle are not counted as growth
  await untilStill(page, heap);
  const growth = (await heap()) - before;
  const nodes = (await heap.nodes()) - nodesBefore;
  console.log(`Growth over 30 view cycles: ${Math.round(growth / 1024)} KB of heap, ${nodes} nodes`);
  // Before, the 30 cycles kept about 40,000 nodes and 5.4 MB. The nodes are
  // all let go now; the heap still grows by about 1.4 MB, which is code
  // compiled late and the browser's style caches, not views (its snapshots
  // show no view left but the network's last), so it gets room to spare.
  expect(nodes, 'nodes kept over 30 view cycles').toBeLessThan(1000);
  expect(growth, 'heap growth over 30 view cycles (bytes)').toBeLessThan(3 * 1024 * 1024);
  expect(errors).toEqual([]);
});

// What a view starts, it stops when it closes, and it draws once when shown (#418)
test('a view shown draws once, and closing Files stops its timer', async ({ page }) => {
  const errors = watchErrors(page);
  await loadNetwork(page);
  await closeAll(page);
  // The table, then the bubbles in the same stack, then the table in front again
  await launchView(page, 'table');
  await viewsReady(page);
  await launchView(page, 'bubbles');
  await viewsReady(page);
  await launchView(page, 'table');
  await frames(page, 5);
  // Golden Layout resizes a view as it shows it; listening for 'show' as well drew it twice
  const resizes = await page.evaluate(async () => {
    const bubbles = layout.contentItems.find(i => i.componentType === 'bubbles');
    const root = bubbles.container.element;
    let calls = 0;
    const viewWidth = MT.viewWidth;
    MT.viewWidth = element => { if (element === root) calls++; return viewWidth(element); };
    try {
      bubbles.parent.setActiveComponentItem(bubbles, true);
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    } finally {
      MT.viewWidth = viewWidth;
    }
    return calls;
  });
  expect(resizes).toBe(1);

  // A load's "still working" note goes with the Files view
  await launchView(page, 'files');
  await viewsReady(page);
  await page.evaluate(() => { window.stillWorking = false; temp.messageTimeout = setTimeout(() => { window.stillWorking = true; }, 300); });
  await closeView(page, 'files');
  // Longer than the 300 ms timer: the note must not fire once the view has gone
  // (checking that something does NOT happen, so a fixed wait is the point)
  await page.waitForTimeout(600);
  expect(await page.evaluate(() => window.stillWorking)).toBe(false);
  expect(errors).toEqual([]);
});

// A transition still running when its view closes must not run on the view's
// detached SVG. The tree's SVG is 100% wide, which can't be read once it has
// left the page, so the zoom's transition throws (#498).
test('a transition running when the tree closes is stopped with it', async ({ page }) => {
  const errors = watchErrors(page);
  await loadNetwork(page);
  await closeAll(page);
  await launchView(page, 'phylogenetic_tree');
  await viewsReady(page);
  await frames(page, 5);
  // Recentering runs a transition of the tree's zoom on its SVG
  await page.locator('.lm_content .fit-button').first().click();
  await closeView(page, 'phylogenetic_tree');
  // Nothing should happen after the close: a transition that wasn't stopped
  // throws a little after it would have ended, so this waits a fixed time
  // rather than for a condition (the point is that no error comes)
  await page.waitForTimeout(500);
  expect(errors).toEqual([]);
});
