// @ts-check
// Puts the map's detailed data (geodata/, #504) in place from this version's release archive, for
// builds that don't make it themselves: the Docker image. The data is made in one place only, by
// scripts/build-geodata.js in the release workflow (package.yml), which packs it into
// microbetrace-<version>.tar.gz; this takes it from there.
//
//   node scripts/fetch-geodata.js [--repo owner/name] [--tag vX.Y.Z] [--strict]
//
// The archive is checked against the SHA-256 digest GitHub records for the release asset, and only
// files under its geodata/ folder are written, each by a checked relative path (no "..", no absolute
// path, no links), up to a size cap. With no release for this version (a build of unreleased code, as
// in CI), the placeholder manifest is left and the map uses its base layer. Otherwise, with --strict
// (the Docker image's GEODATA=release, #608), any failure to fetch and verify the release is an
// error; without it (a development build) the failure is a warning and the placeholder is left.
"use strict";
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const crypto = require("crypto");

const root = path.join(__dirname, "..");
const { writePlaceholder } = require("./build-geodata.js");

// Far above the ~170 MB the data takes (#504's limit is 700 MB): a guard against a bad archive
const MAX_BYTES = 1024 * 1024 * 1024;
const USER_AGENT = "microbetrace-build";

const args = argv => {
  const out = {};
  for (let i = 0; i < argv.length; i++) if (argv[i].startsWith("--")) out[argv[i].slice(2)] = argv[i + 1];
  return out;
};

// The repository's owner/name, from package.json's repository URL
function repoOf(pkg) {
  const url = (pkg.repository && (pkg.repository.url || pkg.repository)) || "";
  const m = /github\.com[/:]([^/]+\/[^/.]+)(?:\.git)?$/.exec(String(url));
  return m ? m[1] : null;
}

// A path in the archive, as the path to write under geodata/, or null when it is not a plain file
// path inside the archive's geodata/ folder. Archives are "<name>/geodata/...".
function geodataPath(name) {
  const parts = name.split("/").filter(p => p !== "" && p !== ".");
  const at = parts.indexOf("geodata");
  if (at !== 1) return null;
  const rest = parts.slice(at + 1);
  if (!rest.length || rest.some(p => p === ".." || p.includes("\\") || p.includes("\0"))) return null;
  return rest.join("/");
}

// Reads a tar stream's entries: { name, type, data }. Understands ustar names with a prefix, GNU
// long names ("L") and pax path records ("x"); skips global pax headers ("g").
function* tarEntries(buffer) {
  let longName = null, paxPath = null;
  for (let offset = 0; offset + 512 <= buffer.length;) {
    const header = buffer.subarray(offset, offset + 512);
    if (header.every(b => b === 0)) break;
    const field = (start, length) => header.subarray(start, start + length).toString("utf8").replace(/\0.*$/s, "");
    const size = parseInt(field(124, 12).trim() || "0", 8);
    const type = field(156, 1) || "0";
    const prefix = field(345, 155);
    let name = (prefix ? prefix + "/" : "") + field(0, 100);
    const data = buffer.subarray(offset + 512, offset + 512 + size);
    offset += 512 + Math.ceil(size / 512) * 512;
    if (type === "L") { longName = data.toString("utf8").replace(/\0.*$/s, ""); continue; }
    if (type === "x") {
      const m = /\d+ path=([^\n]*)\n/.exec(data.toString("utf8"));
      paxPath = m ? m[1] : null;
      continue;
    }
    if (type === "g") continue;
    if (paxPath) name = paxPath; else if (longName) name = longName;
    longName = paxPath = null;
    yield { name, type, data };
  }
}

// Writes the archive's geodata/ files into dir. Returns how many files were written.
function extractGeodata(gzipped, dir) {
  const tar = zlib.gunzipSync(gzipped, { maxOutputLength: MAX_BYTES });
  let files = 0;
  for (const entry of tarEntries(tar)) {
    // Regular files only: no links, devices or directories (directories are made as needed)
    if (entry.type !== "0" && entry.type !== "\0") continue;
    const rel = geodataPath(entry.name);
    if (!rel) continue;
    const target = path.join(dir, rel);
    if (!target.startsWith(dir + path.sep)) continue;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, entry.data);
    files++;
  }
  return files;
}

