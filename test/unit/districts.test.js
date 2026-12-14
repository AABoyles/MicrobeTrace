// Unit tests for scripts/districts.js (#522): which geoBoundaries licences may be built in, a
// point inside a district, the province it lies in, the CSV rows and the matching key. No
// network and no downloaded files: the shapes are handmade.
// Run with: npm test
const test = require("node:test");
const assert = require("node:assert");
const D = require("../../scripts/districts.js");

test("licences that ask for attribution at most are allowed, with every string geoBoundaries has", () => {
  const allowed = [
    "Public Domain",
    "Creative Commons Attribution 2.5 Generic",
    "Creative Commons Attribution 3.0 Intergovernmental Organisations (CC BY 3.0 IGO)",
    "Creative Commons Attribution 3.0 License",
    "Creative Commons Attribution 4.0 International (CC BY 4.0)",
    "Creative Commons Attribution 4.0 (CC BY 4.0)",
    "CC0 1.0 Universal (CC0 1.0) Public Domain Dedication",
    "Open Data Commons Public Domain Dedication and License (PDDL) v1.0",
    "Open Government Canada 2.0",
    "Open Government Licence v3.0",
    "Etalab Open License 2.0",
    "Singapore Open Data License Version 1.0",
    "Data license Germany - Attribution - Version 2.0",
    "Federal Office of Topography swisstopo License",
    "National Institute of Statistics (INE) Data License",
    "  public   DOMAIN ",
  ];
  for (const l of allowed) assert.strictEqual(D.licenceAllowed(l), true, l);
});

test("ShareAlike, ODbL, NonCommercial, direct permission and unknown licences are refused", () => {
  const refused = [
    "Creative Commons Attribution-ShareAlike 2.0",
    "Creative Commons Attribution-ShareAlike 3.0 Unported",
    "Open Data Commons Open Database License 1.0",
    "Other - Direct Permission",
    "Creative Commons Attribution-NonCommercial 4.0 International (CC BY-NC 4.0)",
    "Creative Commons Attribution 4.0 ShareAlike",
    "Something nobody has heard of",
    "",
    null,
    undefined,
  ];
  for (const l of refused) assert.strictEqual(D.licenceAllowed(l), false, String(l));
});

const ring = (...points) => [...points, points[0]];
const square = (x, y, size) => ring([x, y], [x + size, y], [x + size, y + size], [x, y + size]);

// Whether a point is inside a ring, for checking the answers independently
function inside([x, y], r) {
  let in_ = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    if ((r[i][1] > y) !== (r[j][1] > y) && x < (r[j][0] - r[i][0]) * (y - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) in_ = !in_;
  }
  return in_;
}

test("the point on a square is near its middle", () => {
  const [x, y] = D.pointOnSurface({ type: "Polygon", coordinates: [square(10, 20, 2)] });
  assert.ok(Math.abs(x - 11) < 0.1 && Math.abs(y - 21) < 0.1, `${x},${y}`);
});

test("the point on a C shape is inside it, not in the gap its centroid falls in", () => {
  // A thick C: 10 wide, open on the right, its centroid in the gap
  const c = ring([0, 0], [10, 0], [10, 2], [2, 2], [2, 8], [10, 8], [10, 10], [0, 10]);
  const p = D.pointOnSurface({ type: "Polygon", coordinates: [c] });
  assert.ok(inside(p, c), String(p));
  assert.ok(p[0] < 2 + 1e-9 || p[1] < 2 || p[1] > 8, String(p));
});

test("the point on a polygon with a hole is not in the hole", () => {
  const outer = square(0, 0, 10), hole = square(2, 2, 6);
  const p = D.pointOnSurface({ type: "Polygon", coordinates: [outer, hole] });
  assert.ok(inside(p, outer) && !inside(p, hole), String(p));
});

