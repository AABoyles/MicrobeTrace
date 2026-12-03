#!/usr/bin/env node
// @ts-check
// Builds the map's detailed geodata (#504) into geodata/: provinces and states worldwide, cities,
// rivers, lakes, roads, railways, and finer land, coasts and borders, from Natural Earth (public
// domain), simplified and cut into tiles for each zoom level. The map view loads the tiles it
// needs for what it shows (src/geodata.js). geodata/ is built, not committed, like dist/; the
// release archives carry it (.github/workflows/package.yml), so whoever deploys a release just
// unpacks it. Without it the map draws the outlines in data/ alone.
//
//   node scripts/build-geodata.js [--out geodata] [--source DIR] [--max-level N] [--force]
//   node scripts/build-geodata.js --base      (rewrites data/countries.json and data/states.json)
//
// The Natural Earth files are downloaded from the release named in NE_VERSION (GitHub's copy of
// the GeoJSON), checked against the SHA-256 recorded below, and kept in .cache/natural-earth/ so a
// second build needs no network. --source reads them from a folder instead. A build whose
// manifest already has this version is skipped unless --force is given.
//
// --base remakes the small outlines the map draws without geodata (and that MT.placeFinders
// places nodes by, src/loading.js) from Natural Earth's 1:50m countries and states, so their
// source is known (data/README.md). Their names are checked against the ones the app has always
// matched (OLD_COUNTRY_NAMES below are kept as aliases), so saved sessions place their nodes as before.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const T = require("./geodata-transforms.js");

const root = path.join(__dirname, "..");
// Shared with the page, so the tiles are where it looks for them
const scheme = require("../src/geodata.js");

const NE_VERSION = "v5.1.2";
const NE_URL = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/" + NE_VERSION + "/geojson/";
const ATTRIBUTION = "Made with Natural Earth. Free vector and raster map data @ naturalearthdata.com.";
// What each file must hash to (SHA-256): a download that doesn't is refused
const FILES = {
  ne_10m_admin_0_boundary_lines_land: "74d9c16229c095fde65943a9919e337682f044bcebccb120764f38edf3b70f4a",
  ne_10m_admin_1_states_provinces_lines: "1a1f30ccaaf4cc9c4bde34266f0b8cbb955d3a4cf254b756912255f2ec7c75b6",
  ne_10m_coastline: "6f75ae0e0de157b14946e2255eb1f5486d9a13819032e26d4610852d296788f6",
  ne_10m_lakes: "2d036f53dedec578001c5c30c2959ee7d4eebc1306900fa4367c49929ec8f2d9",
  ne_10m_land: "1ac90796408bc6ad6911d69448485d3c4dbf2190370080368a09976e1c9f7416",
  ne_10m_populated_places_simple: "fd3fa867a320cbd5c5b6bb5bc550afeec2939fb2cef688e508007282a55ac42f",
  ne_10m_railroads: "a0962d7866060ae3e24df255f6d662389ac9ba7e0df40cf329c2281190b861e6",
  ne_10m_rivers_lake_centerlines: "bb854a900ecbd3b408df46d5e16e3e0f974ba55993f9d8b5c26e855273c0905a",
  ne_10m_roads: "66a0c7b438e92fd124822cc5921cfa11042f48c294ade5e0f03f2c6640fd0248",
  ne_50m_admin_0_countries: "3e458fc036ad0a66411f2c1e6cac49c5d7bfb81cb1123bc513b22511a2b7fdeb",
  ne_50m_admin_1_states_provinces: "69a0e06e640b2d505858ae1cb63034e4677f3000b35a98e16312932b98c426b9",
};

// A feature's min_zoom is the web map zoom at which Natural Earth suggests showing it. A tile of
// level z is drawn at web zoom z + 2 to z + 3 (see TILE_PIXELS in src/geodata.js), so it holds
// what Natural Earth shows by then, and the deepest level holds everything.
const minZoom = p => {
  const v = p.min_zoom != null ? p.min_zoom : p.MIN_ZOOM;
  return typeof v === "number" && isFinite(v) ? v : 0;
};
const byZoom = (p, z, deepest) => z >= deepest || minZoom(p) <= z + 3;
const none = () => ({});

