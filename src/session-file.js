// @ts-check
// Opening a session that was saved as gzip (#483): File > Save with "Compress the file" writes
// name.microbetrace.gz. A file is taken as gzip by its first two bytes, not its name.
import { isGzip, gunzipText } from './gzip.js';

// Whether a File (or Blob) starts with the gzip magic bytes
/** @param {Blob} file */
export async function isGzipFile(file) {
  return isGzip(new Uint8Array(await file.slice(0, 2).arrayBuffer()));
}

// The session text in a gzip File, and the extension to open it as (microbetrace or
// hivtrace, from the name inside the .gz). Rejects with an error whose message is for the user.
/** @param {File} file */
export async function readGzipSession(file) {
  let text;
  try {
    text = await gunzipText(file);
  } catch (error) {
    throw new Error('"' + file.name + '" was not opened: ' + (error && error.message ? error.message : 'it could not be read') + '.');
  }
  const inner = file.name.replace(/\.gz$/i, '').split('.').pop().toLowerCase();
  return { text, extension: inner === 'hivtrace' ? 'hivtrace' : 'microbetrace' };
}
