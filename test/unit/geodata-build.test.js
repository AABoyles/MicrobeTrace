// Unit tests for scripts/build-geodata.js and scripts/geodata-transforms.js (#504): simplifying,
// cutting lines and polygons to tiles, winding, and building a layer's tiles and manifest entry
// from a tiny fixture, with no network. The real build downloads Natural Earth; these never do.
// Run with: npm test
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const T = require("../../scripts/geodata-transforms.js");
const build = require("../../scripts/build-geodata.js");
const scheme = require("../../src/geodata.js");

const tileScheme = { tileBounds: scheme.tileBounds, tileSize: scheme.tileSize, columns: scheme.columns, tilePixels: scheme.TILE_PIXELS };

test("simplifying keeps the ends and the points that matter, and drops the rest", () => {
  const line = [[0, 0], [1, 0.001], [2, 0], [3, 5], [4, 0]];
  assert.deepStrictEqual(T.simplify(line, 0.01), [[0, 0], [2, 0], [3, 5], [4, 0]]);
  assert.deepStrictEqual(T.simplify(line, 0), line);
  assert.deepStrictEqual(T.simplify([[0, 0], [1, 1]], 10), [[0, 0], [1, 1]]);
});

test("a line is cut to a box at its edges, in as many pieces as it enters it", () => {
  const box = [[0, 0], [10, 10]];
  // In, out, and in again
  const parts = T.clipLine([[-5, 5], [5, 5], [15, 5], [15, 8], [5, 8]], box);
  assert.deepStrictEqual(parts, [[[0, 5], [5, 5], [10, 5]], [[10, 8], [5, 8]]]);
  assert.deepStrictEqual(T.clipLine([[20, 20], [30, 30]], box), []);
  // A line wholly inside is kept as it is
  assert.deepStrictEqual(T.clipLine([[1, 1], [2, 2], [3, 1]], box), [[[1, 1], [2, 2], [3, 1]]]);
});

test("a polygon is cut to a box, closed, and wound as d3 fills it", () => {
  // A square from -5 to 5, wound anticlockwise (GeoJSON's way, which d3 reads as the rest of the world)
  const square = [[[-5, -5], [5, -5], [5, 5], [-5, 5], [-5, -5]]];
  const cut = T.clipPolygon(square, [[0, 0], [10, 10]]);
  assert.ok(cut);
  const ring = cut[0];
  assert.deepStrictEqual(ring[0], ring[ring.length - 1], "the ring is closed");
  for (const [x, y] of ring) assert.ok(x >= 0 && x <= 5 && y >= 0 && y <= 5);
  assert.ok(Math.abs(Math.abs(T.signedArea(ring)) / 2 - 25) < 1e-9, "a quarter of the square is left");
  T.wind(cut);
  assert.ok(T.signedArea(cut[0]) < 0, "the outer ring runs clockwise");
  assert.strictEqual(T.clipPolygon(square, [[20, 20], [30, 30]]), null);
});

test("winding turns outer rings clockwise and holes anticlockwise, and twice changes nothing", () => {
  const polygon = [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]], [[2, 2], [2, 4], [4, 4], [4, 2], [2, 2]]];
  T.wind(polygon);
  assert.ok(T.signedArea(polygon[0]) < 0);
  assert.ok(T.signedArea(polygon[1]) > 0);
  const again = JSON.stringify(T.wind(polygon));
  assert.strictEqual(JSON.stringify(polygon), again);
});

test("rounding drops the repeats it makes", () => {
  assert.deepStrictEqual(T.roundLine([[0.0001, 0], [0.0002, 0], [1.23456, 2]], 2), [[0, 0], [1.23, 2]]);
});