// The layers: where each comes from, the levels it has (from, to), which features each level
// holds and which properties a tile keeps (src/geodata.js's LAYERS says which it may)
const LAYERS = [
  { name: "land", file: "ne_10m_land", kind: "polygon", levels: [2, 6], keep: (p, z, d) => p.featurecla !== "Null island" && byZoom(p, z, d), properties: none },
  { name: "lakes", file: "ne_10m_lakes", kind: "polygon", levels: [2, 6], keep: byZoom, properties: none },
  { name: "coastline", file: "ne_10m_coastline", kind: "line", levels: [2, 6], keep: byZoom, properties: none },
  { name: "borders", file: "ne_10m_admin_0_boundary_lines_land", kind: "line", levels: [2, 6], keep: byZoom, properties: none },
  { name: "admin1", file: "ne_10m_admin_1_states_provinces_lines", kind: "line", levels: [2, 6], keep: byZoom, properties: none },
  { name: "rivers", file: "ne_10m_rivers_lake_centerlines", kind: "line", levels: [0, 6], keep: byZoom,
    // (scalerank: 0 for the greatest rivers, up to 10 or so; drawn wider the lower it is)
    properties: p => ({ rank: Math.min(3, Math.max(1, Math.round((p.scalerank || 0) / 3))) }) },
  { name: "roads", file: "ne_10m_roads", kind: "line", levels: [3, 6],
    // The highways, not every road, and no ferries
    keep: (p, z, d) => p.featurecla === "Road" && ["Major Highway", "Secondary Highway", "Beltway", "Bypass"].includes(p.type) && byZoom(p, z, d),
    properties: p => ({ rank: p.type === "Major Highway" ? 1 : 2 }) },
  { name: "railways", file: "ne_10m_railroads", kind: "line", levels: [3, 6],
    // No min_zoom here: scalerank (4 to 10) stands in for it
    keep: (p, z, d) => p.featurecla === "Railroad" && (z >= d || (p.scalerank || 0) <= z + 4), properties: none },
  { name: "cities", file: "ne_10m_populated_places_simple", kind: "point", levels: [0, 6],
    // (one zoom fewer than the lines: a name takes more room than a line)
    keep: (p, z, d) => z >= d || minZoom(p) <= z + 2,
    properties: p => ({ name: String(p.name || ""), rank: p.scalerank || 0, population: p.pop_max || 0 }) },
];

function args(argv) {
  const out = { out: path.join(root, "geodata"), source: null, maxLevel: Infinity, force: false, base: false, layers: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--out") out.out = path.resolve(argv[++i]);
    else if (a === "--source") out.source = path.resolve(argv[++i]);
    else if (a === "--max-level") out.maxLevel = Number(argv[++i]);
    else if (a === "--layers") out.layers = argv[++i].split(",");
    else if (a === "--force") out.force = true;
    else if (a === "--base") out.base = true;
    else throw new Error("Unknown option " + a);
  }
  return out;
}

// The version of the built tiles: Natural Earth's, and a hash of the code that cuts them, so a
// change to either is a new folder and no browser keeps an old tile under a new manifest
function buildVersion() {
  const hash = crypto.createHash("sha256");
  for (const file of ["scripts/build-geodata.js", "scripts/geodata-transforms.js", "src/geodata.js"]) hash.update(fs.readFileSync(path.join(root, file)));
  return "ne-" + NE_VERSION.replace(/^v/, "") + "-" + hash.digest("hex").slice(0, 10);
}

const sha256 = buffer => crypto.createHash("sha256").update(buffer).digest("hex");

// A Natural Earth file, from --source, the cache or the network, checked against its hash
async function source(name, options) {
  const expected = FILES[name];
  if (!expected) throw new Error("No hash recorded for " + name);
  const file = name + ".geojson";
  const cached = path.join(options.source || path.join(root, ".cache/natural-earth", NE_VERSION), file);
  let buffer = fs.existsSync(cached) ? fs.readFileSync(cached) : null;
  if (!buffer) {
    if (options.source) throw new Error(cached + " is missing");
    console.log("Downloading " + NE_URL + file);
    const response = await fetch(NE_URL + file);
    if (!response.ok) throw new Error("Could not download " + file + " (HTTP " + response.status + ")");
    buffer = Buffer.from(await response.arrayBuffer());
    if (sha256(buffer) !== expected) throw new Error(file + " doesn't match its recorded SHA-256: refusing it");
    fs.mkdirSync(path.dirname(cached), { recursive: true });
    fs.writeFileSync(cached, buffer);
  }
  if (sha256(buffer) !== expected) throw new Error(cached + " doesn't match its recorded SHA-256");
  return JSON.parse(buffer.toString("utf8"));
}

const tileScheme = { tileBounds: scheme.tileBounds, tileSize: scheme.tileSize, columns: scheme.columns, tilePixels: scheme.TILE_PIXELS };

