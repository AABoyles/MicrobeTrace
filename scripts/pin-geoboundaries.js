// @ts-check
// Pins the geoBoundaries districts the map places nodes by (#522): reads geoBoundaries' list of
// gbOpen admin level 2 boundaries, keeps the countries whose licence asks for no more than
// attribution (scripts/districts.js, licenceAllowed) and isn't the US (data/counties.csv has its
// counties), downloads each one's simplified GeoJSON and writes scripts/geoboundaries.json: each
// file's URL, SHA-256, licence and source. scripts/build-geodata.js --base then builds
// data/districts/ from exactly those files, checking each hash, so a changed or vanished file is
// an error rather than a silent change. Run it to move to a newer geoBoundaries release:
//
//   node scripts/pin-geoboundaries.js                 (from geoboundaries.org)
//   node scripts/pin-geoboundaries.js --api FILE --from DIR
//                                                     (the list saved as FILE, and files already
//                                                      downloaded to DIR as ISO.geojson)
//
// The files are kept in .cache/geoboundaries/, where the build looks first.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { licenceAllowed } = require("./districts.js");

const root = path.join(__dirname, "..");
const API = "https://www.geoboundaries.org/api/current/gbOpen/ALL/ADM2/";
const SNAPSHOT = /^https:\/\/www\.geoboundaries\.org\/data\/snapshots\/([0-9a-f]{64})\/gbOpen\/([A-Z]{3})\/ADM2\/geoBoundaries-[A-Z]{3}-ADM2_simplified\.geojson$/;

async function main() {
  const argv = process.argv.slice(2);
  const option = name => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; };
  const listFile = option("--api"), from = option("--from");
  const list = listFile ? JSON.parse(fs.readFileSync(listFile, "utf8")) : await (await fetch(API)).json();
  if (!Array.isArray(list)) throw new Error("geoBoundaries' list isn't a list");
  const files = {};
  let snapshot = null;
  for (const entry of list.sort((a, b) => String(a.boundaryISO).localeCompare(String(b.boundaryISO)))) {
    const iso = entry.boundaryISO, url = entry.simplifiedGeometryGeoJSON;
    if (iso === "USA" || !licenceAllowed(entry.boundaryLicense)) continue;
    const match = SNAPSHOT.exec(String(url));
    if (!match || match[2] !== iso) throw new Error("An unexpected download URL for " + iso + ": " + url);
    snapshot = snapshot || match[1];
    const cache = path.join(root, ".cache/geoboundaries", match[1]);
    fs.mkdirSync(cache, { recursive: true });
    const file = path.join(cache, iso + ".geojson");
    if (!fs.existsSync(file)) {
      const local = from && path.join(from, iso + ".geojson");
      if (local && fs.existsSync(local)) fs.copyFileSync(local, file);
      else {
        console.log("Downloading " + url);
        const response = await fetch(url);
        if (!response.ok) throw new Error(url + ": HTTP " + response.status);
        fs.writeFileSync(file, Buffer.from(await response.arrayBuffer()));
      }
    }
    files[iso] = {
      url,
      sha256: crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"),
      licence: String(entry.boundaryLicense || ""),
      source: String(entry.boundarySource || ""),
      sourceURL: String(entry.boundarySourceURL || entry.licenseSource || ""),
    };
  }
  const out = { snapshot, api: API, pinned: new Date().toISOString().slice(0, 10), files };
  fs.writeFileSync(path.join(__dirname, "geoboundaries.json"), JSON.stringify(out, null, 2) + "\n");
  console.log("scripts/geoboundaries.json: " + Object.keys(files).length + " countries");
}

main().catch(error => {
  console.error(error.message);
  process.exit(1);
});
