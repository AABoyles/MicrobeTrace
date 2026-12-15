// @ts-check
// Saving a session in place, and opening files from the desktop (#493), where the browser has
// the File System Access API (Chromium browsers). Elsewhere (Firefox, Safari) nothing here is
// used: a save downloads and File > Open uses the file input, as before.
//
// - Save in place: the Save dialog asks where to save (showSaveFilePicker) and writes there.
//   The file it chose is remembered for the session it saved, so File > Save (and Ctrl+S)
//   writes the same file again with no dialog, no download and no "name (1).microbetrace".
//   File > Save As… asks again. A session opened with File > Open's picker, or from the
//   desktop, remembers the file it came from in the same way.
// - The file is remembered for that session object only (a WeakMap keyed by it), so New, Open
//   or Recall, which make another, forget it; it is never saved into the session (a handle is
//   not JSON) and is not kept in IndexedDB across reloads. A recovery copy restored after a
//   reload is not the file on disk, and writing over that file without asking could lose work,
//   so after a reload the first save asks where again. (Handles can be stored, as structured
//   clones, if that is wanted later: see queryPermission/requestPermission in writeHandle.)
// - Opening from the desktop: manifest.json's file_handlers lets the installed app be chosen
//   in the system's "Open with", and the page takes the files from launchQueue (src/index.js).

/** @param {any} [env] */
export const canPickSave = (env = globalThis) => typeof env.showSaveFilePicker === 'function';
/** @param {any} [env] */
export const canPickOpen = (env = globalThis) => typeof env.showOpenFilePicker === 'function';

// An error whose message is meant for the user
const userError = (message, cause) => Object.assign(new Error(message), { forUser: true, cause });

// Whether an error is the user closing the picker
/** @param {any} error */
export const isCancel = error => !!error && error.name === 'AbortError';

// The file types the save picker offers for a file named `name`
/** @param {string} name */
export function saveTypes(name) {
  if (/\.gz$/i.test(name)) return [{ description: 'Compressed MicrobeTrace session', accept: { 'application/gzip': ['.gz'] } }];
  if (/\.hivtrace$/i.test(name)) return [{ description: 'HIV-TRACE network', accept: { 'application/json': ['.hivtrace'] } }];
  return [{ description: 'MicrobeTrace session', accept: { 'application/json': ['.microbetrace'] } }];
}

// The file types File > Open's picker offers: sessions, as the file input takes
export const OPEN_TYPES = [{
  description: 'MicrobeTrace sessions',
  accept: { 'application/json': ['.microbetrace', '.hivtrace', '.json'], 'application/gzip': ['.gz'], 'application/zip': ['.zip'] }
}];

// Asks where to save a file named `name`. Resolves to the file's handle, or null when the
// user closes the picker. (Called straight from a click: the picker needs the user's gesture.)
/** @param {string} name @param {any} [env] */
export async function pickSaveFile(name, env = globalThis) {
  try {
    return await env.showSaveFilePicker({ suggestedName: name, types: saveTypes(name), id: 'microbetrace-session' });
  } catch (error) {
    if (isCancel(error)) return null;
    throw error;
  }
}

// Asks for a session to open. Resolves to { file, handle }, or null when the user closes the picker.
/** @param {any} [env] */
export async function pickOpenFile(env = globalThis) {
  let handles;
  try {
    handles = await env.showOpenFilePicker({ types: OPEN_TYPES, multiple: false, id: 'microbetrace-session' });
  } catch (error) {
    if (isCancel(error)) return null;
    throw error;
  }
  const handle = handles && handles[0];
  return handle ? { file: await handle.getFile(), handle } : null;
}

// Whether MicrobeTrace may write to `handle`, asking the user when it may not yet. (A handle
// from the save picker may be written; one from the open picker or the desktop asks first.)
/** @param {any} handle */
export async function mayWrite(handle) {
  if (typeof handle.queryPermission !== 'function') return true;
  const options = { mode: 'readwrite' };
  if (await handle.queryPermission(options) === 'granted') return true;
  return typeof handle.requestPermission === 'function' && await handle.requestPermission(options) === 'granted';
}

// Writes `data` (a Blob, bytes or text) over the file `handle` names. The browser writes to a
// temporary file and puts it in place on close, so a failed write leaves the file as it was.
/** @param {any} handle @param {Blob | BufferSource | string} data */
export async function writeHandle(handle, data) {
  if (!(await mayWrite(handle))) throw userError('MicrobeTrace Classic was not allowed to write to "' + handle.name + '", so nothing was saved.');
  const writable = await handle.createWritable();
  try {
    await writable.write(data);
    await writable.close();
  } catch (error) {
    await writable.abort().catch(() => {});
    throw userError('"' + handle.name + '" could not be written: ' + (error && error.message ? error.message : error), error);
  }
}

// The file each session saves to: { handle, format, compress }, keyed by the session object
/** @type {WeakMap<object, { handle: any, format: string, compress: boolean }>} */
const targets = new WeakMap();

// Remembers that `session` is saved to `handle` (a .microbetrace or .microbetrace.gz file)
/** @param {object} session @param {any} handle */
export function rememberFile(session, handle) {
  if (!session || !handle || typeof handle.createWritable !== 'function') return;
  const name = String(handle.name || '');
  targets.set(session, { handle, format: 'microbetrace', compress: /\.gz$/i.test(name) });
}

/** @param {object} session */
export const fileOf = session => (session && targets.get(session)) || null;

/** @param {object} session */
export const forgetFile = session => { if (session) targets.delete(session); };
