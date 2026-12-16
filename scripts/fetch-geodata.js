// @ts-check
// Puts the map's detailed data (geodata/, #504) in place from this version's release archive, for
// builds that don't make it themselves: the Docker image. The data is made in one place only, by
// scripts/build-geodata.js in the release workflow (package.yml), which packs it into
// microbetrace-<version>.tar.gz; this takes it from there.
//
//   node scripts/fetch-geodata.js [--repo owner/name] [--tag vX.Y.Z]
//
// The archive is checked against the SHA-256 digest GitHub records for the release asset, and only
// files under its geodata/ folder are written, each by a checked relative path (no "..", no absolute
// path, no links), up to a size cap. When there is no release for this version (a build of unreleased
// code, as in CI), no archive, no digest or no network, it says why and leaves the placeholder
// manifest, so the build goes on and the map uses its base layer.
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

async function main() {
  const options = args(process.argv.slice(2));
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  const repo = options.repo || repoOf(pkg);
  const tag = options.tag || "v" + pkg.version;
  const asset = "microbetrace-" + pkg.version + ".tar.gz";
  const dir = path.join(root, "geodata");
  const skip = reason => {
    console.warn("fetch-geodata: " + reason + ", so the map will use its base layer only.");
    writePlaceholder(dir);
  };
  if (!repo) return skip("no GitHub repository in package.json");
  let release;
  try {
    const response = await fetch(`https://api.github.com/repos/${repo}/releases/tags/${encodeURIComponent(tag)}`,
      { headers: { "User-Agent": USER_AGENT, Accept: "application/vnd.github+json" } });
    if (!response.ok) return skip(`there is no release ${tag} (HTTP ${response.status})`);
    release = await response.json();
  } catch (error) {
    return skip("GitHub could not be reached (" + error.message + ")");
  }
  const found = (release.assets || []).find(a => a.name === asset);
  if (!found) return skip(`release ${tag} has no ${asset}`);
  const digest = /^sha256:([0-9a-f]{64})$/.exec(found.digest || "");
  if (!digest) return skip(`${asset} has no SHA-256 digest to check it against`);
  if (found.size > MAX_BYTES) return skip(`${asset} is larger than ${MAX_BYTES} bytes`);
  const response = await fetch(found.browser_download_url, { headers: { "User-Agent": USER_AGENT } });
  if (!response.ok) return skip(`${asset} could not be downloaded (HTTP ${response.status})`);
  const gzipped = Buffer.from(await response.arrayBuffer());
  const hash = crypto.createHash("sha256").update(gzipped).digest("hex");
  if (hash !== digest[1]) throw new Error(`${asset} doesn't match its recorded SHA-256: refusing it`);
  fs.rmSync(dir, { recursive: true, force: true });
  const files = extractGeodata(gzipped, dir);
  if (!files || !fs.existsSync(path.join(dir, "manifest.json"))) {
    fs.rmSync(dir, { recursive: true, force: true });
    return skip(`${asset} has no geodata/ with a manifest`);
  }
  console.log(`fetch-geodata: ${files} files from ${asset} (${tag})`);
}

if (require.main === module) main().catch(error => { console.error(error); process.exit(1); });

module.exports = { repoOf, geodataPath, tarEntries, extractGeodata };
