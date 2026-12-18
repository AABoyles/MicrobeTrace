// @ts-check
// Shaping a tool's result into what WebMCP and MCP clients expect (#667: split from
// src/webmcp.js): content blocks, an optional image, and the untrusted-data envelope (#405).
// Pure: no page state.

const IMAGE = Symbol('image');

// A result with an image (a data: URL) for the agent to see
export const image = (dataURL, value = {}) => ({ [IMAGE]: true, dataURL, value });

// Dates, Sets, Maps and typed arrays as JSON can say them
export function jsonReplacer(key, value) {
  if (value instanceof Map) return Object.fromEntries(value);
  if (value instanceof Set) return Array.from(value);
  if (ArrayBuffer.isView(value)) return Array.from(/** @type {any} */ (value));
  if (typeof value === 'number' && !isFinite(value)) return null;
  return value;
}

// The result as WebMCP and MCP clients expect it: content blocks
export function toContent(result) {
  const content = [];
  if (result && result[IMAGE]) {
    const [, mimeType, data] = /^data:([^;,]+);base64,(.*)$/.exec(result.dataURL) || [];
    if (data) content.push({ type: 'image', data, mimeType });
    result = result.value;
  }
  content.unshift({ type: 'text', text: result === undefined ? 'Done.' : typeof result === 'string' ? result : JSON.stringify(result, jsonReplacer) });
  return { content };
}

// What an agent receives from a tool whose result holds text from the loaded files: the value
// inside { untrusted: true, data }, so the label travels with the data and not only in the
// description (#405). Results with no such text (untrusted: false) and plain "Done." are not wrapped.
export function envelope(tool, result) {
  if (tool.untrusted === false || result === undefined) return result;
  if (result && result[IMAGE]) return Object.assign({}, result, { value: result.value === undefined ? undefined : { untrusted: true, data: result.value } });
  return { untrusted: true, data: result };
}

// A failed call, as content blocks
export const errorContent = message => ({ content: [{ type: 'text', text: 'Error: ' + message }], isError: true });
