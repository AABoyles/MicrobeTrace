// @ts-check
// Stashes that keep their sequences apart, once (#469).
//
// A stash used to be the whole session as JSON, so five stashes of one dataset held its
// sequences five times, and autostash built a string of every sequence each minute just to
// find that nothing had changed. Sequences (each node's seq, the network's copies of it, and the text of the files they
// came from) are most of a session and don't change once loaded. They are now written once
// to the origin-private file system (src/opfs-store.js) as one file, named by its SHA-256,
// and a stash holds the rest of the session and a reference to that file:
//
//   {"stored":{"sequences":"sha256-<64 hex>"}, ...the session without the sequences...}
//
// ("stored" comes first, so the reference can be found without parsing the whole stash.)
// The file is JSON: { format, version, ids, seqs, files }, with each node's _id and seq
// (null when it has none) in node order, and each file's text contents (null for a
// spreadsheet's bytes, which stay in the stash). A large file whose text the page has let go
// (src/file-source.js, #502) is read from its File only when the file is written: until then
// its File stands for its text, so an unchanged session is still compared without reading it.
//
// - When OPFS is missing, or writing the file fails (the quota, say), the stash is inline,
//   as before, and both forms are read. A session saved to a file is always inline
//   (MT.sessionJSON), so files stay self-contained.
// - The file is written before the stash that refers to it, and removed only once no stash
//   refers to it (cleanup). Writing a stash and cleaning up hold one lock (Web Locks, shared
//   by tabs), so a cleanup can't remove a file between its write and its stash's.
// - A stash whose file is gone (site data cleared, or Safari's eviction) is kept, and
//   recalling it says why it can't be: it is never dropped silently.
// - Text worth compressing is stored as gzip (#483): the stash's value in IndexedDB is then
//   { format: 'microbetrace-stash-gzip', stored: <the sequences file or null>, gzip: bytes },
//   not a string. Only what is written is compressed, and only when it comes out clearly
//   smaller; strings written by earlier versions are still read. "stored" stays outside the
//   bytes so a stash's file can be found without inflating it.
// - The reference is loaded data: it is used as a file name only in the strict
//   sha256-<64 hex> form, and the file read back must hash to it.

import { db as pageDb } from './db.js';
import { gzip, gunzipText } from './gzip.js';
import { releasedBlob, readText } from './file-source.js';
import { isSupported, isContentName, contentName, openStore, hasRoom } from './opfs-store.js';

export const STASH_KEY = /^stash-(\d+)-([\s\S]*)$/;
export const SUBDIRECTORY = 'stash-sequences';
const FORMAT = 'microbetrace-sequences';
const PREFIX = '{"stored":{"sequences":"';
const LOCK = 'microbetrace-stashes';

// An error whose message is meant for the user
const userError = message => Object.assign(new Error(message), { forUser: true });

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);

// The session with its sequences taken out, and those sequences, or { stripped: null }
// when it has none to take out. `target` is the live session; it is not changed (the
// copy shares everything else with it). data.toJSON gives the links and distances as a
// saved session has them.
export function splitSession(target) {
  const data = target.data || {};
  const nodes = Array.isArray(data.nodes) ? data.nodes : [];
  const files = Array.isArray(target.files) ? target.files : [];
  const ids = new Array(nodes.length), seqs = new Array(nodes.length), texts = new Array(files.length);
  let any = false;
  const strippedNodes = nodes.map((node, i) => {
    ids[i] = node && node._id !== undefined ? node._id : null;
    if (!node || typeof node.seq !== 'string') { seqs[i] = null; return node; }
    any = true;
    seqs[i] = node.seq;
    const rest = Object.assign({}, node);
    rest.seq = undefined; // (JSON leaves it out)
    return rest;
  });
  const strippedFiles = files.map((file, i) => {
    // A file whose text the page let go (#502) gives its File, read only when written
    const blob = releasedBlob(file);
    if (!file || (!blob && typeof file.contents !== 'string')) { texts[i] = null; return file; }
    any = true;
    texts[i] = blob || file.contents;
    const rest = Object.assign({}, file);
    rest.contents = undefined;
    return rest;
  });
  if (!any) return { stripped: null, parts: null };
  const out = typeof data.toJSON === 'function' ? data.toJSON() : Object.assign({}, data);
  out.nodes = strippedNodes;
  const stripped = { stored: { sequences: '' } };
  for (const key of Object.keys(target)) if (key !== 'stored') stripped[key] = target[key];
  stripped.data = out;
  if (Array.isArray(target.files)) stripped.files = strippedFiles;
  // The network keeps copies of the nodes it places (session.network.nodes, and
  // timelineNodes), sequences and all: those are left out too, when they are the node's
  // own, and put back from it
  if (isObject(target.network)) {
    const byId = new Map();
    ids.forEach((id, i) => { if (seqs[i] !== null) byId.set(id, seqs[i]); });
    const network = Object.assign({}, target.network);
    for (const key of NETWORK_COPIES) {
      if (!Array.isArray(network[key])) continue;
      network[key] = network[key].map(node => {
        if (!node || typeof node.seq !== 'string' || byId.get(node._id) !== node.seq) return node;
        const rest = Object.assign({}, node);
        rest.seq = undefined;
        return rest;
      });
    }
    stripped.network = network;
  }
  return { stripped, parts: { ids, seqs, files: texts } };
}