test("the point on a MultiPolygon is in its largest part", () => {
  const small = square(0, 0, 1), big = square(20, 20, 5);
  const p = D.pointOnSurface({ type: "MultiPolygon", coordinates: [[small], [big]] });
  assert.ok(inside(p, big), String(p));
});

test("a geometry with no polygon has no point", () => {
  assert.strictEqual(D.pointOnSurface(null), null);
  assert.strictEqual(D.pointOnSurface({ type: "Point", coordinates: [1, 2] }), null);
});

const admin1 = D.admin1Finder({
  features: [
    { properties: { adm0_a3: "KEN", name: "Nairobi", name_en: "Nairobi City", postal: "NA" }, geometry: { type: "Polygon", coordinates: [square(0, 0, 10)] } },
    { properties: { adm0_a3: "KEN", name: "Hole", name_en: "", postal: "12" }, geometry: { type: "Polygon", coordinates: [square(20, 0, 10), square(22, 2, 2)] } },
    { properties: { adm0_a3: "UGA", name: "Central", name_en: "Central Region", postal: "C" }, geometry: { type: "Polygon", coordinates: [square(0, 0, 10)] } },
  ],
});

test("the province of a point comes from the country's own polygons, and a postal code of digits is no code", () => {
  assert.deepStrictEqual(admin1([5, 5], "KEN"), { name: "Nairobi City", code: "NA" });
  assert.deepStrictEqual(admin1([5, 5], "UGA"), { name: "Central Region", code: "C" });
  assert.deepStrictEqual(admin1([21, 1], "KEN"), { name: "Hole", code: "" });
  assert.strictEqual(admin1([23, 3], "KEN"), null);
  assert.strictEqual(admin1([50, 50], "KEN"), null);
  assert.strictEqual(admin1([5, 5], "XXX"), null);
});

test("a country's districts become rows, skipping any with no name or no polygon", () => {
  const collection = {
    features: [
      { properties: { shapeName: " Westlands ", shapeISO: "KE-01", shapeID: "a" }, geometry: { type: "Polygon", coordinates: [square(2, 2, 2)] } },
      { properties: { shapeName: "Eastlands", shapeISO: "", shapeID: "b" }, geometry: { type: "MultiPolygon", coordinates: [[square(40, 40, 1)]] } },
      { properties: { shapeName: "", shapeID: "c" }, geometry: { type: "Polygon", coordinates: [square(2, 2, 2)] } },
      { properties: { shapeName: "Nowhere", shapeID: "d" }, geometry: null },
    ],
  };
  const rows = D.districtRows(collection, "KEN", admin1);
  assert.strictEqual(rows.length, 2);
  assert.deepStrictEqual(rows[0], { name: "Westlands", id: "KE-01", admin1: "Nairobi City", admin1code: "NA", _lat: rows[0]._lat, _lon: rows[0]._lon });
  assert.ok(Math.abs(rows[0]._lat - 3) < 0.1 && Math.abs(rows[0]._lon - 3) < 0.1);
  assert.strictEqual(rows[1].id, "b");
  assert.strictEqual(rows[1].admin1, "");
  assert.strictEqual(rows[1].admin1code, "");
  for (const r of rows) assert.strictEqual(r._lat, Math.round(r._lat * 1000) / 1000);
  // No lookup given: no province
  assert.strictEqual(D.districtRows(collection, "KEN")[0].admin1, "");
});

test("the CSV has its header and quotes the cells that need it", () => {
  const csv = D.districtsCSV([
    { name: 'Say "Hi", Town', id: "X1", admin1: "A, B", admin1code: "AB", _lat: 1.5, _lon: -2 },
    { name: "Plain", id: "X2", admin1: "", admin1code: "", _lat: 0, _lon: 0 },
  ]);
  assert.strictEqual(csv, 'name,id,admin1,admin1code,_lat,_lon\n"Say ""Hi"", Town",X1,"A, B",AB,1.5,-2\nPlain,X2,,,0,0\n');
});

