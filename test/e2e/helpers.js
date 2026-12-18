const path = require('path');

const fixtures = ['seqs.fasta', 'links.csv', 'nodes.csv'].map(f => path.join(__dirname, 'fixtures', f));

// Errors that happen on master too, so they don't fail a test. Each is a bug to
// fix; remove its pattern when it is.
const KNOWN_ERRORS = [];

// Collects page errors, failed requests and console errors, minus the known
// ones above.
function watchErrors(page) {
  const errors = [];
  const add = text => { if (!KNOWN_ERRORS.some(p => p.test(text))) errors.push(text); };
  // The app contacts no other host (its CSP allows none), so any failed
  // request fails the test (a missing worker script, say)
  const failed = (url, what) => add(`${what} ${url}`);
  page.on('pageerror', e => add(e.message));
  // A request the page itself cancelled (ERR_ABORTED), as a reload does to a
  // script still downloading (vendor/cosmos.min.js, say), is not an error; a
  // missing file is an HTTP 404, caught below.
  page.on('requestfailed', r => {
    const text = r.failure() && r.failure().errorText;
    if (text !== 'net::ERR_ABORTED') failed(r.url(), `Request failed (${text}):`);
  });
  page.on('response', r => { if (r.status() >= 400) failed(r.url(), `HTTP ${r.status()}:`); });
  page.on('console', m => {
    // A failed resource is reported by the request and response events above,
    // with its URL, which this console line doesn't have
    if (m.type() === 'error' && !/^Failed to load resource/.test(m.text())) add(m.text());
  });
  return errors;
}

// Waits for a dialog (a <dialog>, src/dialogs.js) to be open and to have finished fading in,
// so a screenshot or a check of its colours sees it as it is
const waitForModal = (page, selector) => page.waitForFunction(selector => {
  const modal = document.querySelector(selector);
  return !!modal && modal.open && modal.classList.contains('show') && getComputedStyle(modal).opacity === '1';
}, selector);

// Answers the "Replace the current session?" question (asked when opening or
// recalling a session over loaded data) with Replace
async function confirmReplace(page) {
  await waitForModal(page, '#replace-modal');
  await page.evaluate(() => { window.replacing = session; });
  await page.click('#replace-button');
  // (The session is replaced once the dialog has gone)
  await page.waitForFunction(() => session !== window.replacing);
}

// Opens a view's export dialog from its button, once it has finished opening
async function openExport(page, view, title) {
  await view.locator(`button[title="${title}"]`).click();
  const modal = page.locator('.modal.show');
  await waitForModal(page, '.modal.show');
  return modal;
}

// Turns WebMCP on in this tab before the page loads (and again on reloads), as
// the switch in Settings > AI Agents does; webmcp-optin.spec.js tests the switch
const enableWebMCP = page => page.addInitScript(() => sessionStorage.setItem('microbetrace-webmcp', 'on'));

// Runs fn (which calls WebMCP tools in the page), clicking Allow in each
// confirmation dialog the calls raise, as the user would
async function allowing(page, fn) {
  let done = false;
  const allow = page.locator('#webmcp-confirm-allow');
  const clicker = (async () => {
    while (!done) {
      // Poll briefly for the dialog, but give the click itself time: it waits
      // for the button to hold still over two animation frames, and with
      // software WebGL (CI) a busy network can make frames slower than 200 ms
      try {
        await allow.waitFor({ state: 'visible', timeout: 200 });
        await allow.click({ timeout: 10000 });
      } catch { /* none showing, or it closed */ }
      if (page.isClosed()) return;
    }
  })();
  try { return await fn(); } finally { done = true; await clicker; }
}