const NETWORK_COPIES = ['nodes', 'timelineNodes'];

export const partsText = parts => JSON.stringify({ format: FORMAT, version: 1, ids: parts.ids, seqs: parts.seqs, files: parts.files });

const stringOrNull = v => v === null || typeof v === 'string';

// The file's text as parts, or an error for the user when it is not one of ours
export function parseParts(text) {
  let parts;
  try { parts = JSON.parse(text); } catch { parts = null; }
  if (!isObject(parts) || parts.format !== FORMAT || parts.version !== 1 ||
      !Array.isArray(parts.ids) || !Array.isArray(parts.seqs) || !Array.isArray(parts.files) ||
      parts.ids.length !== parts.seqs.length || !parts.seqs.every(stringOrNull) || !parts.files.every(stringOrNull)) {
    throw userError('The sequences this stash keeps apart are damaged, so it can\'t be recalled.');
  }
  return parts;
}

// Puts the sequences back into a parsed stash (changed in place, and returned). They
// are matched to nodes by position and checked by ID, so a mismatch is refused, not mixed up.
export function joinSession(saved, parts) {
  const damaged = () => userError('The sequences this stash keeps apart don\'t match it, so it can\'t be recalled.');
  const nodes = isObject(saved.data) && Array.isArray(saved.data.nodes) ? saved.data.nodes : null;
  const files = Array.isArray(saved.files) ? saved.files : [];
  if (!nodes || nodes.length !== parts.ids.length || files.length !== parts.files.length) throw damaged();
  nodes.forEach((node, i) => {
    const id = isObject(node) && node._id !== undefined ? node._id : null;
    if (id !== parts.ids[i]) throw damaged();
  });
  nodes.forEach((node, i) => { if (parts.seqs[i] !== null) node.seq = parts.seqs[i]; });
  files.forEach((file, i) => {
    if (parts.files[i] === null) return;
    if (!isObject(file)) throw damaged();
    file.contents = parts.files[i];
  });
  if (isObject(saved.network)) {
    const byId = new Map();
    parts.ids.forEach((id, i) => { if (parts.seqs[i] !== null) byId.set(id, parts.seqs[i]); });
    for (const key of NETWORK_COPIES) {
      if (!Array.isArray(saved.network[key])) continue;
      for (const node of saved.network[key]) {
        if (isObject(node) && node.seq === undefined && byId.has(node._id)) node.seq = byId.get(node._id);
      }
    }
  }
  delete saved.stored;
  return saved;
}

const GZIP_FORMAT = 'microbetrace-stash-gzip';
// Under this many characters compressing saves nothing worth the time
const MIN_PACK_CHARS = 4096;
// Stashes are our own writing, so they may inflate to as much as a string can hold
const MAX_STASH_BYTES = 512 * 1024 * 1024;

const isPacked = value => isObject(value) && value.format === GZIP_FORMAT && ArrayBuffer.isView(value.gzip);

// What to store for a stash's text: the text itself, or its gzip when that is clearly smaller
// (and the browser can). Never fails; the text is the fallback.
export async function packStash(text) {
  if (typeof text !== 'string' || text.length < MIN_PACK_CHARS) return text;
  try {
    const bytes = await gzip(text);
    if (bytes.length > text.length * 0.8) return text;
    return { format: GZIP_FORMAT, stored: storedName(text), gzip: bytes };
  } catch {
    return text;
  }
}

// The text of a stored stash value, packed or not. Rejects with an error for the user
// when it is neither.
export async function stashTextOf(value) {
  if (typeof value === 'string') return value;
  if (!isPacked(value)) throw userError('This stash is damaged, so it can\'t be read.');
  try {
    return await gunzipText(value.gzip, MAX_STASH_BYTES);
  } catch {
    throw userError('This stash is damaged, so it can\'t be read.');
  }
}

// The file a stash's text refers to, or null (an inline stash, or not one at all).
// Only the start is read: a stash that keeps its sequences apart begins with the reference.
// (A packed stash value carries the name beside its bytes.)
export function storedName(text) {
  if (isPacked(text)) return isContentName(text.stored) ? text.stored : null;
  if (typeof text !== 'string' || !text.startsWith(PREFIX)) return null;
  const name = text.slice(PREFIX.length, PREFIX.length + 71);
  return isContentName(name) && text[PREFIX.length + 71] === '"' ? name : null;
}

