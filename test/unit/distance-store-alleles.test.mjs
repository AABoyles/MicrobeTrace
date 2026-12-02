// Allele profiles' distances (#305) kept on disk as the sequences' are (#468): the allele
// worker writes, through a sync access handle, the very values alleleDistances gives; the scan
// finds the pairs between the threshold at load and a higher one; the cache key follows what
// decides the distances; and the session's reference to them is checked as loaded data.
import test from 'node:test';
import assert from 'node:assert';
import { cacheKey, manifestText, parseManifest, pairsIn, idsDigest } from '../../src/distance-store.js';
import { encodeProfiles, alleleDistances } from '../../src/alleles.js';
import { storeAlleleDistances } from '../../workers/compute-allele-links.js';
import { scanFile } from '../../workers/distance-cache.js';
import { MTSessionFormat } from '../../src/session-format.js';

const rows = [
  { id: 'a', calls: ['1', '1', '1', '1', '7'] },
  { id: 'b', calls: ['1', '2', '1', 'LNF', '7'] },
  { id: 'c', calls: ['2', '2', '2', '2', '8'] },
  { id: 'd', calls: ['0', '0', '0', '-', '7'] },
  { id: 'e', calls: ['1', '1', '3', '1', '9'] },
  { id: 'f', calls: ['2', '1', '1', '1', '7'] }
];

// A fake directory of files with sync access handles, as a worker has
function fakeDirectory() {
  const files = new Map();
  const make = () => {
    const file = { bytes: new Uint8Array(0) };
    file.handle = {
      async createSyncAccessHandle() {
        return {
          truncate(size) { file.bytes = file.bytes.slice(0, size); },
          write(data, { at }) {
            const src = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
            if (at + src.length > file.bytes.length) { const grown = new Uint8Array(at + src.length); grown.set(file.bytes); file.bytes = grown; }
            file.bytes.set(src, at);
            return src.length;
          },
          flush() {}, close() { file.closed = true; }
        };
      }
    };
    return file;
  };
  return { files, async getFileHandle(name) { if (!files.has(name)) files.set(name, make()); return files.get(name).handle; } };
}

test('an allele worker writes its run of rows, per metric, as alleleDistances gives them', async () => {
  const profile = encodeProfiles(rows, 5);
  const directory = fakeDirectory();
  const metrics = ['alleles', 'allele_fraction'];
  for (const missing of ['pairwise', 'absolute']) {
    const message = { profile, metrics, missing, minShared: 2, rowStart: 1, rowEnd: 4, files: ['a', 'b'] };
    assert.deepStrictEqual(await storeAlleleDistances(message, directory), { stored: true, encodings: ['f32', 'f32'] });
    const expected = alleleDistances(profile, { metrics, missing, minShared: 2, rowStart: 1, rowEnd: 4 });
    ['a', 'b'].forEach((f, m) => {
      const file = directory.files.get(f);
      const got = new Float32Array(file.bytes.buffer);
      assert.strictEqual(got.length, pairsIn(profile.n, 1, 4));
      assert.ok(file.closed);
      // (Object.is, so the NaN of a pair sharing too few loci matches NaN)
      Array.from(expected[m].distances).forEach((d, k) => assert.ok(Object.is(got[k], d), `${missing} ${f}[${k}]: ${got[k]} vs ${d}`));
    });
  }
  // d shares fewer than two called loci with the others, pairwise: no distance
  const pairwise = await storeAlleleDistances({ profile, metrics: ['alleles'], missing: 'pairwise', minShared: 2, rowStart: 0, rowEnd: 6, files: ['all'] }, directory);
  assert.ok(pairwise.stored);
  assert.ok(Array.from(new Float32Array(directory.files.get('all').bytes.buffer)).some(Number.isNaN));
  // Without sync access handles: as before #468
  const plain = { async getFileHandle() { return {}; } };
  assert.strictEqual((await storeAlleleDistances({ profile, metrics, missing: 'pairwise', minShared: 1, rowStart: 0, rowEnd: 6, files: ['a', 'b'] }, plain)).reason, 'unsupported');
});