// Puts the map's data in place from the release for this version, and returns { files } when it
// did. With no release for the version (a build of unreleased code, as in CI), the placeholder
// manifest is written and null is returned: that is not an error in any build. Any other failure
// (no GitHub repository, GitHub unreachable or refusing, a release without its archive, digest or
// manifest) is an error when strict (GEODATA=release, --strict; #608), where a release exists and
// its map data must be in the image, and only a warning when lenient, the development default,
// which writes the placeholder. A digest that doesn't match is always an error. fetchImpl and warn
// are fetch and console.warn unless a test gives others.
async function fetchGeodata({ repo, tag, version, dir, strict, token, fetchImpl = fetch, warn = console.warn }) {
  const asset = "microbetrace-" + version + ".tar.gz";
  const skip = reason => {
    if (strict) throw new Error("fetch-geodata: " + reason + ". A strict build (GEODATA=release) needs this release's map data, so it fails rather than leave the map without counties, ZIP codes and districts (#608).");
    warn("fetch-geodata: " + reason + ", so the map will use its base layer only.");
    writePlaceholder(dir);
    return null;
  };
  if (!repo) return skip("no GitHub repository in package.json");
  let release;
  try {
    // A token, when the build has one, lifts the API's limit of 60 calls an hour per address, which
    // shared CI runners can use up; a strict build would then fail for no fault of the release (#608).
    /** @type {Record<string, string>} */
    const headers = { "User-Agent": USER_AGENT, Accept: "application/vnd.github+json" };
    if (token) headers.Authorization = "Bearer " + token;
    const response = await fetchImpl(`https://api.github.com/repos/${repo}/releases/tags/${encodeURIComponent(tag)}`, { headers });
    if (response.status === 404) {
      // No release for this version: unreleased code, so the placeholder in every build
      warn(`fetch-geodata: there is no release ${tag}, so the map will use its base layer only.`);
      writePlaceholder(dir);
      return null;
    }
    if (!response.ok) return skip(`GitHub would not give release ${tag} (HTTP ${response.status})`);
    release = await response.json();
  } catch (error) {
    return skip("GitHub could not be reached (" + error.message + ")");
  }
  const found = (release.assets || []).find(a => a.name === asset);
  if (!found) return skip(`release ${tag} has no ${asset}`);
  const digest = /^sha256:([0-9a-f]{64})$/.exec(found.digest || "");
  if (!digest) return skip(`${asset} has no SHA-256 digest to check it against`);
  if (found.size > MAX_BYTES) return skip(`${asset} is larger than ${MAX_BYTES} bytes`);
  let gzipped;
  try {
    const response = await fetchImpl(found.browser_download_url, { headers: { "User-Agent": USER_AGENT } });
    if (!response.ok) return skip(`${asset} could not be downloaded (HTTP ${response.status})`);
    gzipped = Buffer.from(await response.arrayBuffer());
  } catch (error) {
    return skip(`${asset} could not be downloaded (${error.message})`);
  }
  const hash = crypto.createHash("sha256").update(gzipped).digest("hex");
  if (hash !== digest[1]) throw new Error(`${asset} doesn't match its recorded SHA-256: refusing it`);
  fs.rmSync(dir, { recursive: true, force: true });
  const files = extractGeodata(gzipped, dir);
  if (!files || !fs.existsSync(path.join(dir, "manifest.json"))) {
    fs.rmSync(dir, { recursive: true, force: true });
    return skip(`${asset} has no geodata/ with a manifest`);
  }
  return { files };
}

async function main() {
  const argv = process.argv.slice(2);
  const options = args(argv);
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  const result = await fetchGeodata({
    repo: options.repo || repoOf(pkg),
    tag: options.tag || "v" + pkg.version,
    version: pkg.version,
    dir: path.join(root, "geodata"),
    strict: argv.includes("--strict"),
    token: process.env.GITHUB_TOKEN || process.env.GH_TOKEN,
  });
  if (result) console.log(`fetch-geodata: ${result.files} files from microbetrace-${pkg.version}.tar.gz (${options.tag || "v" + pkg.version})`);
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exit(1); });

module.exports = { repoOf, geodataPath, tarEntries, extractGeodata, fetchGeodata };
