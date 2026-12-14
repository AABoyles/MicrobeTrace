// @ts-check
// Reads the files in a zip archive, for scripts/build-geodata.js --base, which gets the Census
// Bureau's gazetteer files zipped. Only what those archives use: no ZIP64 and no encryption.
// Node's zlib inflates.
const zlib = require("zlib");

// The files in a zip archive, as { name: Buffer }
function readZip(buffer) {
  // The end of the central directory is the last thing in the file, before a comment of up to 64 KB
  let end = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 22 - 65535); i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw new Error("Not a zip archive");
  const count = buffer.readUInt16LE(end + 10);
  let at = buffer.readUInt32LE(end + 16);
  const files = {};
  for (let n = 0; n < count; n++) {
    if (buffer.readUInt32LE(at) !== 0x02014b50) throw new Error("A broken zip directory");
    const method = buffer.readUInt16LE(at + 10), size = buffer.readUInt32LE(at + 20);
    const nameLength = buffer.readUInt16LE(at + 28), extra = buffer.readUInt16LE(at + 30), comment = buffer.readUInt16LE(at + 32);
    const local = buffer.readUInt32LE(at + 42);
    const name = buffer.toString("utf8", at + 46, at + 46 + nameLength);
    if (buffer.readUInt32LE(local) !== 0x04034b50) throw new Error("A broken zip entry: " + name);
    const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    const data = buffer.subarray(start, start + size);
    if (method === 0) files[name] = data;
    else if (method === 8) files[name] = zlib.inflateRawSync(data);
    else throw new Error("Zip method " + method + " isn't supported: " + name);
    at += 46 + nameLength + extra + comment;
  }
  return files;
}

module.exports = { readZip };
