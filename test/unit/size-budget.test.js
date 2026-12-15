// The startup download has a budget (#356). #324 and #343 cut it from 4.9 MB to 1.6 MB,
// and nothing else stops it from creeping back: this sums the gzipped size of the app
// shell (scripts/build-sw.js's shellList, what a first visit downloads and the service
// worker precaches) and fails when it is more than 1% over the figure in
// test/size-budget.json. It needs dist/ (`npm run bundle`). The breakdown it logs shows a
// reviewer where the bytes are.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const { shellList, backgroundList, root } = require("../../scripts/build-sw.js");

const budgetPath = path.join(root, "test", "size-budget.json");
const skip = fs.existsSync(path.join(root, "dist", "versions.json")) ? false : "dist/ is missing: run `npm run bundle`";
const TOLERANCE = 0.01;

const gzipped = file => zlib.gzipSync(fs.readFileSync(path.join(root, file))).length;
// Group by directory (and the WebMCP tools apart from the rest of src/)
const group = file => file.startsWith("src/webmcp/") ? "src/webmcp" : file.includes("/") ? file.split("/")[0] : "(root)";
const kb = bytes => (bytes / 1024).toFixed(1) + " KB";

test("the app shell stays within its size budget (#356)", { skip }, t => {
  const { shellGzipBytes } = JSON.parse(fs.readFileSync(budgetPath, "utf8"));
  assert.ok(Number.isInteger(shellGzipBytes) && shellGzipBytes > 0, "test/size-budget.json has no shellGzipBytes");

  const groups = new Map();
  let total = 0;
  for (const file of shellList()) {
    const size = gzipped(file);
    total += size;
    const entry = groups.get(group(file)) || { files: 0, bytes: 0 };
    entry.files++;
    entry.bytes += size;
    groups.set(group(file), entry);
  }
  for (const [name, { files, bytes }] of [...groups].sort((a, b) => b[1].bytes - a[1].bytes)) {
    t.diagnostic(name + ": " + files + " files, " + kb(bytes));
  }
  t.diagnostic("shell: " + kb(total) + " gzipped; budget " + kb(shellGzipBytes) + " (" + total + " bytes against " + shellGzipBytes + ")");
  if (total < shellGzipBytes * (1 - TOLERANCE)) {
    t.diagnostic("the shell is well under its budget: set shellGzipBytes in test/size-budget.json to " + total);
  }

  const limit = Math.round(shellGzipBytes * (1 + TOLERANCE));
  assert.ok(total <= limit, "the app shell is " + total + " bytes gzipped, more than 1% over its budget of " + shellGzipBytes +
    " (test/size-budget.json). Make it smaller, or raise the budget on purpose.");
});

// The rest of the app, fetched in the background after startup (#531), has a budget too: it
// doesn't slow startup, but it is downloaded by everyone who opens the app, views used or not.
test("the background list stays within its size budget (#531)", { skip }, t => {
  const { backgroundGzipBytes } = JSON.parse(fs.readFileSync(budgetPath, "utf8"));
  assert.ok(Number.isInteger(backgroundGzipBytes) && backgroundGzipBytes > 0, "test/size-budget.json has no backgroundGzipBytes");
  const total = backgroundList().reduce((sum, file) => sum + gzipped(file), 0);
  t.diagnostic("background: " + kb(total) + " gzipped; budget " + kb(backgroundGzipBytes));
  if (total < backgroundGzipBytes * (1 - TOLERANCE)) {
    t.diagnostic("the background list is well under its budget: set backgroundGzipBytes in test/size-budget.json to " + total);
  }
  const limit = Math.round(backgroundGzipBytes * (1 + TOLERANCE));
  assert.ok(total <= limit, "the background list is " + total + " bytes gzipped, more than 1% over its budget of " + backgroundGzipBytes +
    " (test/size-budget.json). Make it smaller, or raise the budget on purpose.");
});