const sameParts = (a, b) => {
  const same = (x, y) => x.length === y.length && x.every((v, i) => v === y[i]);
  return same(a.ids, b.ids) && same(a.seqs, b.seqs) && same(a.files, b.files);
};

// The stashes of a page (env, self) and its database. Tests make their own with fakes.
/**
 * @param {{ db?: any, env?: any, subdirectory?: string }} [options]
 */
export function createStashes({ db = pageDb, env = globalThis, subdirectory = SUBDIRECTORY } = {}) {
  let storePromise = null;
  const store = () => storePromise || (storePromise = openStore(subdirectory, env).catch(error => { storePromise = null; throw error; }));
  // The sequences last written, so an unchanged session needn't be hashed again
  let last = null;
  // Files kept although no stash refers to them for now (a deletion that can be undone)
  const held = new Map();

  // (Not reentrant: what runs inside must not call cleanup or save)
  const withLock = fn => env.navigator && env.navigator.locks ? env.navigator.locks.request(LOCK, () => fn()) : Promise.resolve().then(fn);

  // The text of a stash of `target`, writing its sequences' file first when it is new.
  // `stringify` turns a session into text (MT.sessionJSON), or resolves to it. Resolves to { text, stored },
  // stored being the file's name, or null when the stash is inline.
  async function stashText(target, stringify) {
    const { stripped, parts } = splitSession(target);
    if (!stripped || !isSupported(env)) return { text: await stringify(target), stored: null };
    let name;
    try {
      const files = await store();
      if (last && sameParts(last.parts, parts) && await files.exists(last.name)) {
        name = last.name;
      } else {
        // (A file the page let go of is compared by its File, and read only here, #502)
        const texts = [];
        for (const text of parts.files) texts.push(typeof text === 'string' || text === null ? text : (await readText(text)).text);
        const bytes = new TextEncoder().encode(partsText(Object.assign({}, parts, { files: texts })));
        name = await contentName(bytes, env);
        if (!(await files.exists(name))) {
          if (!(await hasRoom(bytes.byteLength, env))) throw new Error('There is not enough storage left for the sequences.');
          await files.write(name, bytes);
        }
        last = { parts, name };
      }
    } catch (error) {
      // As before #469: the whole session, inline
      console.warn('Couldn\'t store the sequences apart, so the stash holds them:', error);
      return { text: await stringify(target), stored: null };
    }
    stripped.stored.sequences = name;
    return { text: await stringify(stripped), stored: name };
  }

  return {
    withLock,
    stashText,

    // Stashes `target` under `key`. Resolves to { text, stored } once it has been written.
    save: (key, target, stringify) => withLock(async () => {
      const result = await stashText(target, stringify);
      await db.setItem(key, await packStash(result.text));
      return result;
    }),

    // A stash's text as a session, with its sequences put back. Rejects with an error
    // (marked forUser when its message is for the user) when that can't be done.
    pack: packStash,
    text: stashTextOf,

    async parse(value) {
      const saved = JSON.parse(await stashTextOf(value));
      if (!isObject(saved) || saved.stored === undefined) return saved;
      const name = isObject(saved.stored) ? saved.stored.sequences : undefined;
      if (!isContentName(name)) throw userError('This stash\'s reference to its sequences is malformed, so it can\'t be recalled.');
      if (!isSupported(env)) throw userError('This browser can\'t read the sequences this stash keeps apart.');
      const found = await (await store()).read(name, { verify: true });
      if (found === null) {
        throw userError('Its sequences are no longer stored in this browser (its site data may have been cleared), so it can\'t be recalled.');
      }
      return joinSession(saved, parseParts(found));
    },

    // Keeps the file `text` refers to until the returned function is called
    hold(text) {
      const name = storedName(text);
      if (!name) return () => {};
      held.set(name, (held.get(name) || 0) + 1);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        const n = held.get(name) - 1;
        if (n > 0) held.set(name, n); else held.delete(name);
      };
    },

    // Removes the files no stash refers to. Resolves to their names. Nothing is removed
    // if a stash can't be read, since its file might be one of them.
    cleanup: () => isSupported(env) ? withLock(async () => {
      const files = await store();
      if (!(await files.list()).length) return [];
      const keep = new Set(held.keys());
      for (const key of await db.keys()) {
        if (typeof key !== 'string' || !STASH_KEY.test(key)) continue;
        const name = storedName(await db.getItem(key));
        if (name) keep.add(name);
      }
      return files.removeExcept(keep);
    }) : Promise.resolve([]),

    // Whether the file a stash's text refers to is still there (true for an inline stash)
    async available(text) {
      const name = storedName(text);
      if (!name) return true;
      try { return await (await store()).exists(name); } catch { return false; }
    }
  };
}

// The page's stashes
export const stashes = createStashes();
