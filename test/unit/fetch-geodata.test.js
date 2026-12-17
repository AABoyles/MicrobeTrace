// @ts-check
// The Docker image takes the map's detailed data from the release archive (#504): only plain files
// under the archive's geodata/ folder are written, by checked paths, however the archive is made.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { repoOf, geodataPath, extractGeodata, fetchGeodata } = require('../../scripts/fetch-geodata.js');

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

// The strict and lenient paths of fetchGeodata (#608): a fake fetch answers the release API and the
// archive's download URL, and warnings are collected instead of printed
const REPO = 'aaboyles/MicrobeTrace';
const API = `https://api.github.com/repos/${REPO}/releases/tags/v1.0.0`;
const DOWNLOAD = 'https://github.com/aaboyles/MicrobeTrace/releases/download/v1.0.0/microbetrace-1.0.0.tar.gz';
const GOOD = archive([entry('microbetrace-1.0.0/geodata/manifest.json', '{"format":1,"layers":{}}')]);
const digestOf = buffer => 'sha256:' + crypto.createHash('sha256').update(buffer).digest('hex');
const reply = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
  arrayBuffer: async () => body,
});
// routes: { api: { status, body } | Error, download: { status, body } | Error }
function fakeFetch({ api, download }) {
  return async url => {
    const route = url === API ? api : download;
    if (route instanceof Error) throw route;
    return reply(route.status, route.body);
  };
}
const releaseWith = assets => ({ status: 200, body: { tag_name: 'v1.0.0', assets } });
const goodAsset = { name: 'microbetrace-1.0.0.tar.gz', size: GOOD.length, digest: digestOf(GOOD), browser_download_url: DOWNLOAD };
const download = { status: 200, body: GOOD };

async function run(options, routes) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'geodata-fetch-'));
  const warnings = [];
  try {
    const result = await fetchGeodata({ repo: REPO, tag: 'v1.0.0', version: '1.0.0', dir, warn: m => warnings.push(m), fetchImpl: fakeFetch(routes), ...options });
    return { result, warnings, dir, manifest: fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8') };
  } finally {
    // Read before the caller looks, so the directory is removed here for every case
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
const cases = { strict: true, lenient: false };

for (const [mode, strict] of Object.entries(cases)) {
  test(`a release that is fetched and verified gives its data (${mode})`, async () => {
    const { result, manifest } = await run({ strict }, { api: releaseWith([goodAsset]), download });
    assert.deepStrictEqual(result, { files: 1 });
    assert.strictEqual(manifest, '{"format":1,"layers":{}}');
  });

  test(`no release for the version is the placeholder, not an error (${mode})`, async () => {
    const { result, warnings, manifest } = await run({ strict }, { api: { status: 404, body: {} }, download });
    assert.strictEqual(result, null);
    assert.ok(warnings.some(w => /no release v1\.0\.0/.test(w)));
    assert.match(manifest, /"layers":null/);
  });

  test(`a release without its archive, digest or size limit fails only when strict (${mode})`, async () => {
    const noAsset = releaseWith([]);
    const noDigest = releaseWith([{ ...goodAsset, digest: null }]);
    const tooBig = releaseWith([{ ...goodAsset, size: 2 * 1024 * 1024 * 1024 }]);
    for (const api of [noAsset, noDigest, tooBig]) {
      if (strict) await assert.rejects(run({ strict }, { api, download }), /#608/);
      else {
        const { result, manifest } = await run({ strict }, { api, download });
        assert.strictEqual(result, null);
        assert.match(manifest, /"layers":null/);
      }
    }
  });

  test(`GitHub unreachable, refusing or without the download fails only when strict (${mode})`, async () => {
    const routes = [
      { api: new Error('getaddrinfo ENOTFOUND api.github.com'), download },
      { api: { status: 403, body: {} }, download },
      { api: releaseWith([goodAsset]), download: { status: 500, body: null } },
      { api: releaseWith([goodAsset]), download: new Error('socket hang up') },
    ];
    for (const r of routes) {
      if (strict) await assert.rejects(run({ strict }, r), /#608/);
      else {
        const { result, manifest } = await run({ strict }, r);
        assert.strictEqual(result, null);
        assert.match(manifest, /"layers":null/);
      }
    }
  });

  test(`an archive that fails its digest is refused in either mode (${mode})`, async () => {
    const tampered = { ...goodAsset, digest: 'sha256:' + '0'.repeat(64) };
    await assert.rejects(run({ strict }, { api: releaseWith([tampered]), download }), /doesn't match its recorded SHA-256/);
  });

  test(`an archive with no manifest fails only when strict (${mode})`, async () => {
    const empty = archive([entry('microbetrace-1.0.0/index.html', '<!doctype html>')]);
    const asset = { ...goodAsset, size: empty.length, digest: digestOf(empty) };
    const routes = { api: releaseWith([asset]), download: { status: 200, body: empty } };
    if (strict) await assert.rejects(run({ strict }, routes), /#608/);
    else assert.strictEqual((await run({ strict }, routes)).result, null);
  });
}

test('a strict build with no GitHub repository fails, and a lenient one keeps the placeholder', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'geodata-fetch-'));
  try {
    await assert.rejects(fetchGeodata({ repo: null, tag: 'v1.0.0', version: '1.0.0', dir, strict: true, warn() {} }), /no GitHub repository/);
    assert.strictEqual(await fetchGeodata({ repo: null, tag: 'v1.0.0', version: '1.0.0', dir, strict: false, warn() {} }), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a token, when given, goes only to the API call, never to the download', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'geodata-fetch-'));
  const seen = [];
  const inner = fakeFetch({ api: releaseWith([goodAsset]), download });
  try {
    for (const token of ['secret-token', undefined]) {
      await fetchGeodata({
        repo: REPO, tag: 'v1.0.0', version: '1.0.0', dir, strict: true, token, warn() {},
        fetchImpl: async (url, init) => { seen.push({ url, auth: init?.headers?.Authorization }); return inner(url); },
      });
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  assert.deepStrictEqual(seen.map(s => [s.url === API, s.auth]), [
    [true, 'Bearer secret-token'], [false, undefined], [true, undefined], [false, undefined],
  ]);
});
