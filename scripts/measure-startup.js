#!/usr/bin/env node
// @ts-check
/* global document, performance, PerformanceObserver, self -- used inside the page, by page.waitForFunction, page.evaluate and page.addInitScript */
// Measures how long the app takes to start on a slow connection (#352): each run opens the
// page in a fresh browser context, with the service worker and the HTTP cache off and Chrome
// DevTools' "Fast 3G" network preset (150 ms latency, 1.6 Mbps down), and reports when the
// Files view's drop zone is visible (the first thing a visitor can use), plus first paint, the
// largest contentful paint, the DOMContentLoaded and load events, and the requests and bytes
// (over the wire) until the page was ready (#421). The medians of the runs are printed last.
//
//   node server.js                                   (or: SITE_DIR=_site node server.js, for the published site)
//   node scripts/measure-startup.js <baseUrl> [runs] [label] [budgetFile]
//
// With a budget file (test/startup-budget.json, #664) it exits 1 when the median ready time or
// largest contentful paint is above the file's readyMs or lcpMs.
//
// e.g. node scripts/measure-startup.js http://localhost:5057 15 published
// Needs Chromium: npx playwright install chromium, or PLAYWRIGHT_CHROMIUM_EXECUTABLE.
const { chromium } = require("@playwright/test");

const FAST_3G = { offline: false, latency: 150, downloadThroughput: 1.6 * 1024 * 1024 / 8, uploadThroughput: 750 * 1024 / 8, connectionType: "cellular3g" };
const median = values => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

async function measureOnce(browser, url) {
  const context = await browser.newContext({ serviceWorkers: "block", viewport: { width: 1400, height: 900 } });
  try {
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
    await cdp.send("Network.emulateNetworkConditions", FAST_3G);
    // Requests and bytes over the wire, counted until the page is ready (#421)
    let requests = 0, bytes = 0, counting = true;
    cdp.on("Network.loadingFinished", event => {
      if (!counting) return;
      requests++;
      bytes += event.encodedDataLength;
    });
    // The largest contentful paint is only reported to an observer, so one is set up before the page runs
    await page.addInitScript(() => {
      // (The page's window, with the __lcp the observer below keeps; typed as any for that)
      const win = /** @type {any} */ (self);
      win.__lcp = 0;
      new PerformanceObserver(list => {
        for (const entry of list.getEntries()) win.__lcp = entry.startTime;
      }).observe({ type: "largest-contentful-paint", buffered: true });
    });
    await page.goto(url, { waitUntil: "commit", timeout: 180000 });
    const ready = await page.waitForFunction(() => {
      const zone = /** @type {HTMLElement | null} */ (document.querySelector("#file-table .drop-zone"));
      return zone && zone.offsetParent !== null ? performance.now() : false;
    }, null, { timeout: 180000, polling: 50 });
    counting = false;
    // loadEventEnd stays 0 until the load event has finished
    await page.waitForFunction(() => /** @type {PerformanceNavigationTiming} */ (performance.getEntriesByType("navigation")[0]).loadEventEnd > 0, null, { timeout: 180000 });
    const nav = await page.evaluate(() => {
      const entry = /** @type {PerformanceNavigationTiming} */ (performance.getEntriesByType("navigation")[0]);
      const paint = performance.getEntriesByName("first-contentful-paint")[0];
      return { fcp: paint ? paint.startTime : 0, lcp: /** @type {any} */ (self).__lcp, dcl: entry.domContentLoadedEventEnd, load: entry.loadEventEnd };
    });
    return { ready: Math.round(await ready.jsonValue()), fcp: Math.round(nav.fcp), lcp: Math.round(nav.lcp),
      dcl: Math.round(nav.dcl), load: Math.round(nav.load), requests, kb: Math.round(bytes / 1024) };
  } finally {
    await context.close();
  }
}

(async () => {
  const [url, runsArg = "15", label = "", budgetFile = ""] = process.argv.slice(2);
  if (!url) throw new Error("usage: node scripts/measure-startup.js <baseUrl> [runs] [label] [budgetFile]");
  const runs = Number(runsArg);
  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
    args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"]
  });
  const results = [];
  try {
    for (let i = 0; i < runs; i++) {
      const result = await measureOnce(browser, url.replace(/\/$/, "") + "/index.html");
      results.push(result);
      console.log(`${label} run ${i + 1}: ${JSON.stringify(result)}`);
    }
  } finally {
    await browser.close();
  }
  const medians = Object.fromEntries(["ready", "fcp", "lcp", "dcl", "load", "requests", "kb"].map(key => [key, Math.round(median(results.map(r => r[key])))]));
  console.log(`${label} median of ${runs} runs (ms): ${JSON.stringify(medians)}`);
  if (budgetFile) {
    const budget = JSON.parse(require("fs").readFileSync(budgetFile, "utf8"));
    const over = [["ready", budget.readyMs], ["lcp", budget.lcpMs]].filter(([key, limit]) => !(medians[key] <= limit));
    for (const [key, limit] of over) console.error(`${label} median ${key} ${medians[key]} ms is over the budget of ${limit} ms (${budgetFile})`);
    if (over.length) process.exit(1);
    console.log(`${label} within the budget (${budgetFile}): ready <= ${budget.readyMs} ms, lcp <= ${budget.lcpMs} ms`);
  }
})().catch(error => {
  console.error(error);
  process.exit(1);
});
