// Stashes keep their sequences apart, once, in the origin-private file system (#469),
// through the OPFS store that #468 can share. OPFS and IndexedDB are faked here.
import test from 'node:test';
import assert from 'node:assert';
import { createStashes, splitSession, joinSession, storedName, parseParts, partsText } from '../../src/stashes.js';
import { openStore, contentName, isContentName, hasRoom, deleteAppDirectory, APP_DIRECTORY } from '../../src/opfs-store.js';
import { deleteOwnedStorage } from '../../src/owned-storage.js';
import { MTSessionFormat } from '../../src/session-format.js';
import { keepSource, releaseTexts, releasedBlob } from '../../src/file-source.js';

// A fake FileSystemDirectoryHandle: a tree of Maps, with files as { bytes, lastModified }
let clock = 1;
function fakeDirectory(name = '') {
  const entries = new Map();
  const notFound = () => Object.assign(new Error('not found'), { name: 'NotFoundError' });
  const dir = {
    kind: 'directory', name, entries: async function* () { yield* entries.entries(); },
    async getDirectoryHandle(n, { create = false } = {}) {
      if (!entries.has(n)) { if (!create) throw notFound(); entries.set(n, fakeDirectory(n)); }
      return entries.get(n);
    },
    async getFileHandle(n, { create = false } = {}) {
      if (!entries.has(n)) { if (!create) throw notFound(); entries.set(n, fakeFile(n)); }
      return entries.get(n);
    },
    async removeEntry(n) { if (!entries.delete(n)) throw notFound(); },
    _entries: entries
  };
  return dir;
}
function fakeFile(name) {
  const file = {
    kind: 'file', name, bytes: new Uint8Array(0), lastModified: clock++, failWrites: false,
    async getFile() {
      const bytes = file.bytes;
      return { size: bytes.byteLength, lastModified: file.lastModified, text: async () => new TextDecoder().decode(bytes), arrayBuffer: async () => bytes.buffer };
    },
    async createWritable() {
      let pending = null;
      return {
        write: async data => {
          if (fakeFile.failWrites) throw Object.assign(new Error('full'), { name: 'QuotaExceededError' });
          pending = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data);
        },
        close: async () => { file.bytes = pending; file.lastModified = clock++; },
        abort: async () => {}
      };
    }
  };
  return file;
}
fakeFile.failWrites = false;

const fakeEnv = (root = fakeDirectory()) => ({
  crypto: globalThis.crypto,
  navigator: { storage: { getDirectory: async () => root, estimate: async () => ({ usage: 0, quota: 1e9 }) } },
  root
});
const fakeDb = () => {
  const m = new Map();
  return { m, getItem: async k => m.get(k), setItem: async (k, v) => { m.set(k, v); }, removeItem: async k => { m.delete(k); }, keys: async () => [...m.keys()] };
};
const blobDir = env => env.root._entries.get(APP_DIRECTORY)._entries.get('stash-sequences')._entries;

// A live-looking session: data with a toJSON, as MT.sessionJSON stringifies it
function liveSession() {
  const data = {
    nodes: [{ _id: 'a', seq: 'ACGT', visible: true }, { _id: 'b', seq: 'ACGA' }, { _id: 'c', cluster: 2 }],
    links: [{ source: 'a', target: 'b', distance: 0.25 }],
    nodeFields: ['_id', 'seq'], linkFields: ['distance']
  };
  Object.defineProperty(data, 'toJSON', { value() { return Object.assign({}, this); } });
  return { data, files: [{ name: 'a.fasta', contents: '>a\nACGT\n' }, { name: 'b.xlsx', contents: new Uint8Array([1, 2]).buffer }], style: { widgets: { x: 1 } } };
}
const stringify = s => JSON.stringify(s);

