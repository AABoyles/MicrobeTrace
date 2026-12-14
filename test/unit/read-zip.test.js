// @ts-check
// Unit tests for scripts/read-zip.js, which reads the Census Bureau's zip archives for
// `node scripts/build-geodata.js --base`. The archives are made here, byte by byte.
// Run with: npm test
const test = require("node:test");
const assert = require("node:assert");
const zlib = require("zlib");
const { readZip } = require("../../scripts/read-zip.js");

// A zip archive of the files given, the first stored and the rest deflated
function zip(files) {
  const locals = [], centrals = [];
  let offset = 0;
  Object.entries(files).forEach(([name, data], i) => {
    const method = i === 0 ? 0 : 8, body = method ? zlib.deflateRawSync(data) : data, n = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(n.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(n.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, n, body);
    centrals.push(central, n);
    offset += 30 + n.length + body.length;
  });
  const directory = Buffer.concat(centrals), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

test("a zip archive's files are read, stored or deflated", () => {
  const files = readZip(zip({ "a.txt": Buffer.from("plain"), "b.txt": Buffer.from("squeezed ".repeat(50)) }));
  assert.deepStrictEqual(Object.keys(files), ["a.txt", "b.txt"]);
  assert.strictEqual(files["a.txt"].toString(), "plain");
  assert.strictEqual(files["b.txt"].toString(), "squeezed ".repeat(50));
  assert.throws(() => readZip(Buffer.from("not a zip at all, not at all, not at all")), /Not a zip/);
});
