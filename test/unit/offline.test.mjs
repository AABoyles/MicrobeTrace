// @ts-check
// The menu bar's offline indicator (#531): the symbol and the words for each state. It shows the
// network until the cache holds the app, a white draughts king while it holds part of it, and a
// black one when every view opens offline.
import test from "node:test";
import assert from "node:assert";
import { describeOffline, ICONS } from "../../src/offline.js";

const status = (saved, extra = {}) => ({ saved, total: 200, failed: 0, done: false, newer: false, ...extra });

test("the symbols are the ones asked for", () => {
  assert.deepStrictEqual(ICONS, { network: "\u{1F5A7}", partial: "⛁", complete: "⛃" });
});

test("without a service worker, the app runs from the network and says it can't be saved", () => {
  const shown = describeOffline({ supported: false, fromCache: false, saveData: false, status: null });
  assert.strictEqual(shown.kind, "network");
  assert.strictEqual(shown.icon, ICONS.network);
  assert.match(shown.label, /^Loaded from the network\. .*can't be saved for offline use/);
});

test("before the worker answers: the network on a first visit, part saved when loaded from the cache", () => {
  const first = describeOffline({ supported: true, fromCache: false, saveData: false, status: null });
  assert.strictEqual(first.kind, "network");
  assert.match(first.label, /Saving MicrobeTrace Classic for offline use/);
  const later = describeOffline({ supported: true, fromCache: true, saveData: false, status: null });
  assert.strictEqual(later.kind, "partial");
  assert.strictEqual(later.icon, ICONS.partial);
  assert.match(later.label, /^Loaded from this browser's cache\./);
  assert.match(describeOffline({ supported: true, fromCache: true, saveData: true, status: null }).label, /data saver/);
});

test("while saving it counts the files; when all are saved, every view opens offline", () => {
  const partway = describeOffline({ supported: true, fromCache: false, saveData: false, status: status(120) });
  assert.strictEqual(partway.kind, "partial");
  assert.match(partway.label, /120 of 200 files/);
  const done = describeOffline({ supported: true, fromCache: false, saveData: false, status: status(200, { done: true }) });
  assert.strictEqual(done.kind, "complete");
  assert.strictEqual(done.icon, ICONS.complete);
  assert.match(done.label, /^Loaded from the network\. Saved for offline use: every view opens/);
  assert.strictEqual(describeOffline({ supported: true, fromCache: false, saveData: false, status: status(0) }).kind, "network");
});

test("it says why the rest isn't saved: failed fetches, data saver, or a new version waiting", () => {
  const failed = describeOffline({ supported: true, fromCache: true, saveData: false, status: status(190, { done: true, failed: 10 }) });
  assert.match(failed.label, /10 files couldn't be fetched; MicrobeTrace Classic will try again/);
  assert.match(describeOffline({ supported: true, fromCache: true, saveData: false, status: status(199, { done: true, failed: 1 }) }).label, /1 file couldn't/);
  assert.match(describeOffline({ supported: true, fromCache: true, saveData: true, status: status(80, { done: true }) }).label, /not saved while data saver is on/);
  assert.match(describeOffline({ supported: true, fromCache: true, saveData: false, status: status(80, { newer: true }) }).label, /new version is waiting/);
});

// Offline, the View menu marks the views it can't open (#532)
import { unavailableViews, VIEW_OFFLINE_TITLE } from "../../src/offline.js";

test("online every view can open; offline only those saved or loaded already", () => {
  const views = ["network", "table", "geo_map", "gantt"];
  const none = () => false;
  assert.deepStrictEqual(unavailableViews(views, { online: true, saved: null, loaded: none }), []);
  assert.deepStrictEqual(unavailableViews(views, { online: false, saved: null, loaded: none }), views);
  const saved = { network: true, table: false, geo_map: true, gantt: false };
  assert.deepStrictEqual(unavailableViews(views, { online: false, saved, loaded: none }), ["table", "gantt"]);
  // A view the page has loaded opens without the network, saved or not
  assert.deepStrictEqual(unavailableViews(views, { online: false, saved, loaded: view => view === "table" }), ["gantt"]);
  assert.match(VIEW_OFFLINE_TITLE, /^Not available offline: .*Connect to the internet to open it\.$/);
});
