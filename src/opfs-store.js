// @ts-check
// Files in the origin-private file system (OPFS), named by their content (#469).
//
// MicrobeTrace keeps large, unchanging data (a dataset's sequences, #469; computed
// distances, #468) in OPFS rather than copying it into every stash. Everything it writes
// is under one directory, APP_DIRECTORY, so Delete everything removes only that: the
// origin is shared with other sites (#397). Each user of this module has a subdirectory
// of its own (openStore('stash-sequences'), say), and names files by the SHA-256 of
// their bytes (contentName), so a file is written once however many stashes refer to it,
// and a name read back from a stash is checked against a strict pattern before it is used.
//
// The API (all asynchronous, and usable in a worker as well as on the page):
//   isSupported(env)              whether this browser has OPFS and crypto.subtle
//   contentName(data)             'sha256-<64 hex>' for a string or bytes
//   isContentName(name)           whether name has exactly that form
//   openStore(subdirectory, env)  a Store for APP_DIRECTORY/subdirectory (created if missing)
//   hasRoom(bytes, env)           whether the storage quota leaves room for that many bytes more
//   deleteAppDirectory(env)       removes APP_DIRECTORY and all in it (Delete everything)
// A Store has:
//   directory                     its FileSystemDirectoryHandle (a worker can open sync
//                                 access handles on its files, as #468's will)
//   write(name, data)             writes a string or bytes atomically (createWritable writes
//                                 a copy and swaps it in on close, so a reader never sees half)
//   read(name, { verify })        the file's text, or null when it is missing; with verify,
//                                 throws if its SHA-256 is not the one its name says
//   readBytes(name)               the same as an ArrayBuffer, or null
//   exists(name), remove(name)    (removing a missing file is not an error)
//   list()                        [{ name, size, lastModified }] of its files
//   removeExcept(keep)            removes every file not in the Set keep; returns their names
//   trimTo(maxBytes, keep)        removes the least recently written files not in keep until
//                                 the rest total at most maxBytes (a size cap); returns their names
//
// `env` is the global scope (self on the page or in a worker); tests pass a fake.

export const APP_DIRECTORY = 'microbetrace';
const CONTENT_NAME = /^sha256-[0-9a-f]{64}$/;
// Names a store accepts: no path separators, and not "." or ".."
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

export const isContentName = name => typeof name === 'string' && CONTENT_NAME.test(name);

const checkName = name => {
  if (typeof name !== 'string' || !SAFE_NAME.test(name)) throw new Error('Not a valid stored file name: ' + JSON.stringify(name));
  return name;
};

/** @param {any} [env] */
export function isSupported(env = globalThis) {
  return !!(env && env.navigator && env.navigator.storage && typeof env.navigator.storage.getDirectory === 'function' &&
    env.crypto && env.crypto.subtle && typeof env.crypto.subtle.digest === 'function');
}

const toBytes = data => typeof data === 'string' ? new TextEncoder().encode(data) : data;

/**
 * @param {string | ArrayBuffer | ArrayBufferView} data
 * @param {any} [env]
 */
export async function contentName(data, env = globalThis) {
  const digest = new Uint8Array(await env.crypto.subtle.digest('SHA-256', toBytes(data)));
  let hex = '';
  for (const byte of digest) hex += byte.toString(16).padStart(2, '0');
  return 'sha256-' + hex;
}

const notFound = error => error && (error.name === 'NotFoundError' || error.name === 'TypeMismatchError');

/** @param {any} [env] */
const appDirectory = (env = globalThis, create = true) => env.navigator.storage.getDirectory()
  .then(root => root.getDirectoryHandle(APP_DIRECTORY, { create }));

/**
 * @param {string} subdirectory
 * @param {any} [env]
 */
export async function openStore(subdirectory, env = globalThis) {
  if (!isSupported(env)) throw new Error('This browser has no origin-private file system.');
  const directory = await (await appDirectory(env)).getDirectoryHandle(checkName(subdirectory), { create: true });
  const file = async name => {
    try { return await (await directory.getFileHandle(checkName(name))).getFile(); } catch (error) {
      if (notFound(error)) return null;
      throw error;
    }
  };
  const store = {
    directory,
    async write(name, data) {
      const existed = await store.exists(name);
      const handle = await directory.getFileHandle(checkName(name), { create: true });
      let writable;
      try {
        if (typeof handle.createWritable !== 'function') throw new Error('This browser cannot write files in its origin-private file system here.');
        writable = await handle.createWritable();
        await writable.write(data);
        await writable.close();
      } catch (error) {
        // Nothing is swapped in, so the file keeps what it had; a new one, left empty, goes
        if (writable) { try { await writable.abort(); } catch { /* already closed */ } }
        if (!existed) await store.remove(name).catch(() => {});
        throw error;
      }
    },
    async read(name, { verify = false } = {}) {
      const found = await file(name);
      if (!found) return null;
      const text = await found.text();
      if (verify && isContentName(name) && await contentName(text, env) !== name) {
        throw new Error('A stored file was damaged: its contents no longer match its name.');
      }
      return text;
    },
    async readBytes(name) {
      const found = await file(name);
      return found ? found.arrayBuffer() : null;
    },
    async exists(name) {
      return !!(await file(name));
    },
    async remove(name) {
      try { await directory.removeEntry(checkName(name)); } catch (error) {
        if (!notFound(error)) throw error;
      }
    },
    async list() {
      const files = [];
      for await (const [name, handle] of directory.entries()) {
        if (handle.kind !== 'file') continue;
        const f = await handle.getFile();
        files.push({ name, size: f.size, lastModified: f.lastModified });
      }
      return files;
    },
    async removeExcept(keep) {
      const gone = [];
      for (const { name } of await store.list()) {
        if (keep.has(name) || !SAFE_NAME.test(name)) continue;
        await store.remove(name);
        gone.push(name);
      }
      return gone;
    },
    async trimTo(maxBytes, keep = new Set()) {
      const files = (await store.list()).sort((a, b) => a.lastModified - b.lastModified);
      let total = files.reduce((sum, f) => sum + f.size, 0);
      const gone = [];
      for (const f of files) {
        if (total <= maxBytes) break;
        if (keep.has(f.name) || !SAFE_NAME.test(f.name)) continue;
        await store.remove(f.name);
        total -= f.size;
        gone.push(f.name);
      }
      return gone;
    }
  };
  return store;
}

// The browser's estimate of the space left. When it can't say, the write is tried
// (and a failure handled by the caller, as a full disk would be).
/**
 * @param {number} bytes
 * @param {any} [env]
 */
export async function hasRoom(bytes, env = globalThis) {
  const storage = env.navigator && env.navigator.storage;
  if (!storage || typeof storage.estimate !== 'function') return true;
  try {
    const { usage, quota } = await storage.estimate();
    if (!Number.isFinite(usage) || !Number.isFinite(quota)) return true;
    return quota - usage > bytes;
  } catch {
    return true;
  }
}

// Removes everything MicrobeTrace keeps in OPFS (and nothing else in it)
/** @param {any} [env] */
export async function deleteAppDirectory(env = globalThis) {
  if (!isSupported(env)) return;
  const root = await env.navigator.storage.getDirectory();
  try { await root.removeEntry(APP_DIRECTORY, { recursive: true }); } catch (error) {
    if (!notFound(error)) throw error;
  }
}
