#!/usr/bin/env node
// @ts-check
// Builds the map's detailed geodata (#504) into geodata/: provinces and states worldwide, cities,
// rivers, lakes, roads, railways, and finer land, coasts and borders, from Natural Earth (public
// domain), with more cities from GeoNames (CC BY 4.0), simplified and cut into tiles for each
// zoom level. The map view loads the tiles it
// needs for what it shows (src/geodata.js). geodata/ is built, not committed, like dist/; the
// release archives carry it (.github/workflows/package.yml), so whoever deploys a release just
// unpacks it. Without it the map draws the outlines in data/ alone.
//
//   node scripts/build-geodata.js [--out geodata] [--source DIR] [--max-level N] [--force]
//   node scripts/build-geodata.js --base      (rewrites data/countries.json, states.json, labels.json, counties.csv, zipcodes.csv,
//                                               cities.csv, districts.json and districts/)
//
// The Natural Earth files are downloaded from the release named in NE_VERSION (GitHub's copy of
// the GeoJSON), checked against the SHA-256 recorded below, and kept in .cache/natural-earth/ so a
// second build needs no network. --source reads them from a folder instead. GeoNames publishes
// its cities anew every day, with no versions to pin, so the build reads a dated copy kept as an
// asset of one of this repository's releases (GEONAMES), checked and cached the same way. A build whose
// manifest already has this version is skipped unless --force is given.
//
// --base remakes the small outlines the map draws without geodata (and that MT.placeFinders
// places nodes by, src/loading.js) from Natural Earth's 1:50m countries and states, and the points
// of the US counties and ZIP codes from the Census Bureau's gazetteer (CENSUS), and the cities
// nodes are placed by name from the GeoNames snapshot (#520), so their source is known (data/README.md). Their names are checked against the ones the app has always
// matched (OLD_COUNTRY_NAMES below are kept as aliases), so saved sessions place their nodes as before.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const zlib = require("zlib");
const T = require("./geodata-transforms.js");
const { readZip } = require("./read-zip.js");
const { admin1Finder, districtRows, districtsCSV } = require("./districts.js");

const root = path.join(__dirname, "..");
// Shared with the page, so the tiles are where it looks for them
const scheme = require("../src/geodata.js");