test('a session splits into the rest and its sequences, and joins again', () => {
  const live = liveSession();
  const { stripped, parts } = splitSession(live);
  assert.deepStrictEqual(parts.ids, ['a', 'b', 'c']);
  assert.deepStrictEqual(parts.seqs, ['ACGT', 'ACGA', null]);
  assert.deepStrictEqual(parts.files, ['>a\nACGT\n', null]);
  // The live session is untouched
  assert.strictEqual(live.data.nodes[0].seq, 'ACGT');
  assert.strictEqual(live.files[0].contents, '>a\nACGT\n');
  stripped.stored.sequences = 'sha256-' + '0'.repeat(64);
  const text = JSON.stringify(stripped);
  assert.ok(!text.includes('ACGT'));
  assert.strictEqual(storedName(text), 'sha256-' + '0'.repeat(64));
  const joined = joinSession(JSON.parse(text), parseParts(partsText(parts)));
  assert.strictEqual(joined.stored, undefined);
  assert.deepStrictEqual(joined.data.nodes.map(n => n.seq), ['ACGT', 'ACGA', undefined]);
  assert.strictEqual(joined.files[0].contents, '>a\nACGT\n');
  assert.strictEqual(joined.data.nodes[0].visible, true);
});

test("the network's copies of the nodes lose their sequences too, and get them back", () => {
  const live = liveSession();
  live.network = { allPinned: false, nodes: [{ _id: 'a', seq: 'ACGT', x: 1 }, { _id: 'b', seq: 'OTHER', x: 2 }], timelineNodes: [{ _id: 'b', seq: 'ACGA' }] };
  const { stripped, parts } = splitSession(live);
  assert.strictEqual(live.network.nodes[0].seq, 'ACGT');
  stripped.stored.sequences = 'sha256-' + '0'.repeat(64);
  const saved = JSON.parse(JSON.stringify(stripped));
  assert.strictEqual(saved.network.nodes[0].seq, undefined);
  // (One that differs from its node's is kept as it is)
  assert.strictEqual(saved.network.nodes[1].seq, 'OTHER');
  assert.strictEqual(saved.network.timelineNodes[0].seq, undefined);
  const joined = joinSession(saved, parts);
  assert.deepStrictEqual(joined.network, live.network);
});

test('a session with no sequences is not split', () => {
  assert.strictEqual(splitSession({ data: { nodes: [{ _id: 'a' }], links: [] }, files: [] }).stripped, null);
});