// Cuts one layer into its tiles and writes them; returns the manifest's entry and the sizes
function buildLayer(layer, collection, dir, maxLevel) {
  const [from, to] = [layer.levels[0], Math.min(layer.levels[1], maxLevel)];
  const levels = {}, sizes = {};
  for (let z = from; z <= to; z++) {
    const features = collection.features
      .filter(f => f && f.geometry && layer.keep(f.properties || {}, z, to))
      .map(f => ({ geometry: f.geometry, properties: layer.properties(f.properties || {}) }));
    const tiles = T.tileLevel(features, layer.kind, z, tileScheme);
    let bytes = 0;
    for (const [index, list] of tiles) {
      const x = index % scheme.columns(z), y = Math.floor(index / scheme.columns(z));
      const file = path.join(dir, layer.name, String(z), String(x), y + ".json");
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const text = JSON.stringify({ type: "FeatureCollection", features: list });
      fs.writeFileSync(file, text);
      bytes += text.length;
    }
    levels[z] = scheme.encodeBits(tiles.keys(), scheme.columns(z) * scheme.rows(z));
    sizes[z] = { tiles: tiles.size, bytes };
  }
  return { entry: { levels }, sizes };
}

async function buildTiles(options) {
  const version = buildVersion();
  const manifestFile = path.join(options.out, "manifest.json");
  try {
    const current = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
    if (!options.force && current.version === version && fs.existsSync(path.join(options.out, version))) {
      console.log("geodata/ is already built (" + version + "). --force builds it again.");
      return;
    }
  } catch { /* none yet */ }
  const dir = path.join(options.out, version);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const manifest = { format: 1, version, source: "Natural Earth " + NE_VERSION + " (public domain), https://www.naturalearthdata.com/", attribution: ATTRIBUTION, layers: {} };
  const report = [];
  for (const layer of LAYERS) {
    if (options.layers && !options.layers.includes(layer.name)) continue;
    const started = Date.now();
    const collection = await source(layer.file, options);
    const { entry, sizes } = buildLayer(layer, collection, dir, options.maxLevel);
    manifest.layers[layer.name] = entry;
    Object.entries(sizes).forEach(([z, s]) => report.push([layer.name, z, s.tiles, s.bytes]));
    console.log(layer.name + ": " + ((Date.now() - started) / 1000).toFixed(1) + " s");
  }
  // The manifest last, so a build that fails part way leaves the old one (or none) in charge
  fs.writeFileSync(manifestFile, JSON.stringify(manifest));
  // Older builds' folders go
  for (const entry of fs.readdirSync(options.out, { withFileTypes: true })) {
    if (entry.isDirectory() && entry.name !== version) fs.rmSync(path.join(options.out, entry.name), { recursive: true, force: true });
  }
  const mb = n => (n / 1e6).toFixed(1) + " MB";
  console.log("\nlayer      level  tiles      size");
  report.forEach(([name, z, tiles, bytes]) => console.log(name.padEnd(10) + String(z).padStart(6) + String(tiles).padStart(7) + mb(bytes).padStart(10)));
  const byLayer = {};
  report.forEach(([name, , , bytes]) => byLayer[name] = (byLayer[name] || 0) + bytes);
  Object.entries(byLayer).forEach(([name, bytes]) => console.log(name.padEnd(10) + "   all" + mb(bytes).padStart(17)));
  console.log("total" + mb(report.reduce((sum, r) => sum + r[3], 0)).padStart(28) + " in " + report.reduce((sum, r) => sum + r[2], 0) + " tiles");
}

// The base layer ---------------------------------------------------------------------------

// Names data/countries.json used before #504 that Natural Earth spells otherwise, or doesn't
// name at all, by the name they now go under. They stay aliases, so a node with the old
// spelling is placed as before.
const OLD_COUNTRY_NAMES = {
  "Guinea-Bissau": ["Guinea Bissau"],
  "North Macedonia": ["Macedonia"],
  "eSwatini": ["Swaziland"],
  "Palestine": ["West Bank"],
};
// Natural Earth counts French Guiana as part of France; the map always had it apart
const SPLITS = [{ from: "FRA", name: "French Guiana", id: "GUF", box: [[-55, 1.5], [-51, 6.5]], label: [-53.2, 3.9] }];

const base = { tolerance: 0.01, decimals: 3 };
const baseCountry = { tolerance: 0.04, decimals: 2 };
function smallGeometry(geometry, { tolerance, decimals } = base) {
  const polygons = T.partsOf(geometry, "polygon").map(polygon => {
    const outer = polygon[0] && T.simplify(polygon[0], tolerance);
    if (!outer || outer.length < 4) return null;
    const [first, ...holes] = [outer, ...polygon.slice(1).map(h => T.simplify(h, tolerance))].map(ring => T.roundLine(ring, decimals));
    return first.length >= 4 ? T.wind([first, ...holes.filter(ring => ring.length >= 4)]) : null;
  }).filter(Boolean);
  // A place too small to survive (a reef, a few islets) is kept as it came, so it can still be shaded
  if (!polygons.length && tolerance > 0) return smallGeometry(geometry, { tolerance: 0, decimals: 5 });
  return polygons.length === 1 ? { type: "Polygon", coordinates: polygons[0] } : { type: "MultiPolygon", coordinates: polygons };
}
const round = (v, d = 5) => Math.round(v * 10 ** d) / 10 ** d;

