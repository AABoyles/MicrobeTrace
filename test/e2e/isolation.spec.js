// Cross-origin isolation (#481). server.js sends COOP and COEP, so the page is isolated and the
// distance workers share the sequences in one SharedArrayBuffer instead of each getting a copy;
// the distances are the same as a page without isolation computes, which copies them as before.
// GitHub Pages can send no headers, so the service worker adds them: a proxy started here passes
// the server's responses on without COOP, COEP and Permissions-Policy, as Pages would, and the
// page it serves is isolated from the second visit on (once the worker is there), offline too.
const { test, expect } = require('@playwright/test');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { watchErrors, open, waitForModal } = require('./helpers');

// 600 sequences, 179,700 pairs: enough for two distance workers (one per 100,000 pairs)
const N = 600;
const fasta = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mt-isolation-')), `isolation${N}.fasta`);
(() => {
  let seed = 5;
  const random = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  const pick = alphabet => alphabet[Math.floor(random() * alphabet.length)];
  const length = 600;
  const base = Array.from({ length }, () => pick('ACGT'));
  // Close sequences, with some ambiguities and gaps
  const seqs = Array.from({ length: N }, () => base.map(b => random() < 0.03 ? pick('ACGTRYN-') : b).join(''));
  fs.writeFileSync(fasta, seqs.map((s, i) => `>s${i}\n${s}\n`).join(''));
})();

// 700 allele profiles of 40 loci, with some missing calls (#500): 244,650 pairs, so three workers
const PROFILES = 700;
const profileTable = path.join(path.dirname(fasta), 'isolation-profiles.tsv');
(() => {
  let seed = 9;
  const random = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  const loci = 40;
  const base = Array.from({ length: loci }, () => 1 + Math.floor(random() * 4));
  const lines = ['FILE\t' + Array.from({ length: loci }, (_, k) => 'locus' + (k + 1)).join('\t')];
  for (let i = 0; i < PROFILES; i++) {
    lines.push('iso' + i + '.fasta\t' + base.map(b => random() < 0.03 ? '' : random() < 0.1 ? 1 + Math.floor(random() * 5) : b).join('\t'));
  }
  fs.writeFileSync(profileTable, lines.join('\n') + '\n');
})();

// The headers GitHub Pages can't send
const STRIPPED = ['cross-origin-opener-policy', 'cross-origin-embedder-policy', 'permissions-policy'];
let proxy, proxyBase;
test.beforeAll(async ({ baseURL }) => {
  const target = new URL(baseURL);
  proxy = http.createServer((req, res) => {
    const upstream = http.request({ host: target.hostname, port: target.port, path: req.url, method: req.method, headers: req.headers }, reply => {
      const headers = Object.assign({}, reply.headers);
      for (const name of STRIPPED) delete headers[name];
      res.writeHead(reply.statusCode, headers);
      reply.pipe(res);
    });
    upstream.on('error', () => { res.writeHead(502); res.end(); });
    req.pipe(upstream);
  });
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
  proxyBase = `http://127.0.0.1:${proxy.address().port}`;
});
test.afterAll(() => new Promise(resolve => proxy.close(resolve)));

// Notes, for each distance worker started, whether it was given the sequences as strings or shared
const watchSharing = page => page.evaluate(() => {
  const run = MT.runWorker;
  self.sharing = [];
  MT.runWorker = (script, message, options) => {
    if (script === 'workers/compute-links.js' && !message.store) {
      self.sharing.push(Array.isArray(message.seqs) ? 'copied' : message.seqs.bytes.buffer instanceof SharedArrayBuffer ? 'shared' : 'other');
    }
    return run(script, message, options);
  };
});

// Loads the profile table and gives every pair's allele distance, and how the workers got the profiles
async function alleleDistancesOf(page) {
  await page.evaluate(() => {
    const run = MT.runWorker;
    self.sharing = [];
    MT.runWorker = (script, message, options) => {
      if (script === 'workers/compute-allele-links.js' && !message.store) {
        self.sharing.push(typeof SharedArrayBuffer === 'function' && message.profile.words.buffer instanceof SharedArrayBuffer ? 'shared' : 'copied');
      }
      return run(script, message, options);
    };
  });
  await page.setInputFiles('#data-files', profileTable);
  await page.waitForFunction(() => document.querySelectorAll('#file-table .file-table-row').length === 1);
  await expect.poll(() => page.evaluate(() => MT.settings.get('default-distance-metric'))).toBe('alleles');
  // (A threshold some of the profiles' distances fall under, so there are links and clusters to
  // wait for: 1 makes about 3,200 links. At 3 it made about 37,000, which the network drew in
  // software on CI's two cores while the next page opened, and that page drew nothing at all. The
  // distances compared don't depend on it.)
  await page.evaluate(() => MT.settings.set('link-threshold', 1));
  await page.click('#launch');
  await page.waitForFunction(() => session.data.clusters.length > 0 && document.getElementById('number-of-nodes').textContent !== '', null, { timeout: 80000 });
  return page.evaluate(() => {
    const { labels, tri } = MT.getCondensedDM('alleles', session.data.nodes.map(d => d._id));
    return { labels, tri: Array.from(tri, v => Number.isNaN(v) ? 'NaN' : v), sharing: self.sharing };
  });
}