test('sequences that do not match the stash are refused, not mixed up', () => {
  const { stripped, parts } = splitSession(liveSession());
  const saved = JSON.parse(JSON.stringify(stripped));
  saved.data.nodes[1]._id = 'z';
  assert.throws(() => joinSession(saved, parts), /don't match/);
  assert.throws(() => parseParts('{"format":"other"}'), /damaged/);
  assert.throws(() => parseParts('not json'), /damaged/);
});

test('both stash forms pass validation, and a malformed reference does not', () => {
  const live = liveSession();
  const inline = JSON.parse(JSON.stringify(live));
  assert.strictEqual(MTSessionFormat.validate(inline).ok, true);
  const { stripped } = splitSession(live);
  stripped.stored.sequences = 'sha256-' + 'a'.repeat(64);
  assert.strictEqual(MTSessionFormat.validate(JSON.parse(JSON.stringify(stripped))).ok, true);
  for (const stored of ['x', { sequences: '../../etc' }, { sequences: 'sha256-' + 'A'.repeat(64) }, { sequences: 'sha256-' + 'a'.repeat(63) }, { sequences: 'sha256-' + 'a'.repeat(64), other: 1 }, null]) {
    assert.strictEqual(MTSessionFormat.validate(Object.assign({}, inline, { stored })).ok, false, JSON.stringify(stored));
  }
});

test('storedName reads only a reference at the very start', () => {
  const name = 'sha256-' + 'b'.repeat(64);
  assert.strictEqual(storedName('{"stored":{"sequences":"' + name + '"},"data":{}}'), name);
  assert.strictEqual(storedName('{"data":{"x":"{\\"stored\\":{\\"sequences\\":\\"' + name + '\\"}}"}}'), null);
  assert.strictEqual(storedName('{"stored":{"sequences":"' + name + 'x"}}'), null);
  assert.strictEqual(storedName(undefined), null);
});

test('stashes share one file of sequences, recall with them, and clean up only unused files', async () => {
  const env = fakeEnv(), db = fakeDb();
  const stashes = createStashes({ db, env });
  const live = liveSession();
  const one = await stashes.save('stash-1-one', live, stringify);
  const two = await stashes.save('stash-2-two', live, stringify);
  assert.ok(isContentName(one.stored));
  assert.strictEqual(one.stored, two.stored);
  assert.strictEqual(blobDir(env).size, 1);
  assert.ok(!db.m.get('stash-1-one').includes('ACGT'));
  // Recalled with its sequences back
  const recalled = await stashes.parse(db.m.get('stash-1-one'));
  assert.deepStrictEqual(recalled.data.nodes.map(n => n.seq), ['ACGT', 'ACGA', undefined]);
  assert.strictEqual(MTSessionFormat.validate(recalled).ok, true);
  // Another dataset, another file
  const other = liveSession();
  other.data.nodes[0].seq = 'TTTT';
  const three = await stashes.save('stash-3-three', other, stringify);
  assert.notStrictEqual(three.stored, one.stored);
  assert.strictEqual(blobDir(env).size, 2);
  // Deleting one of two stashes of a file keeps it; deleting the last removes it
  await db.removeItem('stash-1-one');
  assert.deepStrictEqual(await stashes.cleanup(), []);
  await db.removeItem('stash-2-two');
  assert.deepStrictEqual(await stashes.cleanup(), [one.stored]);
  assert.deepStrictEqual([...blobDir(env).keys()], [three.stored]);
  // Unless it is held (a deletion that can still be undone)
  const release = stashes.hold(db.m.get('stash-3-three'));
  await db.removeItem('stash-3-three');
  assert.deepStrictEqual(await stashes.cleanup(), []);
  release();
  assert.deepStrictEqual(await stashes.cleanup(), [three.stored]);
});

test('an unchanged session is not hashed or written again', async () => {
  const env = fakeEnv(), db = fakeDb();
  const stashes = createStashes({ db, env });
  const live = liveSession();
  const first = await stashes.stashText(live, stringify);
  const file = blobDir(env).get(first.stored);
  const written = file.lastModified;
  const again = await stashes.stashText(live, stringify);
  assert.strictEqual(again.text, first.text);
  assert.strictEqual(file.lastModified, written);
});

test('a file whose text the page let go is stashed from its File, and compared without reading it (#502)', async () => {
  const env = fakeEnv(), db = fakeDb();
  const stashes = createStashes({ db, env });
  const text = '>a\nACGT\n'.repeat(10);
  const live = liveSession();
  live.files[0] = { name: 'a.fasta', contents: text };
  keepSource(live.files[0], new Blob([text]));
  const held = await stashes.save('stash-1-held', live, stringify);
  // Let go (with no minimum, as the file is small): the stash refers to the same sequences
  assert.strictEqual(releaseTexts(live.files, 0), 1);
  assert.strictEqual(live.files[0].contents, undefined);
  let reads = 0;
  const blob = releasedBlob(live.files[0]);
  const slice = blob.slice.bind(blob);
  blob.slice = (...args) => { reads++; return slice(...args); };
  const first = await stashes.save('stash-2-released', live, stringify);
  assert.strictEqual(first.stored, held.stored);
  assert.strictEqual(first.text.includes('ACGT\\n>a'), false, 'the text is kept apart');
  assert.strictEqual(reads, 1);
  // Unchanged: compared by its File, not read again
  const again = await stashes.stashText(live, stringify);
  assert.strictEqual(again.text, first.text);
  assert.strictEqual(reads, 1);
  // And recalled with the file's text
  const recalled = await stashes.parse(db.m.get('stash-2-released'));
  assert.strictEqual(recalled.files[0].contents, text);
});

test('a stash whose sequences are gone is not recalled, and says why', async () => {
  const env = fakeEnv(), db = fakeDb();
  const stashes = createStashes({ db, env });
  const { stored } = await stashes.save('stash-1-x', liveSession(), stringify);
  blobDir(env).delete(stored);
  assert.strictEqual(await stashes.available(db.m.get('stash-1-x')), false);
  await assert.rejects(stashes.parse(db.m.get('stash-1-x')), error => error.forUser && /no longer stored/.test(error.message));
  // A damaged file is refused too
  await stashes.save('stash-2-y', liveSession(), stringify);
  blobDir(env).get(stored).bytes = new TextEncoder().encode('{"format":"microbetrace-sequences"}');
  await assert.rejects(stashes.parse(db.m.get('stash-2-y')), /damaged/);
  // A malformed reference is never used as a file name
  await assert.rejects(stashes.parse('{"stored":{"sequences":"../x"},"data":{"nodes":[],"links":[]}}'), /malformed/);
});

test('without OPFS, or when the write fails, the stash holds its sequences', async () => {
  const db = fakeDb();
  const live = liveSession();
  const none = createStashes({ db, env: { crypto: globalThis.crypto, navigator: {} } });
  const a = await none.save('stash-1-a', live, stringify);
  assert.strictEqual(a.stored, null);
  assert.ok(db.m.get('stash-1-a').includes('ACGT'));
  assert.deepStrictEqual((await none.parse(db.m.get('stash-1-a'))).data.nodes[0].seq, 'ACGT');

  const env = fakeEnv();
  const failing = createStashes({ db, env });
  const warn = console.warn;
  console.warn = () => {};
  try {
    fakeFile.failWrites = true;
    const b = await failing.save('stash-2-b', live, stringify);
    assert.strictEqual(b.stored, null);
    assert.ok(db.m.get('stash-2-b').includes('ACGT'));
    // (The empty file it began is not left behind)
    assert.strictEqual(blobDir(env).size, 0);
    // And when the quota says there is no room
    fakeFile.failWrites = false;
    env.navigator.storage.estimate = async () => ({ usage: 100, quota: 120 });
    assert.strictEqual((await failing.save('stash-3-c', live, stringify)).stored, null);
  } finally {
    fakeFile.failWrites = false;
    console.warn = warn;
  }
});

test('the OPFS store names files by content and keeps to its names', async () => {
  const env = fakeEnv();
  const store = await openStore('distances', env);
  const name = await contentName('hello', env);
  assert.strictEqual(name, 'sha256-2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824');
  await store.write(name, 'hello');
  assert.strictEqual(await store.read(name, { verify: true }), 'hello');
  assert.strictEqual(await store.exists(name), true);
  assert.strictEqual(await store.read('sha256-' + '0'.repeat(64)), null);
  await assert.rejects(store.write('../escape', 'x'), /Not a valid/);
  await store.write('b', 'xx');
  await store.write('c', 'xxx');
  // A size cap removes the least recently written first, sparing those kept
  assert.deepStrictEqual(await store.trimTo(8, new Set([name])), ['b']);
  assert.deepStrictEqual((await store.list()).map(f => f.name).sort(), ['c', name].sort());
  await store.remove('missing');
  assert.strictEqual(await hasRoom(10, env), true);
  assert.strictEqual(await hasRoom(10, { navigator: { storage: { estimate: async () => ({ usage: 95, quota: 100 }) } } }), false);
});

test('Delete everything removes the app directory and nothing else in OPFS', async () => {
  const env = fakeEnv();
  await openStore('stash-sequences', env);
  await env.root.getDirectoryHandle('other-site', { create: true });
  await deleteOwnedStorage(Object.assign(env, { localStorage: { removeItem() {} }, sessionStorage: { removeItem() {} } }));
  assert.deepStrictEqual([...env.root._entries.keys()], ['other-site']);
  await deleteAppDirectory(env); // (Already gone: not an error)
});
