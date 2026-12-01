// THIRD_PARTY_NOTICES.md (#439) must name the files that ship and the versions that are installed.
// It had drifted: it named vendor/*.min.js files that are now .mjs, and three versions were
// behind the lockfile. Versions are compared with package-lock.json (what npm ci installs, and
// what dist/versions.json records), and the vendor/ file names with what the build writes.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..", "..");
const notices = fs.readFileSync(path.join(root, "THIRD_PARTY_NOTICES.md"), "utf8");
const lock = require(path.join(root, "package-lock.json")).packages;
const versionsPath = path.join(root, "dist", "versions.json");
const skipBuilt = fs.existsSync(versionsPath) ? false : "dist/ is missing: run `npm run bundle`";

// The libraries the tables name by a display name, and the package each one is
const DISPLAY = {
  "Bootstrap Icons": "bootstrap-icons", "Bootstrap": "bootstrap", "Popper": "@popperjs/core",
  "golden-layout": "golden-layout", "tom-select": "tom-select", "PapaParse": "papaparse", "JSZip": "jszip",
  "SheetJS": "@e965/xlsx", "D3": "d3", "Tabulator": "tabulator-tables", "d3-symbol-extra": "d3-symbol-extra",
  "d3-sankey": "d3-sankey", "TidyTree": "tidytree", "html5sortable": "html5sortable",
  "alignment-viewer": "alignment-viewer", "bioseq": "bioseq", "Patristic": "patristic",
  "bx-distance-models": "bx-distance-models", "@cosmos.gl/graph": "@cosmos.gl/graph"
};

// Every table row that has a version cell, as { name, version, row }; nested copies are left out
function rows() {
  const found = [];
  for (const line of notices.split("\n")) {
    if (!line.startsWith("| ")) continue;
    const cells = line.split(" | ").map(cell => cell.replace(/^\| /, "").replace(/ \|$/, "").trim());
    const at = cells.findIndex(cell => /^\d+\.\d+\.\d+$/.test(cell));
    if (at < 0) continue;
    const label = cells.slice(0, at).join(" ").replace(/`/g, "");
    if (/\(nested in /.test(label)) continue;
    const first = cells[0].replace(/`/g, "").split(" ")[0];
    const display = Object.keys(DISPLAY).sort((a, b) => b.length - a.length)
      .find(key => cells[0].startsWith(key) || cells.slice(0, at).some(cell => cell.startsWith(key)));
    const name = ("node_modules/" + first) in lock ? first : DISPLAY[display];
    found.push({ name, version: cells[at], row: line });
  }
  return found;
}

test("every version in THIRD_PARTY_NOTICES.md is the one package-lock.json installs", () => {
  const all = rows();
  assert.ok(all.length > 80, "found only " + all.length + " rows with a version");
  for (const { name, version, row } of all) {
    assert.ok(name, "no package for the row: " + row);
    const entry = lock["node_modules/" + name];
    assert.ok(entry, name + " is in THIRD_PARTY_NOTICES.md but not in package-lock.json");
    assert.strictEqual(version, entry.version, name + " is " + entry.version + " in package-lock.json, not " + version + " as THIRD_PARTY_NOTICES.md says");
  }
});

test("every library in dist/versions.json has a row in THIRD_PARTY_NOTICES.md", { skip: skipBuilt }, () => {
  const named = new Set(rows().map(row => row.name));
  const { packages } = require(versionsPath);
  for (const name of Object.keys(packages)) {
    assert.ok(named.has(name), name + " ships (dist/versions.json) but has no row in THIRD_PARTY_NOTICES.md");
  }
});

test("the vendor/ files the notices name are the ones the build writes", { skip: skipBuilt }, () => {
  const named = new Set([...notices.matchAll(/`vendor\/([\w.-]+)`/g)].map(m => m[1]));
  const shipped = new Set(fs.readdirSync(path.join(root, "vendor")));
  for (const file of named) assert.ok(shipped.has(file), "vendor/" + file + " is named in THIRD_PARTY_NOTICES.md but not built");
  for (const file of shipped) assert.ok(named.has(file), "vendor/" + file + " is built but not named in THIRD_PARTY_NOTICES.md");
});

test("every JavaScript file in dist/ and vendor/ ends with a copyright notice (#439)", { skip: skipBuilt }, () => {
  const files = [
    ...fs.readdirSync(path.join(root, "dist")).filter(f => /^bundle\..*\.js$/.test(f)).map(f => "dist/" + f),
    ...fs.readdirSync(path.join(root, "vendor")).filter(f => /\.m?js$/.test(f)).map(f => "vendor/" + f)
  ];
  assert.ok(files.length >= 13);
  for (const file of files) {
    const text = fs.readFileSync(path.join(root, file), "utf8");
    assert.ok(text.includes("/*! Third-party notices") && /copyright/i.test(text.slice(text.lastIndexOf("/*! Third-party notices"))), file + " has no copyright notice");
  }
});
