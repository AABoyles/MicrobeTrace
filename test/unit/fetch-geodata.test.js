// @ts-check
// The Docker image takes the map's detailed data from the release archive (#504): only plain files
// under the archive's geodata/ folder are written, by checked paths, however the archive is made.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { repoOf, geodataPath, extractGeodata } = require('../../scripts/fetch-geodata.js');

// One tar header and its data, as GNU tar writes them
function entry(name, data = '', type = '0') {
  const header = Buffer.alloc(512);
  const body = Buffer.from(data);
  header.write(name.slice(0, 100), 0);
  header.write('0000644\0', 100);
  header.write(body.length.toString(8).padStart(11, '0') + '\0', 124);
  header.write(type, 156);
  header.write('ustar\0', 257);
  header.write('        ', 148);
  let sum = 0;
  for (const b of header) sum += b;
  header.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
  return Buffer.concat([header, body, Buffer.alloc((512 - body.length % 512) % 512)]);
}
// A GNU long name ("L") record, then the entry it names
const longEntry = (name, data) => Buffer.concat([entry('././@LongLink', name + '\0', 'L'), entry(name.slice(0, 100), data)]);
const archive = parts => zlib.gzipSync(Buffer.concat([...parts, Buffer.alloc(1024)]));

test('the repository comes from package.json', () => {
  assert.strictEqual(repoOf({ repository: { url: 'git+https://github.com/aaboyles/MicrobeTrace.git' } }), 'aaboyles/MicrobeTrace');
  assert.strictEqual(repoOf({}), null);
});

test('only paths inside the archive\'s geodata/ folder are taken', () => {
  assert.strictEqual(geodataPath('microbetrace-1.0.0/geodata/manifest.json'), 'manifest.json');
  assert.strictEqual(geodataPath('microbetrace-1.0.0/geodata/5.1.2/land/0/0/0.json'), '5.1.2/land/0/0/0.json');
  assert.strictEqual(geodataPath('microbetrace-1.0.0/index.html'), null);
  assert.strictEqual(geodataPath('geodata/manifest.json'), null);
  assert.strictEqual(geodataPath('microbetrace-1.0.0/geodata/../server.js'), null);
  assert.strictEqual(geodataPath('microbetrace-1.0.0/geodata/'), null);
});

test('an archive gives its geodata files, and nothing else', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'geodata-'));
  const deep = 'microbetrace-1.0.0/geodata/5.1.2/' + 'admin1/'.repeat(14) + '0.json';
  const files = extractGeodata(archive([
    entry('microbetrace-1.0.0/index.html', '<!doctype html>'),
    entry('microbetrace-1.0.0/geodata/', '', '5'),
    entry('microbetrace-1.0.0/geodata/manifest.json', '{"format":1}'),
    entry('microbetrace-1.0.0/geodata/5.1.2/land/0/0/0.json', '{"type":"FeatureCollection","features":[]}'),
    entry('microbetrace-1.0.0/geodata/../escape.txt', 'no'),
    entry('microbetrace-1.0.0/geodata/link', '', '2'),
    longEntry(deep, '[]')
  ]), dir);
  assert.strictEqual(files, 3);
  assert.strictEqual(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'), '{"format":1}');
  assert.ok(fs.existsSync(path.join(dir, '5.1.2/land/0/0/0.json')));
  assert.ok(fs.existsSync(path.join(dir, deep.slice('microbetrace-1.0.0/geodata/'.length))));
  assert.ok(!fs.existsSync(path.join(dir, 'index.html')));
  assert.ok(!fs.existsSync(path.join(dir, 'link')));
  assert.ok(!fs.existsSync(path.join(path.dirname(dir), 'escape.txt')));
  fs.rmSync(dir, { recursive: true, force: true });
});