test("cutting a level puts each piece in the tiles it crosses, and nothing in the others", () => {
  // Level 1: tiles 90 degrees square, 4 across and 2 down. A line from -100 to 10 at latitude
  // 45 crosses the tiles x = 0, 1 and 2 of the top row.
  const line = { geometry: { type: "LineString", coordinates: [[-100, 45], [10, 45]] }, properties: {} };
  const tiles = T.tileLevel([line], "line", 1, tileScheme);
  assert.deepStrictEqual([...tiles.keys()].sort((a, b) => a - b), [0, 1, 2]);
  const middle = tiles.get(1)[0];
  assert.strictEqual(middle.geometry.type, "MultiLineString");
  assert.deepStrictEqual(middle.geometry.coordinates, [[[-90, 45], [0, 45]]]);
  // Neighbouring pieces meet at the tiles' edge
  assert.deepStrictEqual(tiles.get(0)[0].geometry.coordinates[0].at(-1), [-90, 45]);

  // A polygon over the equator and the prime meridian is in all four middle tiles
  const square = { geometry: { type: "Polygon", coordinates: [[[-10, -10], [10, -10], [10, 10], [-10, 10], [-10, -10]]] }, properties: {} };
  const parts = T.tileLevel([square], "polygon", 1, tileScheme);
  assert.deepStrictEqual([...parts.keys()].sort((a, b) => a - b), [1, 2, 5, 6]);
  for (const list of parts.values()) {
    const polygon = list[0].geometry.coordinates[0];
    assert.ok(T.signedArea(polygon[0]) < 0, "wound clockwise");
  }

  // A point goes in the one tile it is in, with its properties
  const city = { geometry: { type: "Point", coordinates: [2.35, 48.86] }, properties: { name: "Paris", rank: 0, population: 11000000 } };
  const points = T.tileLevel([city], "point", 1, tileScheme);
  assert.deepStrictEqual([...points.keys()], [2]);
  assert.deepStrictEqual(points.get(2)[0].properties, { name: "Paris", rank: 0, population: 11000000 });
});

test("pieces with different properties stay apart in a tile, so each is drawn its own way", () => {
  const road = (rank, y) => ({ geometry: { type: "LineString", coordinates: [[1, y], [2, y]] }, properties: { rank } });
  const tiles = T.tileLevel([road(1, 1), road(2, 2), road(1, 3)], "line", 0, tileScheme);
  const list = tiles.get(1);
  assert.strictEqual(list.length, 2);
  assert.deepStrictEqual(list.map(f => [f.properties.rank, f.geometry.coordinates.length]).sort(), [[1, 2], [2, 1]]);
});

