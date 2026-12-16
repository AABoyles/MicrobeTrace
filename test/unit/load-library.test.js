// MT.loadLibrary (src/export.js, #324, #355): a lazy bundle is fetched by the name that
// dist/bundles.json gives it, since each name holds a hash of the bundle's content. The
// manifest is read once, and a failed read is tried again. The script loader is stubbed, so
// the names are what is checked.
const test = require("node:test");
const assert = require("node:assert");
const { loadApp } = require("../golden/harness.js");

const manifest = {
  primary: { js: "bundle.primary.1111111111.js", css: "bundle.primary.2222222222.css" },
  sankey: { js: "bundle.sankey.3333333333.js" },
  xlsx: { js: "bundle.xlsx.5555555555.js" }
};

// A fetch that answers the manifest (or fails the first time, when asked), and records the URLs
function stubFetch(options = {}) {
  const requested = [];
  let failures = options.failures || 0;
  globalThis.fetch = async url => {
    requested.push(url);
    if (failures > 0) {
      failures--;
      return { ok: false, status: 404 };
    }
    return { ok: true, json: async () => manifest };
  };
  return requested;
}

function appWithStubs() {
  const { MT } = loadApp();
  const scripts = [];
  MT.loadScript = src => { scripts.push(src); return Promise.resolve(); };
  return { MT, scripts };
}

test("a library is loaded from the file the manifest names", async t => {
  const realFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = realFetch; });
  const requested = stubFetch();
  const { MT, scripts } = appWithStubs();

  await MT.loadLibrary("sankey");
  await MT.loadLibrary("xlsx");
  await MT.loadLibrary("sankey");

  assert.deepStrictEqual(scripts, ["dist/bundle.sankey.3333333333.js", "dist/bundle.xlsx.5555555555.js", "dist/bundle.sankey.3333333333.js"]);
  assert.deepStrictEqual(requested, ["dist/bundles.json"], "the manifest is read once");
  for (const src of scripts) assert.doesNotMatch(src, /bundle\.[a-z]+\.js$/, src + " is a plain name");
});

test("an unknown library is refused, and the manifest is not read for it", async t => {
  const realFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = realFetch; });
  const requested = stubFetch();
  const { MT, scripts } = appWithStubs();
  await assert.rejects(MT.loadLibrary("nope"), /There is no library bundle named nope/);
  assert.deepStrictEqual(requested, []);
  assert.deepStrictEqual(scripts, []);
});

test("a manifest that cannot be read is tried again on the next request", async t => {
  const realFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = realFetch; });
  const requested = stubFetch({ failures: 1 });
  const { MT, scripts } = appWithStubs();
  await assert.rejects(MT.loadLibrary("xlsx"), /Could not load dist\/bundles\.json/);
  await MT.loadLibrary("xlsx");
  assert.deepStrictEqual(requested, ["dist/bundles.json", "dist/bundles.json"]);
  assert.deepStrictEqual(scripts, ["dist/bundle.xlsx.5555555555.js"]);
});