const NE_VERSION = "v5.1.2";
const NE_URL = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/" + NE_VERSION + "/geojson/";
const ATTRIBUTION = "Made with Natural Earth. Free vector and raster map data @ naturalearthdata.com. Cities from GeoNames (geonames.org), CC BY 4.0.";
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
  // For the names of the provinces and seas (#523)
  ne_10m_admin_1_states_provinces: "22d0e3ad85eb3e27f17cabf8ba2d50e554fbc27a87796ff891d958185da62fb5",
  ne_10m_geography_marine_polys: "53f865e8ffa966cdd402145c82c5cd14ee7ce974cd0eb9a3f59f03a4cfd2d66c",
  // Airports, ports (#524) and built-up areas (#526)
  ne_10m_airports: "28892a892f670f1cf654c62253c6169fdc2504b92c956addb4ac8224f50cebe0",
  ne_10m_ports: "c5a5028f5187a5e1b9fe7f0fab99804a8be7482099a2365d404fb7e9dd6b5457",
  ne_10m_urban_areas: "5136ffd816a9b28c0f295e6797b4c03eaa421be80d78b90f542db4a932dd4497",
};
// GeoNames' cities of 15,000 people or more (or seats of government), as its cities15000.zip
// held them on the date given: the cities15000.txt inside, gzipped (gzip -9n), kept as a release
// asset because GeoNames keeps no old versions to download. With them, the names of the states
// and provinces their admin1 codes refer to (admin1CodesASCII.txt), kept the same way (#520).
const GEONAMES_RELEASE = "https://github.com/AABoyles/MicrobeTrace/releases/download/data-geonames-2026-12-13/";
const GEONAMES = {
  date: "2026-12-13",
  url: GEONAMES_RELEASE + "cities15000-2026-12-13.txt.gz",
  file: "cities15000-2026-12-13.txt.gz",
  sha256: "96dfd01b067345de4f772123d35e3e22d9650af7734c37d2a038012e39652d0f",
  admin1: {
    date: "2026-12-14",
    url: GEONAMES_RELEASE + "admin1CodesASCII-2026-12-14.txt.gz",
    file: "admin1CodesASCII-2026-12-14.txt.gz",
    sha256: "b98d7cc76191fe600ade0dd59a591fc9271f419b3927444583f89102b8751672",
  },
  // The postal codes of 125 countries (#521): GeoNames' allCountries.zip of its postal code
  // export, kept as it came (it is a zip already)
  postcodes: {
    date: "2026-12-14",
    url: GEONAMES_RELEASE + "postalcodes-allCountries-2026-12-14.zip",
    file: "postalcodes-allCountries-2026-12-14.zip",
    sha256: "c39383c29bf3ccdb2f7de771341e82fdf04784ca964a35ad1f09d0a2924b4182",
  },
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
// Airports and ports have no min_zoom, only a scalerank (2 for the greatest airports, up to 9):
// the world view (level 0) has ranks 2 to 4, and each level one rank more (#524)
const byRank = (p, z, deepest) => z >= deepest || (p.scalerank || 0) <= z + 4;

// The US Census Bureau's gazetteer files the base layer's counties and ZIP codes are made from
// (public domain), from the 2025 vintage, each pinned by its SHA-256 like Natural Earth's. They
// give each county and ZIP Code Tabulation Area a point inside it.
const CENSUS = {
  counties: { url: "https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2025_Gazetteer/2025_Gaz_counties_national.zip", sha256: "4c90d0f805779923b5958ab13d0c1e9b99fe4932b786bfcf75dd739bb2dcb4ea" },
  zipcodes: { url: "https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2025_Gazetteer/2025_Gaz_zcta_national.zip", sha256: "51516a4283bab5cd2376eec75609ddc4b363a18297e8adeeaac7b03cf7c84dbe" },
  // The US Census Bureau's state population estimates (Vintage 2025), which --base writes into
  // data/states.json as each state's population (#525). Like the Natural Earth files, the download
  // is checked against this SHA-256 and kept in .cache/census/. Census Bureau data products are works of
  // the US federal government, which 17 U.S.C. 105 puts in the public domain; the Bureau's data terms
  // of service (https://www.census.gov/data/developers/about/terms-of-service.html) are the page to
  // check; it states no licence in text a script could read, so the notice is in THIRD_PARTY_NOTICES.md.
  states: { url: "https://www2.census.gov/programs-surveys/popest/datasets/2020-2025/state/totals/NST-EST2025-ALLDATA.csv", sha256: "92188e29cb0a67dcf95afa7d6c47359409782f086478b70ea4128eb70e223ca9", column: "POPESTIMATE2025", year: 2025 },
};

// The layers: where each comes from, the levels it has (from, to), which features each level
// holds and which properties a tile keeps (src/geodata.js's LAYERS says which it may)
const LAYERS = [
  { name: "land", file: "ne_10m_land", kind: "polygon", levels: [2, 6], keep: (p, z, d) => p.featurecla !== "Null island" && byZoom(p, z, d), properties: none },
  // Built-up areas (#526), from MODIS imagery of 2002 to 2003: where people live, faintly
  { name: "urban", file: "ne_10m_urban_areas", kind: "polygon", levels: [2, 6], keep: byZoom, properties: none },
  { name: "lakes", file: "ne_10m_lakes", kind: "polygon", levels: [2, 6], keep: byZoom, properties: none },
  { name: "coastline", file: "ne_10m_coastline", kind: "line", levels: [2, 6], keep: byZoom, properties: none },
  { name: "borders", file: "ne_10m_admin_0_boundary_lines_land", kind: "line", levels: [2, 6], keep: byZoom, properties: none },
  { name: "admin1", file: "ne_10m_admin_1_states_provinces_lines", kind: "line", levels: [2, 6], keep: byZoom, properties: none },
  { name: "rivers", file: "ne_10m_rivers_lake_centerlines", kind: "line", levels: [0, 6], keep: byZoom,
    // (scalerank: 0 for the greatest rivers, up to 10 or so; drawn wider the lower it is)
    properties: p => ({ rank: Math.min(3, Math.max(1, Math.round((p.scalerank || 0) / 3))) }) },
  { name: "roads", file: "ne_10m_roads", kind: "line", levels: [0, 6],
    // The highways, not every road, and no ferries. Zoomed out (below level 3) only the major
    // highways Natural Earth shows soonest, so the whole world's network is there, if coarse.
    keep: (p, z, d) => p.featurecla === "Road" && (z >= 3 ? ["Major Highway", "Secondary Highway", "Beltway", "Bypass"] : ["Major Highway"]).includes(p.type) && byZoom(p, z, d),
    properties: p => ({ rank: p.type === "Major Highway" ? 1 : 2 }) },
  { name: "railways", file: "ne_10m_railroads", kind: "line", levels: [3, 6],
    // No min_zoom here: scalerank (4 to 10) stands in for it
    keep: (p, z, d) => p.featurecla === "Railroad" && (z >= d || (p.scalerank || 0) <= z + 4), properties: none },
  // Natural Earth's cities and GeoNames' others (citySources, below)
  { name: "cities", file: "ne_10m_populated_places_simple", read: citySources, kind: "point", levels: [0, 6],
    // (one zoom fewer than the lines: a name takes more room than a line)
    keep: (p, z, d) => z >= d || minZoom(p) <= z + 2,
    properties: p => ({ name: String(p.name || ""), rank: p.scalerank || 0, population: p.pop_max || 0 }) },
  // Airports, by their IATA code where they have one, and ports (#524)
  { name: "airports", file: "ne_10m_airports", kind: "point", levels: [0, 4], keep: byRank,
    properties: p => ({ name: String(p.name || ""), code: String(p.iata_code || "").trim(), rank: p.scalerank || 0 }) },
  { name: "ports", file: "ne_10m_ports", kind: "point", levels: [0, 4], keep: byRank,
    properties: p => ({ name: String(p.name || ""), rank: p.scalerank || 0 }) },
];

// GeoNames ---------------------------------------------------------------------------------

// The GeoNames feature codes left out: parts of a city (a neighbourhood would crowd the city's
// own name), and places historical, abandoned or destroyed
const GEONAMES_SKIP = new Set(["PPLX", "PPLH", "PPLQ", "PPLW", "PPLCH"]);

// The places in GeoNames' cities file (tab-separated, its columns as its readme gives them) as
// Points, with what merging and drawing them needs
function geonamesCities(text) {
  const features = [];
  for (const line of text.split("\n")) {
    const c = line.split("\t");
    if (c.length < 15 || GEONAMES_SKIP.has(c[7])) continue;
    const lat = Number(c[4]), lon = Number(c[5]), population = Number(c[14]) || 0;
    if (!c[1] || !isFinite(lat) || !isFinite(lon)) continue;
    const names = [c[1], c[2], ...c[3].split(",")].filter(Boolean);
    features.push({ type: "Feature", properties: { name: c[1], names, population }, geometry: { type: "Point", coordinates: [lon, lat] } });
  }
  return features;
}

// A name as two sources may both spell it: no accents, case, spaces or punctuation
const plainName = name => String(name || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
// The distance between two [lon, lat] points, in kilometres
function km(a, b) {
  const r = Math.PI / 180, dLat = (b[1] - a[1]) * r, dLon = (b[0] - a[0]) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(dLon / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
}

// Natural Earth's cities, and those of GeoNames' that it doesn't have. A GeoNames place is the
// same as a Natural Earth city within 30 km that goes by any of its names, or as any within 3 km
// (Bombay and Mumbai). Natural Earth ranks its cities and says when to show each; a GeoNames
// place gets both from its population, after Natural Earth's own: shown from level 3 at a million
// people, level 4 at 250,000, level 5 at 100,000 and the deepest level below that, and named
// after Natural Earth's cities where they crowd each other.
function mergeCities(naturalEarth, geonames) {
  const cell = ([lon, lat]) => Math.floor(lon) + "," + Math.floor(lat);
  const near = new Map();
  for (const f of naturalEarth) {
    if (!f || !f.geometry || f.geometry.type !== "Point") continue;
    const [lon, lat] = f.geometry.coordinates;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const key = cell([lon + dx, lat + dy]);
      if (!near.has(key)) near.set(key, []);
      near.get(key).push({ at: f.geometry.coordinates, names: [f.properties.name, f.properties.nameascii].map(plainName) });
    }
  }
  const extra = geonames.filter(g => {
    const at = g.geometry.coordinates, names = new Set(g.properties.names.map(plainName));
    return !(near.get(cell(at)) || []).some(n => {
      const d = km(at, n.at);
      return d < 3 || (d < 30 && n.names.some(name => name && names.has(name)));
    });
  }).map(g => {
    const pop = g.properties.population;
    const [minZoom, rank] = pop >= 1e6 ? [5, 6] : pop >= 2.5e5 ? [6, 8] : pop >= 1e5 ? [7, 9] : [9, 10];
    return { type: "Feature", geometry: g.geometry,
      properties: { name: g.properties.name, scalerank: rank, min_zoom: minZoom, pop_max: pop } };
  });
  return { type: "FeatureCollection", features: naturalEarth.concat(extra) };
}

// A GeoNames file of the snapshot, as text
async function geonames(file, options) {
  const buffer = await download(file.url, file.file, file.sha256, options.source || path.join(root, ".cache/geonames"), options);
  return zlib.gunzipSync(buffer).toString("utf8");
}

async function citySources(options) {
  const naturalEarth = await source("ne_10m_populated_places_simple", options);
  const text = await geonames(GEONAMES, options);
  const merged = mergeCities(naturalEarth.features, geonamesCities(text));
  console.log("cities: " + naturalEarth.features.length + " from Natural Earth, " + (merged.features.length - naturalEarth.features.length) + " more from GeoNames");
  return merged;
}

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
  const buffer = await download(NE_URL + file, file, expected, options.source || path.join(root, ".cache/natural-earth", NE_VERSION), options);
  return JSON.parse(buffer.toString("utf8"));
}

// A file from the folder given, or else from url (and then kept in that folder), checked against its hash
async function download(url, file, expected, folder, options) {
  const cached = path.join(folder, file);
  let buffer = fs.existsSync(cached) ? fs.readFileSync(cached) : null;
  if (!buffer) {
    if (options.source) throw new Error(cached + " is missing");
    console.log("Downloading " + url);
    const response = await fetch(url);
    if (!response.ok) throw new Error("Could not download " + file + " (HTTP " + response.status + ")");
    buffer = Buffer.from(await response.arrayBuffer());
    if (sha256(buffer) !== expected) throw new Error(file + " doesn't match its recorded SHA-256: refusing it");
    fs.mkdirSync(path.dirname(cached), { recursive: true });
    fs.writeFileSync(cached, buffer);
  }
  if (sha256(buffer) !== expected) throw new Error(cached + " doesn't match its recorded SHA-256");
  return buffer;
}

// The state totals file's rows: the column named by CENSUS.states.column, by state name (the
// file has the nation, regions and divisions too, which no state is named after)
function statePopulations(text) {
  const [header, ...rows] = text.replace(/^\uFEFF/, "").trim().split(/\r?\n/).map(line => line.split(","));
  const name = header.indexOf("NAME"), pop = header.indexOf(CENSUS.states.column), level = header.indexOf("SUMLEV");
  if (name < 0 || pop < 0 || level < 0) throw new Error("The Census state file has no NAME, SUMLEV or " + CENSUS.states.column + " column");
  return new Map(rows.filter(r => r[level] === "040").map(r => [r[name], Number(r[pop])]));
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
  const manifest = { format: 1, version, source: "Natural Earth " + NE_VERSION + " (public domain), https://www.naturalearthdata.com/; GeoNames cities15000 of " + GEONAMES.date + " (CC BY 4.0), https://www.geonames.org/", attribution: ATTRIBUTION, layers: {} };
  const report = [];
  for (const layer of LAYERS) {
    if (options.layers && !options.layers.includes(layer.name)) continue;
    const started = Date.now();
    const collection = layer.read ? await layer.read(options) : await source(layer.file, options);
    const { entry, sizes } = buildLayer(layer, collection, dir, options.maxLevel);
    manifest.layers[layer.name] = entry;
    Object.entries(sizes).forEach(([z, s]) => report.push([layer.name, z, s.tiles, s.bytes]));
    console.log(layer.name + ": " + ((Date.now() - started) / 1000).toFixed(1) + " s");
  }
  if (!options.layers || options.layers.includes("postcodes")) manifest.postcodes = await buildPostcodes(dir, options);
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
      // (No population: Natural Earth's figure for France may or may not include it, and none of ours is sourced)
      features.push({ type: "Feature", id: split.id, properties: { name: split.name, aliases: [], _lat: split.label[1], _lon: split.label[0], population: null, populationYear: null },
        geometry: smallGeometry({ type: "MultiPolygon", coordinates: polygons.filter(inBox) }, baseCountry) });
    }
    const name = p.ADMIN;
    const aliases = [...new Set([p.NAME, p.NAME_LONG, p.BRK_NAME, ...(OLD_COUNTRY_NAMES[p.NAME] || [])])].filter(a => a && a !== name);
    // POP_EST is -99 where Natural Earth has no estimate; those countries stay unknown (#525)
    const known = Number.isFinite(p.POP_EST) && p.POP_EST > 0;
    features.push({ type: "Feature", id, properties: { name, aliases, _lat: round(p.LABEL_Y), _lon: round(p.LABEL_X), population: known ? p.POP_EST : null, populationYear: known && p.POP_YEAR > 0 ? p.POP_YEAR : null }, geometry: smallGeometry(geometry, baseCountry) });
  }
  // An alias that is another country's name, or two countries', would place nodes in the wrong one
  const count = new Map();
  features.forEach(f => [f.properties.name, ...f.properties.aliases].forEach(n => count.set(n, (count.get(n) || 0) + 1)));
  features.forEach(f => f.properties.aliases = f.properties.aliases.filter(a => count.get(a) === 1));
  features.sort((a, b) => a.properties.name.localeCompare(b.properties.name));
  return { type: "FeatureCollection", features };
}