// Calls WebMCP tools in the page, allowing any that ask the user: call returns
// the plain result (or throws), fails the error message (or null), and agent
// the content blocks an agent would get
function webmcp(page) {
  const run = (method, name, args) => allowing(page, () => page.evaluate(([method, name, args]) => MTWebMCP[method](name, args), [method, name, args || {}]));
  return {
    call: (name, args) => run('call', name, args),
    agent: (name, args) => run('callAsAgent', name, args),
    fails: (name, args) => allowing(page, () => page.evaluate(([name, args]) => MTWebMCP.call(name, args).then(() => null, e => e.message), [name, args || {}]))
  };
}

// Opens MicrobeTrace and dismisses the license agreement. With webmcp: true,
// WebMCP is turned on first.
// Chromium has the File System Access API on localhost, and Playwright can't drive its file
// pickers, so a save would wait on one: the pickers are removed, and saves download as in
// Firefox and Safari, unless filePickers is true (file-access.spec.js stubs them, #493).
async function open(page, { webmcp = false, filePickers = false } = {}) {
  if (!filePickers) await page.addInitScript(() => { delete self.showSaveFilePicker; delete self.showOpenFilePicker; });
  if (webmcp) await enableWebMCP(page);
  await page.goto('/index.html');
  await page.waitForSelector('#data-files', { state: 'attached' });
  const accept = page.locator('#accept-agreement');
  await accept.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
  if (await accept.isVisible()) {
    await waitForModal(page, 'dialog#license-agreement');
    await accept.click();
    await page.locator('dialog#license-agreement').waitFor({ state: 'hidden' });
  }
}

// Loads the fixture network (300 sequences, a links file and a nodes file) and
// waits for the default view and the network statistics.
async function loadNetwork(page, options) {
  await open(page, options);
  await page.setInputFiles('#data-files', fixtures);
  await page.waitForFunction(() => document.querySelectorAll('#file-table .file-table-row').length >= 3);
  await page.click('#launch');
  await page.waitForFunction(() => session.data.clusters.length > 0 && document.getElementById('number-of-nodes').textContent !== '', null, { timeout: 120000 });
  await page.waitForFunction(() => !layout.contentItems.some(i => i.componentType === 'files'));
}

// The fixture network as a saved session, made once per worker by really
// loading the fixtures in a throwaway page and saving what File > Save would
// write. Building it from the real load, in memory, means it can't go stale
// when the session format or the defaults change (#177).
let seedSession;
function fixtureSession(browser) {
  seedSession = seedSession || (async () => {
    const context = await browser.newContext({
      baseURL: `http://localhost:${require('./port.js')}`,
      viewport: { width: 1400, height: 900 },
      serviceWorkers: 'block'
    });
    try {
      const page = await context.newPage();
      await loadNetwork(page);
      return await page.evaluate(() => MT.sessionText('microbetrace'));
    } finally {
      await context.close();
    }
  })();
  return seedSession;
}

// Like loadNetwork, but opens the fixture network from a saved session (File >
// Open) instead of going through the Files view and Launch, which saves about
// two seconds a test (#177). For specs where loading isn't what is tested:
// the loading log and the file table are not rebuilt by opening a session.
async function loadNetworkFast(page, options) {
  const text = await fixtureSession(page.context().browser());
  await open(page, options);
  await page.setInputFiles('#open-tab', { name: 'fixture.microbetrace', mimeType: 'application/json', buffer: Buffer.from(text) });
  await page.waitForFunction(() => session.data.clusters.length > 0 && document.getElementById('number-of-nodes').textContent !== '', null, { timeout: 120000 });
  await page.waitForFunction(() => !layout.contentItems.some(i => i.componentType === 'files'));
}

const viewNames = page => page.evaluate(() => layout.contentItems.map(i => i.componentType));

// Opens the search form, which is hidden until Edit > Find or Ctrl+F opens it.
const showSearch = page => page.evaluate(() => MT.showSearch(true, { focus: false }));

// Launches a view and waits until its item is in the layout.
async function launchView(page, view) {
  await page.evaluate(view => MT.launchView(view), view);
  await page.waitForFunction(view => layout.contentItems.some(i => i.componentType === view), view);
}