test('the stored allele distances give the pairs between two thresholds that the higher one at load would have', async () => {
  const profile = encodeProfiles(rows, 5);
  const n = profile.n, splits = [0, 2, n];
  const directory = fakeDirectory();
  for (let x = 1; x < splits.length; x++) {
    const result = await storeAlleleDistances({ profile, metrics: ['alleles'], missing: 'pairwise', minShared: 1, rowStart: splits[x - 1], rowEnd: splits[x], files: ['run' + x] }, directory);
    assert.ok(result.stored);
  }
  const within = threshold => {
    const [r] = alleleDistances(profile, { metrics: ['alleles'], thresholds: [threshold] });
    return Array.from(r.distance, (d, k) => [r.source[k], r.target[k], d]);
  };
  // Kept up to 1 at load, then raised to 3: the scan gives the pairs from 1 to 3 (those at 1
  // again, which merge with the links kept)
  const found = [];
  for (let x = 1; x < splits.length; x++) {
    const part = await scanFile(new Blob([directory.files.get('run' + x).bytes]), { n, rowStart: splits[x - 1], rowEnd: splits[x], low: 1, high: 3 });
    found.push(...Array.from(part.distance, (d, k) => [part.source[k], part.target[k], d]));
  }
  const atLoad = within(1), raised = within(3);
  assert.ok(raised.length > atLoad.length);
  assert.ok(found.every(([, , d]) => d >= 1 && d <= 3));
  const key = ([i, j]) => i + ',' + j;
  assert.deepStrictEqual([...new Set([...atLoad, ...found].map(key))].sort(), raised.map(key).sort());
  // The same distances, too
  const byPair = new Map(raised.map(p => [key(p), p[2]]));
  found.forEach(p => assert.strictEqual(p[2], byPair.get(key(p))));
});

test('the allele cache key changes with the calls, their order, the missing-data policy and the fewest shared loci', async () => {
  const what = { kind: 'profiles', profile: encodeProfiles(rows, 5), missing: 'pairwise', minShared: 1 };
  const name = await cacheKey(what);
  assert.match(name, /^sha256-[0-9a-f]{64}$/);
  // The same profiles read again
  assert.strictEqual(await cacheKey({ ...what, profile: encodeProfiles(rows.map(r => ({ ...r, calls: [...r.calls] })), 5) }), name);
  assert.notStrictEqual(await cacheKey({ ...what, missing: 'absolute' }), name);
  assert.notStrictEqual(await cacheKey({ ...what, minShared: 2 }), name);
  assert.notStrictEqual(await cacheKey({ ...what, profile: encodeProfiles([...rows].reverse(), 5) }), name);
  const changed = rows.map((r, i) => i === 2 ? { ...r, calls: ['2', '2', '2', '2', '9'] } : r);
  assert.notStrictEqual(await cacheKey({ ...what, profile: encodeProfiles(changed, 5) }), name);
  assert.notStrictEqual(await cacheKey({ ...what, profile: encodeProfiles(rows, 6) }), name);
  // Its manifests name the rows' IDs, in order
  const ids = await idsDigest(['a', 'b']);
  assert.notStrictEqual(await idsDigest(['b', 'a']), ids);
  const text = manifestText({ metric: 'alleles', n: 6, splits: [0, 6], ids });
  assert.deepStrictEqual(parseManifest(text, 'alleles', 6), { metric: 'alleles', n: 6, splits: [0, 6], ids });
  // (A sequence entry's manifest is as it was)
  assert.deepStrictEqual(parseManifest(manifestText({ metric: 'tn93', n: 6, splits: [0, 6] }), 'tn93', 6), { metric: 'tn93', n: 6, splits: [0, 6] });
});

test('a session\'s reference to stored allele distances is checked as loaded data', () => {
  const session = distanceCache => ({ data: { nodes: [], links: [] }, distanceCache });
  const good = { name: 'sha256-' + 'a'.repeat(64), kind: 'profiles', ids: ['a', 'b'], missing: 'pairwise', minShared: 1, metrics: ['alleles', 'allele_fraction'] };
  assert.ok(MTSessionFormat.validate(session(good)).ok);
  assert.ok(MTSessionFormat.validate(session({ ...good, missing: 'absolute', minShared: 3 })).ok);
  for (const bad of [
    { ...good, kind: 'sequences' },
    { ...good, missing: 'other' },
    { ...good, minShared: 0 },
    { ...good, minShared: 1.5 },
    { ...good, mode: 'skip' },
    { ...good, name: 'x' },
    { ...good, ids: ['a'] },
    { ...good, metrics: ['../x'] }
  ]) assert.strictEqual(MTSessionFormat.validate(session(bad)).ok, false, JSON.stringify(bad));
});