// Loads the FASTA and gives every pair's distance, as a condensed triangle
async function distances(page) {
  await watchSharing(page);
  await page.setInputFiles('#data-files', fasta);
  await page.waitForFunction(() => document.querySelectorAll('#file-table .file-table-row').length === 1);
  await page.click('#launch');
  await page.waitForFunction(() => session.data.clusters.length > 0 && document.getElementById('number-of-nodes').textContent !== '', null, { timeout: 80000 });
  return page.evaluate(() => {
    const metric = MT.computedMetrics(session.style.widgets)[0];
    const { labels, tri } = MT.getCondensedDM(metric, session.data.nodes.map(d => d._id));
    return { labels, tri: Array.from(tri, v => Number.isNaN(v) ? 'NaN' : v), sharing: self.sharing };
  });
}

// The isolated page has given its distances: it leaves its network (still laying out on software
// WebGL) before the second page opens. The browser's GPU process is shared, and on a two-core
// runner the first page's drawing starved the second of frames: it drew none, so its license
// dialog's Accept button was never "stable" to click. The app asks before a page with data is
// left (beforeunload), and that question is answered yes, or the navigation is cancelled.
async function leave(page) {
  page.once('dialog', dialog => dialog.accept());
  await page.goto('about:blank');
}

// Opens the page from the proxy (with no isolation headers) and dismisses the license agreement
async function openProxied(page) {
  await page.goto(proxyBase + '/index.html');
  await page.waitForSelector('#data-files', { state: 'attached' });
  const accept = page.locator('#accept-agreement');
  await accept.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
  if (await accept.isVisible()) {
    // (Once it has faded in, as open() in helpers.js waits)
    await waitForModal(page, 'dialog#license-agreement');
    await accept.click();
    await page.locator('dialog#license-agreement').waitFor({ state: 'hidden' });
  }
}

test('under server.js the page is isolated, and shared sequences give the distances copied ones do', async ({ page, browser }) => {
  const errors = watchErrors(page);
  await open(page);
  expect(await page.evaluate(() => self.crossOriginIsolated)).toBe(true);
  const shared = await distances(page);
  expect(shared.sharing.length).toBeGreaterThan(1);
  expect(new Set(shared.sharing)).toEqual(new Set(['shared']));
  expect(shared.labels).toHaveLength(N);

  // The views that load other files (map boundaries from data/, a library, WebGL) still load
  await page.evaluate(() => MT.launchView('geo_map'));
  await page.waitForFunction(() => layout.contentItems.some(i => i.componentType === 'geo_map'));
  // The view is drawn once its boundaries have loaded, and their errors would come before that
  await page.waitForFunction(() => temp.geoMap?.drawn?.labels);
  expect(errors).toEqual([]);

  await leave(page);

  // A page with no isolation copies the sequences, and computes the same distances
  const context = await browser.newContext();
  const plain = await context.newPage();
  await openProxied(plain);
  expect(await plain.evaluate(() => self.crossOriginIsolated)).toBe(false);
  const copied = await distances(plain);
  expect(new Set(copied.sharing)).toEqual(new Set(['copied']));
  expect(copied.labels).toEqual(shared.labels);
  expect(copied.tri).toEqual(shared.tri);
  await context.close();
});

test('an isolated page shares the allele profiles, and the links equal a page that copies them (#500)', async ({ page, browser }) => {
  const errors = watchErrors(page);
  await open(page);
  expect(await page.evaluate(() => self.crossOriginIsolated)).toBe(true);
  const shared = await alleleDistancesOf(page);
  expect(shared.sharing.length).toBeGreaterThan(1);
  expect(new Set(shared.sharing)).toEqual(new Set(['shared']));
  expect(shared.labels).toHaveLength(PROFILES);
  expect(errors).toEqual([]);

  await leave(page);
  const context = await browser.newContext();
  const plain = await context.newPage();
  await openProxied(plain);
  expect(await plain.evaluate(() => self.crossOriginIsolated)).toBe(false);
  const copied = await alleleDistancesOf(plain);
  expect(new Set(copied.sharing)).toEqual(new Set(['copied']));
  expect(copied.labels).toEqual(shared.labels);
  expect(copied.tri).toEqual(shared.tri);
  expect(copied.tri.some(v => typeof v === 'number' && v > 0)).toBe(true);
  await context.close();
});

test.describe('where the host sends no isolation headers', () => {
  test.use({ serviceWorkers: 'allow' });

  test('the service worker makes the page isolated from the second visit, offline too', async ({ page, context }) => {
    const errors = watchErrors(page);
    await openProxied(page);
    // The first visit comes from the network, before the worker is there
    expect(await page.evaluate(() => self.crossOriginIsolated)).toBe(false);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);

    await page.reload();
    await page.waitForSelector('#data-files', { state: 'attached' });
    expect(await page.evaluate(() => self.crossOriginIsolated)).toBe(true);
    // Permissions-Policy is in force too
    expect(await page.evaluate(() => document.featurePolicy ? document.featurePolicy.allowsFeature('camera') : false)).toBe(false);
    // The headers are added as the page is served, not stored with it
    const stored = await page.evaluate(async () => {
      for (const name of await caches.keys()) {
        const hit = await (await caches.open(name)).match(new URL('index.html', location.href).href);
        if (hit) return hit.headers.get('cross-origin-embedder-policy');
      }
      return 'not cached';
    });
    expect(stored).toBeNull();

    // The workers' scripts, served by the worker with COEP added, start and share the sequences
    const shared = await distances(page);
    expect(new Set(shared.sharing)).toEqual(new Set(['shared']));
    expect(shared.labels).toHaveLength(N);

    await context.setOffline(true);
    await page.reload();
    await expect(page.locator('nav.navbar')).toBeVisible();
    expect(await page.evaluate(() => self.crossOriginIsolated)).toBe(true);
    await context.setOffline(false);
    expect(errors).toEqual([]);
  });
});