test("a layer is written as tiles the page's reader accepts, with a manifest entry for its levels (#504)", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "geodata-"));
  try {
    const layer = build.LAYERS.find(l => l.name === "rivers");
    const fixture = {
      type: "FeatureCollection",
      features: [
        { type: "Feature", properties: { scalerank: 0, min_zoom: 2, name: "Big" }, geometry: { type: "MultiLineString", coordinates: [[[-10, 10], [10, 12], [30, 8]]] } },
        // Shown only at the deepest level (Natural Earth's min_zoom 9)
        { type: "Feature", properties: { scalerank: 9, min_zoom: 9, name: "Small" }, geometry: { type: "LineString", coordinates: [[100, -20], [101, -21]] } },
        { type: "Feature", properties: {}, geometry: null },
      ],
    };
    const { entry, sizes } = build.buildLayer({ ...layer, levels: [0, 2] }, fixture, dir, Infinity);
    assert.deepStrictEqual(Object.keys(entry.levels), ["0", "1", "2"]);
    const manifest = scheme.readManifest({ format: 1, version: "test", layers: { rivers: entry } });
    const info = manifest.layers.rivers;
    assert.deepStrictEqual([info.minLevel, info.maxLevel], [0, 2]);
    // The small river is only at level 2
    const has = (z, lon, lat) => {
      const s = scheme.tileSize(z), x = Math.floor((lon + 180) / s), y = Math.floor((90 - lat) / s);
      return info.tiles[z](x + y * scheme.columns(z));
    };
    assert.ok(has(1, 100.5, -20.5) === false && has(2, 100.5, -20.5));
    assert.ok(has(0, 0, 10) && has(1, 0, 10) && has(2, 0, 10));
    assert.strictEqual(sizes[2].tiles, Object.values(sizes).at(-1).tiles);
    // Every file written reads back through the page's checks, and keeps only the rank
    const files = fs.readdirSync(dir, { recursive: true }).filter(f => f.endsWith(".json"));
    assert.strictEqual(files.length, sizes[0].tiles + sizes[1].tiles + sizes[2].tiles);
    for (const file of files) {
      const tile = scheme.readTile(JSON.parse(fs.readFileSync(path.join(dir, file), "utf8")), "rivers");
      for (const f of tile.features) assert.deepStrictEqual(Object.keys(f.properties), ["rank"]);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the base layer keeps every name, adds the old ones as aliases, and splits French Guiana from France (#504)", () => {
  const square = (x, y) => ({ type: "Polygon", coordinates: [[[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1], [x, y]]] });
  const country = (props, geometry) => ({ type: "Feature", properties: { LABEL_X: 0, LABEL_Y: 0, BRK_NAME: props.NAME, NAME_LONG: props.NAME, ...props }, geometry });
  const countries = { features: [
    country({ ADMIN: "eSwatini", NAME: "eSwatini", ISO_A3: "SWZ", ADM0_A3: "SWZ" }, square(31, -27)),
    country({ ADMIN: "France", NAME: "France", ISO_A3: "-99", ADM0_A3: "FRA" }, { type: "MultiPolygon", coordinates: [square(2, 46).coordinates, square(-53, 4).coordinates] }),
    country({ ADMIN: "Puerto Rico", NAME: "Puerto Rico", ISO_A3: "PRI", ADM0_A3: "PRI" }, square(-66.5, 18)),
  ] };
  const out = build.baseCountries(countries);
  const byName = Object.fromEntries(out.features.map(f => [f.properties.name, f]));
  assert.deepStrictEqual(Object.keys(byName).sort(), ["France", "French Guiana", "Puerto Rico", "eSwatini"]);
  assert.ok(byName.eSwatini.properties.aliases.includes("Swaziland"));
  assert.strictEqual(byName.France.id, "FRA");
  assert.strictEqual(byName["French Guiana"].id, "GUF");
  assert.strictEqual(byName.France.geometry.type, "Polygon", "France keeps only its own polygon");

  const admin1 = { features: [
    { type: "Feature", properties: { adm0_a3: "USA", name: "Georgia", postal: "GA", latitude: 32.7, longitude: -83.4 }, geometry: square(-85, 31) },
    { type: "Feature", properties: { adm0_a3: "CAN", name: "Ontario", postal: "ON", latitude: 50, longitude: -85 }, geometry: square(-85, 50) },
  ] };
  const states = build.baseStates(admin1, countries);
  assert.deepStrictEqual(states.features.map(f => [f.properties.name, f.properties.usps]), [["Georgia", "GA"], ["Puerto Rico", "PR"]]);
});

test("every Natural Earth file the build reads has a pinned SHA-256 (#504)", () => {
  for (const layer of build.LAYERS) assert.match(build.FILES[layer.file] || "", /^[0-9a-f]{64}$/, layer.file);
  for (const file of ["ne_50m_admin_0_countries", "ne_50m_admin_1_states_provinces"]) assert.match(build.FILES[file], /^[0-9a-f]{64}$/);
  assert.match(build.NE_VERSION, /^v\d+\.\d+\.\d+$/);
  // Every layer the build makes is one the page knows how to read
  for (const layer of build.LAYERS) assert.ok(scheme.LAYERS[layer.name], layer.name);
});

test("GeoNames' copy is pinned, and its cities file is read without the parts of cities or the places gone", () => {
  assert.match(build.GEONAMES.sha256, /^[0-9a-f]{64}$/);
  assert.match(build.GEONAMES.date, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(build.GEONAMES.url.endsWith("/data-geonames-" + build.GEONAMES.date + "/" + build.GEONAMES.file));
  // geonameid, name, asciiname, alternatenames, latitude, longitude, class, code, country, cc2,
  // admin1-4, population, ...
  const row = (name, alt, lat, lon, code, population) => [1, name, name, alt, lat, lon, "P", code, "XX", "", "", "", "", "", population, "", "", "UTC", "2026-01-01"].join("\t");
  const text = [row("Mumbai", "Bombay,Bambai", 19.07, 72.88, "PPLA", 12691836), row("Colaba", "", 18.91, 72.81, "PPLX", 50000),
    row("Old Town", "", 1, 1, "PPLH", 20000), "too\tshort", ""].join("\n");
  const cities = build.geonamesCities(text);
  assert.deepStrictEqual(cities.map(c => c.properties.name), ["Mumbai"]);
  assert.deepStrictEqual(cities[0].geometry.coordinates, [72.88, 19.07]);
  assert.strictEqual(cities[0].properties.population, 12691836);
  assert.ok(cities[0].properties.names.includes("Bombay"));
});

test("GeoNames adds the cities Natural Earth lacks, shown and ranked by their size", () => {
  const point = (lon, lat) => ({ type: "Point", coordinates: [lon, lat] });
  const naturalEarth = [
    { type: "Feature", properties: { name: "Bombay", nameascii: "Bombay", scalerank: 0, min_zoom: 2, pop_max: 1 }, geometry: point(72.85, 19.02) },
    { type: "Feature", properties: { name: "São Paulo", nameascii: "Sao Paulo", scalerank: 0, min_zoom: 2, pop_max: 1 }, geometry: point(-46.63, -23.55) },
  ];
  const g = (name, lon, lat, population, names = [name]) => ({ type: "Feature", properties: { name, names, population }, geometry: point(lon, lat) });
  const merged = build.mergeCities(naturalEarth, [
    g("Mumbai", 72.88, 19.07, 12e6, ["Mumbai", "Bombay"]), // the same city under another name
    g("Sao Paulo", -46.4, -23.6, 12e6), // the same name, 25 km off
    g("Thane", 72.97, 19.2, 1.8e6), // a city of its own, 20 km away
    g("Guarulhos", -46.53, -23.46, 1.2e6),
    g("Big", 10, 10, 3e5), g("Middling", 20, 20, 1.5e5), g("Small", 30, 30, 2e4),
    g("Next door", 72.86, 19.03, 5e4), // within 3 km of Bombay, whatever its name
  ]);
  assert.strictEqual(merged.features.length, 2 + 5);
  const by = Object.fromEntries(merged.features.slice(2).map(f => [f.properties.name, f.properties]));
  assert.deepStrictEqual(Object.keys(by), ["Thane", "Guarulhos", "Big", "Middling", "Small"]);
  assert.deepStrictEqual([by.Thane.min_zoom, by.Big.min_zoom, by.Middling.min_zoom, by.Small.min_zoom], [5, 6, 7, 9]);
  assert.ok(Object.values(by).every(p => p.scalerank > 0), "named after Natural Earth's greatest cities");
  // Through the layer, each is in the levels its size earns, and keeps what the page reads
  const cities = build.LAYERS.find(l => l.name === "cities");
  const at = (name, z) => cities.keep(by[name], z, 6);
  assert.deepStrictEqual([0, 1, 2, 3, 4, 5, 6].map(z => at("Thane", z)), [false, false, false, true, true, true, true]);
  assert.deepStrictEqual([0, 1, 2, 3, 4, 5, 6].map(z => at("Small", z)), [false, false, false, false, false, false, true]);
  assert.deepStrictEqual(cities.properties(by.Thane), { name: "Thane", rank: 6, population: 1.8e6 });
});

test("zoomed out, the highways are the major ones alone", () => {
  const roads = build.LAYERS.find(l => l.name === "roads");
  const road = type => ({ featurecla: "Road", type, min_zoom: 3 });
  assert.deepStrictEqual([0, 1, 2, 3].map(z => roads.keep(road("Major Highway"), z, 6)), [true, true, true, true]);
  assert.deepStrictEqual([0, 1, 2, 3].map(z => roads.keep(road("Secondary Highway"), z, 6)), [false, false, false, true]);
  assert.strictEqual(roads.keep({ featurecla: "Road", type: "Major Highway", min_zoom: 7 }, 0, 6), false);
  assert.strictEqual(roads.keep({ featurecla: "Ferry", type: "Major Highway", min_zoom: 3 }, 0, 6), false);
});

test("the placeholder manifest reads as no detailed data, and never replaces a real one (#504)", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "geodata-"));
  try {
    assert.strictEqual(build.writePlaceholder(dir), true);
    const manifest = scheme.readManifest(JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8")));
    assert.deepStrictEqual(manifest.layers, {});
    fs.writeFileSync(path.join(dir, "manifest.json"), "{\"format\":1,\"version\":\"x\",\"layers\":{}}");
    assert.strictEqual(build.writePlaceholder(dir), false);
    assert.match(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"), /"version":"x"/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// data/cities.csv (#520): GeoNames' cities, with the country ids of countries.json, states by name,
// and the other names a large city goes by, kept only when they could not be taken for something else.
function geonamesRow({ id = 1, name, ascii = name, alternates = "", lat = 10, lon = 20, code = "PPL", country, admin1 = "", population }) {
  const c = new Array(19).fill("");
  Object.assign(c, { 0: id, 1: name, 2: ascii, 3: alternates, 4: lat, 5: lon, 6: "P", 7: code, 8: country, 10: admin1, 14: population });
  return c.join("\t");
}
const CITY_COUNTRIES = { type: "FeatureCollection", features: [
  { properties: { ISO_A3: "USA", ADM0_A3: "USA", ISO_A2: "US", ISO_A2_EH: "US" } },
  { properties: { ISO_A3: "FRA", ADM0_A3: "FRA", ISO_A2: "FR", ISO_A2_EH: "FR" } },
  { properties: { ISO_A3: "-99", ADM0_A3: "NOR", ISO_A2: "-99", ISO_A2_EH: "NO" } },
] };
const CITY_ADMIN1 = "US.CA\tCalifornia\tCalifornia\t5332921\nUS.08\tColorado Region\tColorado Region\t1\nFR.11\tIle-de-France\tIle-de-France\t2\n";
const cityRows = text => text.trim().split("\n").slice(1);

test("baseCities lists the cities largest first, with their country, state and rounded position (#520)", () => {
  const text = [
    geonamesRow({ name: "Small", country: "US", admin1: "CA", population: 20000, lat: 1.23456, lon: -2.34567 }),
    geonamesRow({ name: "Big", country: "FR", admin1: "11", population: 2000000 }),
    geonamesRow({ name: "Gone", country: "US", code: "PPLX", population: 90000000 }),
    geonamesRow({ name: "Reunion town", country: "RE", population: 50000 }),
    geonamesRow({ name: "Fjord", country: "NO", population: 30000 }),
  ].join("\n");
  const out = build.baseCities(text, CITY_ADMIN1, CITY_COUNTRIES);
  assert.strictEqual(out.split("\n")[0], "name,names,country,state,code,population,_lat,_lon");
  assert.ok(out.endsWith("\n"));
  const rows = cityRows(out);
  assert.deepStrictEqual(rows, [
    "Big,,FRA,Ile-de-France,,2000000,10,20",
    "Reunion town,,FRA,,,50000,10,20",
    "Fjord,,NOR,,,30000,10,20",
    "Small,,USA,California,CA,20000,1.235,-2.346",
  ]);
});

test("baseCities keeps a division's code for letters and leaves it empty for numbers (#520)", () => {
  const text = [geonamesRow({ name: "A", country: "US", admin1: "CA", population: 3 }), geonamesRow({ name: "B", country: "US", admin1: "08", population: 2 })].join("\n");
  assert.deepStrictEqual(cityRows(build.baseCities(text, CITY_ADMIN1, CITY_COUNTRIES)), ["A,,USA,California,CA,3,10,20", "B,,USA,Colorado Region,,2,10,20"]);
});

test("baseCities lists other names only for cities of 100,000 people or more, and only the safe ones (#520)", () => {
  const alternates = ["Bombay", "Mumbay", "bombai", "Bom4", "BOM", "NYCC", "North Bombay", "Bombay2", "Bombày", "Bo", "Bombay Bombay Bombay Bombay Bombay", "Ｂombay", "Мумбаи"].join(",");
  const city = (name, population, extra = {}) => geonamesRow({ name, ascii: name, alternates, country: "US", population, ...extra });
  const big = cityRows(build.baseCities(city("Mumbai", 100000), "", CITY_COUNTRIES))[0].split(",")[1];
  // Bombay and Mumbay stay; Bombày is the same as Bombay with its accent set aside; the lowercase,
  // digit, code-like, "North", too short, too long and non-Latin ones go
  assert.strictEqual(big, "Bombay|Mumbay");
  assert.strictEqual(cityRows(build.baseCities(city("Mumbai", 99999), "", CITY_COUNTRIES))[0].split(",")[1], "");
  // A city whose own name starts with North keeps its North alternates
  const north = cityRows(build.baseCities(geonamesRow({ name: "North Town", ascii: "North Town", alternates: "North Town City,Northtowne", country: "US", population: 500000 }), "", CITY_COUNTRIES))[0];
  assert.strictEqual(north.split(",")[1], "North Town City|Northtowne");
  // An ASCII name that is the name without its accents is not listed again
  const accent = cityRows(build.baseCities(geonamesRow({ name: "München", ascii: "Munchen", alternates: "Munchen,Munich,MUNICH", country: "US", population: 1000 }), "", CITY_COUNTRIES))[0];
  assert.strictEqual(accent.split(",")[1], "");
  const accent2 = cityRows(build.baseCities(geonamesRow({ name: "Zürich", ascii: "Zurich", alternates: "Zuerich,ZÜRICH", country: "US", population: 400000 }), "", CITY_COUNTRIES))[0];
  assert.strictEqual(accent2.split(",")[1], "Zuerich");
});

test("baseCities quotes a cell with a comma in it (#520)", () => {
  const out = build.baseCities(geonamesRow({ name: "Washington, D.C.", ascii: "Washington, D.C.", country: "US", population: 700000 }), "", CITY_COUNTRIES);
  assert.strictEqual(cityRows(out)[0], '"Washington, D.C.",,USA,,,700000,10,20');
});