const statePopulation = (populations, name) => populations.has(name) ? { population: populations.get(name), populationYear: CENSUS.states.year } : { population: null, populationYear: null };

function baseStates(admin1, countries, populations = new Map()) {
  const features = admin1.features.filter(f => f.properties.adm0_a3 === "USA").map(f => ({
    type: "Feature",
    properties: { name: f.properties.name, usps: f.properties.postal, _lat: round(f.properties.latitude), _lon: round(f.properties.longitude), ...statePopulation(populations, f.properties.name) },
    geometry: smallGeometry(f.geometry),
  }));
  // Natural Earth has Puerto Rico as a country, not a state; the map always had it among the states
  const pr = countries.features.find(f => f.properties.ADM0_A3 === "PRI");
  if (pr) features.push({ type: "Feature", properties: { name: "Puerto Rico", usps: "PR", _lat: round(pr.properties.LABEL_Y), _lon: round(pr.properties.LABEL_X), ...statePopulation(populations, "Puerto Rico") }, geometry: smallGeometry(pr.geometry) });
  features.sort((a, b) => a.properties.name.localeCompare(b.properties.name));
  return { type: "FeatureCollection", features };
}

// A Census Bureau file (CENSUS), from --source, the cache or the network, checked against its hash
const census = (name, options) => download(CENSUS[name].url, path.basename(CENSUS[name].url), CENSUS[name].sha256, options.source || path.join(root, ".cache/census"), options);

