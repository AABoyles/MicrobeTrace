// @ts-check
// A spreadsheet is kept as bytes (an ArrayBuffer), and JSON has no bytes: a
// session saved, stashed or autostashed wrote {} for it, and the Files view
// threw when it read that back. A file's bytes are saved as base64 text in
// contentsBase64 instead, and turned back into an ArrayBuffer when the session
// opens.

/** @param {unknown} value */
export const isBytes = value => value instanceof ArrayBuffer || ArrayBuffer.isView(value);

/** @param {ArrayBuffer | ArrayBufferView} value */
export function bytesToBase64(value) {
  const bytes = value instanceof ArrayBuffer
    ? new Uint8Array(value)
    : new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  const u8 = /** @type {any} */ (bytes);
  if (typeof u8.toBase64 === 'function') return u8.toBase64();
  // (Older browsers: btoa over chunks a multiple of 3 bytes long, so no padding between them)
  const parts = [];
  for (let i = 0; i < bytes.length; i += 0xc000) {
    parts.push(btoa(String.fromCharCode.apply(null, /** @type {any} */ (bytes.subarray(i, i + 0xc000)))));
  }
  return parts.join('');
}

/** @param {string} text @returns {ArrayBuffer} */
export function base64ToBuffer(text) {
  const U8 = /** @type {any} */ (Uint8Array);
  if (typeof U8.fromBase64 === 'function') return U8.fromBase64(text).buffer;
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

/**
 * The files as they are saved: copies, with bytes as base64. Returns the same
 * array when no file holds bytes, so most saves copy nothing.
 * @param {any[]} files
 */
export function encodeFiles(files) {
  if (!Array.isArray(files) || !files.some(f => f && isBytes(f.contents))) return files;
  return files.map(f => {
    if (!f || !isBytes(f.contents)) return f;
    const { contents, ...rest } = f;
    return { ...rest, contentsBase64: bytesToBase64(contents) };
  });
}

/**
 * The files of a session being opened, with saved bytes as an ArrayBuffer again.
 * Text that isn't base64 is left out, so the Files view says the contents are missing.
 * @param {any[]} files
 */
export function decodeFiles(files) {
  if (!Array.isArray(files)) return [];
  return files.map(f => {
    if (!f || typeof f !== 'object' || !('contentsBase64' in f)) return f;
    const { contentsBase64, ...rest } = f;
    if (typeof contentsBase64 !== 'string') return rest;
    try {
      return { ...rest, contents: base64ToBuffer(contentsBase64) };
    } catch {
      return rest;
    }
  });
}
