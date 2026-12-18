// @ts-check
// Float32 values as base64 text and back, for saved sessions (#414), split out of the network
// store (src/graph.js, #667). The bytes are little-endian whatever the machine. A triangle is
// encoded once: autostash saves the session every minute, and the triangles don't change in place
// (new distances are a new triangle). A leaf module: it imports nothing.

const littleEndian = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
/** @type {WeakMap<Float32Array, string>} */
const encoded = new WeakMap();

const toLittleEndian = (/** @type {Float32Array} */ values) => {
  if (littleEndian) return new Uint8Array(values.buffer, values.byteOffset, values.byteLength);
  const out = new Uint8Array(values.length * 4), view = new DataView(out.buffer);
  values.forEach((v, i) => view.setFloat32(4 * i, v, true));
  return out;
};

/**
 * The values as base64 text of their little-endian Float32 bytes.
 * @param {Float32Array | ArrayLike<number>} values
 * @returns {string}
 */
export const encodeFloat32 = values => {
  const floats = values instanceof Float32Array ? values : Float32Array.from(values);
  let text = encoded.get(floats);
  if (text !== undefined) return text;
  const bytes = /** @type {any} */ (toLittleEndian(floats));
  if (typeof bytes.toBase64 === 'function') {
    text = /** @type {string} */ (bytes.toBase64());
  } else {
    // (Older browsers: btoa over chunks a multiple of 3 bytes long, so no padding between them)
    const parts = [];
    for (let i = 0; i < bytes.length; i += 0xc000) parts.push(btoa(String.fromCharCode.apply(null, bytes.subarray(i, i + 0xc000))));
    text = parts.join('');
  }
  encoded.set(floats, text);
  return text;
};

/**
 * The Float32 values encodeFloat32 wrote as text.
 * @param {string} text
 * @returns {Float32Array}
 */
export const decodeFloat32 = text => {
  const U8 = /** @type {any} */ (Uint8Array);
  /** @type {Uint8Array} */
  let bytes;
  if (typeof U8.fromBase64 === 'function') {
    bytes = U8.fromBase64(text);
  } else {
    const binary = atob(text);
    bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  }
  if (bytes.length % 4) throw new Error('Saved distances are not whole 4-byte values');
  let out;
  if (littleEndian) {
    if (bytes.byteOffset % 4) bytes = bytes.slice();
    out = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
  } else {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    out = Float32Array.from({ length: bytes.length / 4 }, (_, i) => view.getFloat32(4 * i, true));
  }
  // The text it came from is what it encodes to
  encoded.set(out, text);
  return out;
};
