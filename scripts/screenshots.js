#!/usr/bin/env node
// @ts-check
/* global document, MT, layout -- used inside the page, by page.evaluate and page.waitForFunction */
// Makes the screenshots the web app manifest lists (manifest.json), which Chrome shows in its richer
// install dialog: one wide (form_factor "wide") for desktops and one narrow (no form_factor) for
// phones. Each is the demo session, as the app opens it, with its nodes colored by transmission
// risk (on a phone without the color tables, which would cover the network). Run it again when
// the app's look changes.
//
//   node server.js                                   (or any server of the app)
//   node scripts/screenshots.js <baseUrl>
//
// e.g. node scripts/screenshots.js http://localhost:5000
// Needs Chromium: npx playwright install chromium, or PLAYWRIGHT_CHROMIUM_EXECUTABLE.
const path = require("path");
const fs = require("fs");
const { chromium } = require("@playwright/test");

const root = path.join(__dirname, "..");
// The sizes are the manifest's (a wide one at 16:10, a narrow one at 9:16 at a phone's density)
const SHOTS = [
  { file: "img/screenshot-wide.png", viewport: { width: 1280, height: 800 }, scale: 1, settings: {} },
  { file: "img/screenshot-narrow.png", viewport: { width: 360, height: 640 }, scale: 2,
    settings: { "link-color-table-show": false, "node-color-table-show": false } }
];

async function shoot(browser, url, { file, viewport, scale, settings }) {
  const context = await browser.newContext({ serviceWorkers: "block", viewport, deviceScaleFactor: scale, colorScheme: "light" });
  try {
    const page = await context.newPage();
    await page.goto(url);
    await page.waitForSelector("#data-files", { state: "attached" });
    const accept = page.locator("#acceptAgreement");
    await accept.waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
    if (await accept.isVisible()) {
      await accept.click();
      await page.locator("dialog#licenseAgreement").waitFor({ state: "hidden" });
    }
    await page.evaluate(() => MT.loadDemo());
    await page.waitForFunction(() => !layout.contentItems.some(i => i.componentType === "files") && layout.contentItems.length > 0, null, { timeout: 120000 });
    await page.waitForFunction(() => layout.contentItems.every(i => !i.ready), null, { timeout: 120000 });
    // The nodes colored by how each case was exposed, so the picture says what the app is for
    await page.evaluate(settings => {
      MT.settings.set("node-color-variable", "transmission risk");
      for (const [key, value] of Object.entries(settings)) MT.settings.set(key, value);
    }, settings);
    // What only a development server shows, and the toasts the load raised, aren't the app
    await page.evaluate(() => {
      for (const element of document.querySelectorAll("#development-version, .toast")) /** @type {HTMLElement} */ (element).hidden = true;
    });
    // (Let the network's layout settle)
    await page.waitForTimeout(5000);
    await page.screenshot({ path: path.join(root, file) });
    console.log(file + " written (" + viewport.width * scale + "x" + viewport.height * scale + ")");
  } finally {
    await context.close();
  }
}

(async () => {
  const [url] = process.argv.slice(2);
  if (!url) throw new Error("usage: node scripts/screenshots.js <baseUrl>");
  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
    args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"]
  });
  try {
    for (const shot of SHOTS) await shoot(browser, url.replace(/\/$/, "") + "/index.html", shot);
  } finally {
    await browser.close();
  }
  if (!fs.existsSync(path.join(root, "manifest.json"))) throw new Error("manifest.json is missing");
})().catch(error => {
  console.error(error);
  process.exit(1);
});