// Lets the page draw n frames. For the specs that must see something not
// happen: a frame count follows how fast the page runs, where a fixed delay
// does not.
const frames = (page, n) => page.evaluate(n => new Promise(resolve => {
  const next = () => (--n > 0 ? requestAnimationFrame(next) : resolve());
  requestAnimationFrame(next);
}), n);

// Waits until a reading stops changing (a zoom, a transition or a layout has
// ended), by comparing it a couple of frames apart. The wait is the page's own
// pace, not a guess at how long the change takes (#616).
async function untilStill(page, read, timeout = 30000) {
  const deadline = Date.now() + timeout;
  let last = JSON.stringify(await read());
  for (;;) {
    await frames(page, 2);
    const now = JSON.stringify(await read());
    if (now === last) return JSON.parse(now);
    if (Date.now() > deadline) throw new Error(`still changing after ${timeout} ms: ${now}`);
    last = now;
  }
}

// Waits until every opened view has finished its first draw (a view's `ready`
// is a promise while it opens, and null after)
const viewsReady = page => page.waitForFunction(() => layout.contentItems.every(i => !i.ready));

async function closeView(page, view) {
  await page.evaluate(view => { const i = layout.contentItems.find(i => i.componentType === view); if (i) i.remove(); }, view);
}

// Reads a downloaded image in the page: its size, and how many colors it
// has (a blank image has one).
async function imageStats(page, download) {
  const data = require('fs').readFileSync(await download.path()).toString('base64');
  return page.evaluate(async data => {
    const blob = new Blob([Uint8Array.from(atob(data), c => c.charCodeAt(0))]);
    const bitmap = await createImageBitmap(blob);
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d');
    context.drawImage(bitmap, 0, 0);
    const pixels = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
    const colors = new Set();
    for (let i = 0; i < pixels.length; i += 4) colors.add(pixels[i] << 16 | pixels[i + 1] << 8 | pixels[i + 2]);
    return { width: bitmap.width, height: bitmap.height, colors: colors.size };
  }, data);
}

// Loads axe-core into the page, served from the page's own origin: the content
// security policy allows no inline script, which is what addScriptTag({ path })
// would add, and its Trusted Types refuse a script's src set from a plain string,
// which is what addScriptTag({ url }) does (#486). An import is neither.
async function loadAxe(page) {
  await page.route('**/__axe.js', route => route.fulfill({ path: require.resolve('axe-core/axe.min.js'), contentType: 'text/javascript' }));
  await page.evaluate(() => import('/__axe.js'));
}

// What the tables (src/table.js) drawn in the elements a locator finds hold, one each: their
// columns' titles and fields, the titles heading them (a group's in place of its columns), their
// rows in the order shown (each with its plain values) and the sort chosen. A table not drawn
// yet is left out.
const tablesIn = locator => locator.evaluateAll(async els => {
  const { tableOf } = await import('/src/table.js');
  const plain = row => Object.fromEntries(Object.entries(row).filter(([, v]) => v === null || typeof v !== 'object' || Array.isArray(v)));
  return els.flatMap(el => {
    const inner = el.querySelector('.mt-table');
    const t = tableOf(el) || (inner && tableOf(inner));
    if (!t) return [];
    return [{
      columns: t.columns.map(c => c.title),
      fields: t.columns.map(c => c.field),
      headings: Array.from(t.element.querySelectorAll('thead tr:first-child th'), th => th.textContent),
      rows: t.rows.map(plain),
      sorted: t.sorted
    }];
  });
});
// The same, for the first table a locator finds (null before it is drawn)
const tableIn = async locator => (await tablesIn(locator.first()))[0] || null;

module.exports = { tableIn, tablesIn, loadAxe, frames, untilStill, viewsReady, confirmReplace, imageStats, fixtures, watchErrors, waitForModal, openExport, open, loadNetwork, loadNetworkFast, launchView, showSearch, viewNames, closeView, enableWebMCP, allowing, webmcp };