function baseCountries(collection) {
  const features = [];
  for (const f of collection.features) {
    const p = f.properties;
    const id = p.ISO_A3 && p.ISO_A3 !== "-99" ? p.ISO_A3 : p.ADM0_A3;
    let geometry = f.geometry;
    for (const split of SPLITS.filter(s => s.from === id)) {
      // The polygons inside the box become their own country
      const inBox = polygon => polygon[0].every(([x, y]) => x >= split.box[0][0] && x <= split.box[1][0] && y >= split.box[0][1] && y <= split.box[1][1]);
      const polygons = T.partsOf(geometry, "polygon");
      geometry = { type: "MultiPolygon", coordinates: polygons.filter(q => !inBox(q)) };
      features.push({ type: "Feature", id: split.id, properties: { name: split.name, aliases: [], _lat: split.label[1], _lon: split.label[0] },
        geometry: smallGeometry({ type: "MultiPolygon", coordinates: polygons.filter(inBox) }, baseCountry) });
    }
    const name = p.ADMIN;
    const aliases = [...new Set([p.NAME, p.NAME_LONG, p.BRK_NAME, ...(OLD_COUNTRY_NAMES[p.NAME] || [])])].filter(a => a && a !== name);
    features.push({ type: "Feature", id, properties: { name, aliases, _lat: round(p.LABEL_Y), _lon: round(p.LABEL_X) }, geometry: smallGeometry(geometry, baseCountry) });
  }
  // An alias that is another country's name, or two countries', would place nodes in the wrong one
  const count = new Map();
  features.forEach(f => [f.properties.name, ...f.properties.aliases].forEach(n => count.set(n, (count.get(n) || 0) + 1)));
  features.forEach(f => f.properties.aliases = f.properties.aliases.filter(a => count.get(a) === 1));
  features.sort((a, b) => a.properties.name.localeCompare(b.properties.name));
  return { type: "FeatureCollection", features };
}

function baseStates(admin1, countries) {
  const features = admin1.features.filter(f => f.properties.adm0_a3 === "USA").map(f => ({
    type: "Feature",
    properties: { name: f.properties.name, usps: f.properties.postal, _lat: round(f.properties.latitude), _lon: round(f.properties.longitude) },
    geometry: smallGeometry(f.geometry),
  }));
  // Natural Earth has Puerto Rico as a country, not a state; the map always had it among the states
  const pr = countries.features.find(f => f.properties.ADM0_A3 === "PRI");
  if (pr) features.push({ type: "Feature", properties: { name: "Puerto Rico", usps: "PR", _lat: round(pr.properties.LABEL_Y), _lon: round(pr.properties.LABEL_X) }, geometry: smallGeometry(pr.geometry) });
  features.sort((a, b) => a.properties.name.localeCompare(b.properties.name));
  return { type: "FeatureCollection", features };
}

async function buildBase(options) {
  const countries = await source("ne_50m_admin_0_countries", options);
  const admin1 = await source("ne_50m_admin_1_states_provinces", options);
  const write = (file, data) => {
    const text = JSON.stringify(data);
    fs.writeFileSync(path.join(root, "data", file), text);
    console.log("data/" + file + ": " + data.features.length + " features, " + (text.length / 1e3).toFixed(0) + " kB");
  };
  write("countries.json", baseCountries(countries));
  write("states.json", baseStates(admin1, countries));
}

// The manifest of a folder with no detailed data: the page asks for geodata/manifest.json, and a
// missing file would be an error in its console (and fail the E2E tests), so `npm start`, the tests
// and scripts/build-site.js write this one when there is none. The map reads it as "not installed"
// and says so. Never replaces a real manifest.
function writePlaceholder(dir = path.join(root, "geodata")) {
  const file = path.join(dir, "manifest.json");
  if (fs.existsSync(file)) return false;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ format: 1, layers: null, note: "No detailed map data was built here: run node scripts/build-geodata.js (#504)." }) + "\n");
  return true;
}

async function main() {
  const options = args(process.argv.slice(2));
  if (options.base) await buildBase(options);
  else await buildTiles(options);
}

if (require.main === module) {
  main().catch(error => {
    console.error(error.message);
    process.exit(1);
  });
}

module.exports = { writePlaceholder, LAYERS, FILES, NE_VERSION, ATTRIBUTION, OLD_COUNTRY_NAMES, buildLayer, baseCountries, baseStates, buildVersion, sha256 };