// The rows of a gazetteer file (pipe-separated, with a header), from the zip archive holding it
function gazetteer(zip) {
  const files = Object.values(readZip(zip));
  if (files.length !== 1) throw new Error("A gazetteer archive holds one file, not " + files.length);
  const [header, ...lines] = files[0].toString("utf8").split(/\r?\n/).filter(line => line.trim());
  const names = header.split("|").map(n => n.trim());
  return lines.map(line => {
    const cells = line.split("|");
    return Object.fromEntries(names.map((n, i) => [n, (cells[i] || "").trim()]));
  });
}

// Counties renamed, with new FIPS codes, since the file before: each old code and name gets a
// row of its own at the county's point, so a node that uses them is still placed. (Connecticut's
// eight counties, replaced by nine planning regions in 2022, and Alaska's Valdez-Cordova, split in
// two in 2019, have no one county to stand for them.)
const FORMER_COUNTIES = [
  { fips: "02270", name: "Wade Hampton Census Area", now: "02158" },
  { fips: "46113", name: "Shannon County", now: "46102" },
];

// A CSV cell: quoted if it holds a comma, a quote or a line break
const csvCell = value => /[",\r\n]/.test(String(value)) ? '"' + String(value).replace(/"/g, '""') + '"' : String(value);

// The counties (and county equivalents) of the states, DC and Puerto Rico, as data/counties.csv:
// each one's FIPS code, state (its USPS code), name ("Autauga County") and gazetteer point, rounded
// to 3 decimal places (about 100 m), by FIPS code, then the renamed counties' old codes.
function baseCounties(rows) {
  const counties = rows.filter(r => /^\d{5}$/.test(r.GEOID)).sort((a, b) => a.GEOID.localeCompare(b.GEOID))
    .map(r => ({ fips: r.GEOID, state: r.USPS, name: r.NAME, _lat: round(Number(r.INTPTLAT), 3), _lon: round(Number(r.INTPTLONG), 3) }));
  const byFips = new Map(counties.map(c => [c.fips, c]));
  const former = FORMER_COUNTIES.map(f => {
    const now = byFips.get(f.now);
    if (!now) throw new Error("No county " + f.now + " for the former " + f.fips);
    return { ...now, fips: f.fips, name: f.name };
  });
  const lines = [...counties, ...former].map(c => [c.fips, c.state, c.name, c._lat, c._lon].map(csvCell).join(","));
  return ["fips,state,name,_lat,_lon", ...lines].join("\n") + "\n";
}

// The ZIP Code Tabulation Areas, each at its gazetteer point (3 decimal places), as data/zipcodes.csv
// has them. A ZIP code with no area (one for PO boxes alone, or one organization) isn't among them.
function baseZipcodes(rows) {
  const lines = rows.filter(r => /^\d{5}$/.test(r.GEOID)).sort((a, b) => a.GEOID.localeCompare(b.GEOID))
    .map(r => [r.GEOID, round(Number(r.INTPTLAT), 3), round(Number(r.INTPTLONG), 3)].join(","));
  return ["zipcode,_lat,_lon", ...lines].join("\n") + "\n";
}

// GeoNames' two-letter country codes, to the ids of countries.json (Natural Earth's 1:50m
// countries). Natural Earth counts some territories as part of their country, as countries.json does.
function geonamesCountries(countries) {
  const country = new Map(Object.entries({ GF: "GUF", GP: "FRA", MQ: "FRA", RE: "FRA", YT: "FRA", BQ: "NLD", CC: "AUS", CX: "AUS", SJ: "NOR", GI: "GBR" }));
  for (const f of countries.features) {
    const p = f.properties, id = p.ISO_A3 && p.ISO_A3 !== "-99" ? p.ISO_A3 : p.ADM0_A3;
    for (const code of [p.ISO_A2_EH, p.ISO_A2]) if (code && code !== "-99" && !country.has(code)) country.set(code, id);
  }
  return country;
}

// A postcode as the files hold it and the map looks it up (src/loading.js): capitals, without
// spaces or hyphens, and without the CEDEX that marks a French code for one large recipient
const plainPostcode = code => String(code).toUpperCase().replace(/\s*CEDEX.*$/, "").replace(/[\s-]/g, "");

// The postcodes of every country but the US (whose ZIP codes are data/zipcodes.csv), from GeoNames'
// postal code export (#521): a CSV per country (by its id in countries.json) of each code at the
// middle of the places GeoNames gives for it (3 decimal places), in order. Returns a Map of
// country id to CSV text.
function postcodeFiles(text, countries) {
  const country = geonamesCountries(countries);
  const sums = new Map(), unmatched = new Set();
  for (const line of text.split("\n")) {
    const c = line.split("\t");
    if (c.length < 11 || c[0] === "US") continue;
    const id = country.get(c[0]), code = plainPostcode(c[1]), lat = Number(c[9]), lon = Number(c[10]);
    if (!id) { unmatched.add(c[0]); continue; }
    if (!code || !/^[A-Z0-9]+$/.test(code) || !isFinite(lat) || !isFinite(lon) || (lat === 0 && lon === 0)) continue;
    if (!sums.has(id)) sums.set(id, new Map());
    const codes = sums.get(id), sum = codes.get(code) || [0, 0, 0];
    codes.set(code, [sum[0] + lat, sum[1] + lon, sum[2] + 1]);
  }
  if (unmatched.size) console.log("postcodes: no country in countries.json for " + [...unmatched].sort().join(" "));
  const files = new Map();
  for (const [id, codes] of [...sums].sort((a, b) => a[0].localeCompare(b[0]))) {
    const lines = [...codes].sort((a, b) => a[0].localeCompare(b[0])).map(([code, [lat, lon, n]]) => [code, round(lat / n, 3), round(lon / n, 3)].join(","));
    files.set(id, ["postcode,_lat,_lon", ...lines].join("\n") + "\n");
  }
  return files;
}

// Writes the postcode files into a build's folder (postcodes/ID.csv) and returns their countries,
// for the manifest
async function buildPostcodes(dir, options) {
  const zip = await download(GEONAMES.postcodes.url, GEONAMES.postcodes.file, GEONAMES.postcodes.sha256, options.source || path.join(root, ".cache/geonames"), options);
  const entry = Object.entries(readZip(zip)).find(([name]) => /allCountries\.txt$/.test(name));
  if (!entry) throw new Error(GEONAMES.postcodes.file + " has no allCountries.txt");
  const files = postcodeFiles(entry[1].toString("utf8"), await source("ne_50m_admin_0_countries", options));
  fs.mkdirSync(path.join(dir, "postcodes"), { recursive: true });
  let bytes = 0;
  for (const [id, text] of files) {
    fs.writeFileSync(path.join(dir, "postcodes", id + ".csv"), text);
    bytes += text.length;
  }
  console.log("postcodes: " + files.size + " countries, " + (bytes / 1e6).toFixed(1) + " MB");
  return [...files.keys()];
}

// The cities nodes can be placed by name (#520), as data/cities.csv: each of GeoNames' cities with
// its country (the id countries.json gives it), its state or province by name, and, where the
// division's GeoNames code is letters (the USPS code in the US: CA), that code. `names` are other
// names it goes by, |-separated: its ASCII spelling, and for a city of 100,000 people or more the
// short, capitalized Latin-script names GeoNames lists (Bombay, Londres), each new once accents,
// case and punctuation are set aside. Codes (BOS, NYC), names with digits, and the lowercase
// transliterations GeoNames also lists (hu for Shanghai) are left out: they would be taken for
// other places. So is a name that is another place beside it (North Springfield, Springfield's).
// The largest cities come first.
const CITY_ALTERNATES_FROM = 100000;
const NEIGHBOUR = /^(north|south|east|west|new|old|upper|lower|great|little)\b/i;
function baseCities(citiesText, admin1Text, countries) {
  const admin1 = new Map();
  for (const line of admin1Text.split("\n")) {
    const c = line.split("\t");
    if (c.length >= 3 && c[0]) admin1.set(c[0], c[1]);
  }
  const country = geonamesCountries(countries);
  const rows = [], unmatched = new Set();
  for (const line of citiesText.split("\n")) {
    const c = line.split("\t");
    if (c.length < 15 || GEONAMES_SKIP.has(c[7])) continue;
    const lat = Number(c[4]), lon = Number(c[5]), population = Number(c[14]) || 0;
    if (!c[1] || !isFinite(lat) || !isFinite(lon)) continue;
    const seen = new Set([plainName(c[1])]);
    const fresh = name => {
      const plain = plainName(name);
      if (!plain || seen.has(plain)) return false;
      seen.add(plain);
      return true;
    };
    const alternates = population >= CITY_ALTERNATES_FROM ? c[3].split(",") : [];
    const names = [c[2], ...alternates.filter(n => n.length <= 30 && /^[\x20-\x7e\u00c0-\u024f]+$/.test(n) && !/\d/.test(n) && !/^[A-Z]{2,4}$/.test(n) && /^\p{Lu}.{2}/u.test(n) && !(NEIGHBOUR.test(n) && !NEIGHBOUR.test(c[1])))].filter(n => n && fresh(n));
    if (!country.has(c[8])) unmatched.add(c[8]);
    rows.push({ name: c[1], names: names.join("|"), country: country.get(c[8]) || "", state: admin1.get(c[8] + "." + c[10]) || "",
      code: /^[A-Z]+$/.test(c[10]) ? c[10] : "", population, _lat: round(lat, 3), _lon: round(lon, 3) });
  }
  if (unmatched.size) console.log("cities: no country in countries.json for " + [...unmatched].sort().join(" "));
  rows.sort((a, b) => b.population - a.population || a.name.localeCompare(b.name));
  const lines = rows.map(r => [r.name, r.names, r.country, r.state, r.code, r.population, r._lat, r._lon].map(csvCell).join(","));
  return ["name,names,country,state,code,population,_lat,_lon", ...lines].join("\n") + "\n";
}

// The names the map writes on the countries, states and provinces, and seas (#523), as
// data/labels.json: for each kind, a list of [name, lon, lat, from, to, rank], drawn from web map
// zoom `from` up to `to` (Natural Earth's min_label and max_label, for 256-pixel tiles), the
// lower rank first where two would overlap. English names, as Natural Earth gives them.
// Natural Earth gives a point to label each country and province; a sea has only its outline, so
// it is named at the point of its largest part furthest from the shore (interiorPoint).
function baseLabels(countries, provinces, seas) {
  const row = (name, lon, lat, from, to, rank) =>
    [name == null ? "" : String(name).trim(), round(lon, 2), round(lat, 2), round(from, 1), round(to, 1), Math.round(rank) || 0];
  // (A name Natural Earth starts and stops showing at the same zoom never shows)
  const usable = r => r[0] && [r[1], r[2], r[3], r[4]].every(isFinite) && r[3] < r[4];
  const out = { countries: [], provinces: [], seas: [] };
  for (const f of countries.features) {
    const p = f.properties;
    out.countries.push(row(p.NAME_EN || p.NAME, p.LABEL_X, p.LABEL_Y, p.MIN_LABEL, p.MAX_LABEL, p.LABELRANK));
  }
  for (const split of SPLITS) out.countries.push(row(split.name, split.label[0], split.label[1], 4, 10, 5));
  for (const f of provinces.features) {
    const p = f.properties;
    out.provinces.push(row(p.name_en || p.name, p.longitude, p.latitude, p.min_label, p.max_label, p.labelrank));
  }
  for (const f of seas.features) {
    const p = f.properties, at = f.geometry && interiorPoint(f.geometry);
    if (at) out.seas.push(row(p.name_en || p.name, at[0], at[1], p.min_label, p.max_label, p.scalerank));
  }
  for (const kind of Object.keys(out)) out[kind] = out[kind].filter(usable).sort((a, b) => a[5] - b[5] || a[3] - b[3] || a[0].localeCompare(b[0]));
  return out;
}

// Whether [x, y] is inside a polygon (its first ring, less the holes)
function insidePolygon([x, y], polygon) {
  let inside = false;
  polygon.forEach(ring => {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
  });
  return inside;
}
// The point of a polygon's largest part furthest from its edges, found on a grid (good enough for
// a label): a bay's centroid can be on land, and an ocean's far from its middle
function interiorPoint(geometry) {
  const parts = T.partsOf(geometry, "polygon").filter(p => p[0] && p[0].length >= 4);
  if (!parts.length) return null;
  const polygon = parts.reduce((a, b) => Math.abs(T.signedArea(b[0])) > Math.abs(T.signedArea(a[0])) ? b : a);
  const xs = polygon[0].map(p => p[0]), ys = polygon[0].map(p => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const shore = ([x, y]) => {
    const k = Math.cos(y * Math.PI / 180);
    let best = Infinity;
    for (const ring of polygon) for (let i = 1; i < ring.length; i++) {
      const [ax, ay] = ring[i - 1], [bx, by] = ring[i];
      const dx = (bx - ax) * k, dy = by - ay, length = dx * dx + dy * dy;
      const t = length ? Math.max(0, Math.min(1, (((x - ax) * k) * dx + (y - ay) * dy) / length)) : 0;
      const ex = (x - ax) * k - t * dx, ey = y - ay - t * dy;
      best = Math.min(best, ex * ex + ey * ey);
    }
    return best;
  };
  let found = null, far = -1;
  const steps = 24;
  for (let i = 0; i <= steps; i++) for (let j = 0; j <= steps; j++) {
    /** @type {[number, number]} */
    const p = [x0 + (x1 - x0) * (i + 0.5) / (steps + 1), y0 + (y1 - y0) * (j + 0.5) / (steps + 1)];
    if (!insidePolygon(p, polygon)) continue;
    const d = shore(p);
    if (d > far) { far = d; found = p; }
  }
  return found || polygon[0][0];
}

// The districts (admin level 2) of the countries scripts/geoboundaries.json pins (#522): a CSV
// for each, data/districts/ISO.csv, of each district's name, its geoBoundaries id, the state or
// province it is in (by Natural Earth's 1:10m states and provinces) and a point inside it; and
// data/districts.json, which lists them with the licence and source of each, to credit.
async function buildDistricts(options, provinces) {
  const pins = JSON.parse(fs.readFileSync(path.join(__dirname, "geoboundaries.json"), "utf8"));
  const folder = path.join(root, "data", "districts");
  fs.rmSync(folder, { recursive: true, force: true });
  fs.mkdirSync(folder, { recursive: true });
  const admin1 = admin1Finder(provinces), countries = {};
  let count = 0, bytes = 0;
  for (const [iso, pin] of Object.entries(pins.files)) {
    const buffer = await download(pin.url, iso + ".geojson", pin.sha256, options.source || path.join(root, ".cache/geoboundaries", pins.snapshot), options);
    const rows = districtRows(JSON.parse(buffer.toString("utf8")), iso, admin1);
    const text = districtsCSV(rows);
    fs.writeFileSync(path.join(folder, iso + ".csv"), text);
    countries[iso] = { licence: pin.licence, source: pin.source, sourceURL: pin.sourceURL };
    count += rows.length;
    bytes += text.length;
  }
  fs.writeFileSync(path.join(root, "data", "districts.json"), JSON.stringify({
    source: "geoBoundaries gbOpen, admin level 2 (https://www.geoboundaries.org/), snapshot " + pins.snapshot + ", pinned " + pins.pinned,
    countries,
  }, null, 1) + "\n");
  console.log("data/districts/: " + Object.keys(countries).length + " countries, " + count + " districts, " + (bytes / 1e6).toFixed(1) + " MB");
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
  write("states.json", baseStates(admin1, countries, statePopulations((await census("states", options)).toString("utf8"))));
  const writeCSV = (file, text) => {
    fs.writeFileSync(path.join(root, "data", file), text);
    console.log("data/" + file + ": " + (text.split("\n").length - 2) + " rows, " + (text.length / 1e3).toFixed(0) + " kB");
  };
  writeCSV("counties.csv", baseCounties(gazetteer(await census("counties", options))));
  writeCSV("zipcodes.csv", baseZipcodes(gazetteer(await census("zipcodes", options))));
  const provinces = await source("ne_10m_admin_1_states_provinces", options);
  const labels = baseLabels(countries, provinces, await source("ne_10m_geography_marine_polys", options));
  const labelText = JSON.stringify(labels);
  fs.writeFileSync(path.join(root, "data", "labels.json"), labelText);
  console.log("data/labels.json: " + Object.entries(labels).map(([k, v]) => v.length + " " + k).join(", ") + ", " + (labelText.length / 1e3).toFixed(0) + " kB");
  writeCSV("cities.csv", baseCities(await geonames(GEONAMES, options), await geonames(GEONAMES.admin1, options), countries));
  await buildDistricts(options, provinces);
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

module.exports = { writePlaceholder, LAYERS, FILES, GEONAMES, CENSUS, baseCounties, baseZipcodes, baseCities, baseLabels, postcodeFiles, plainPostcode, geonamesCountries, interiorPoint, gazetteer, NE_VERSION, ATTRIBUTION, geonamesCities, mergeCities, OLD_COUNTRY_NAMES, buildLayer, baseCountries, baseStates, statePopulations, buildVersion, sha256 };
