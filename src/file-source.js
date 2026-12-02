// @ts-check
// The File a loaded file was read from, so that the parse workers read it themselves (#482).
//
// An added file's text is kept in session.files[].contents, as it always was: a saved session
// holds its files, and what reads a file on the page (the node list's reader, the formats that
// are not read in a worker) reads that text. But posting that text to a worker copies it, on
// the page, at launch; a File posted to a worker is not copied (it is a handle on the bytes),
// and the worker reads it itself. So the Files view keeps each file's File here, beside the
// text it was read as and the start of that text, and the parse workers are sent the File
// while the text is still the file's whole text. A file opened from a saved session has no
// File, and its workers are sent the text, as before.
//
// They are kept in a WeakMap keyed by the file's entry in session.files, not on the entry: a
// session's JSON would turn a File into {}, and a session file can't put anything here, so
// what a worker is sent is always a real Blob or the text.

/** @type {WeakMap<object, { blob: Blob, text: string, head: string }>} */
const sources = new WeakMap();

// How much of a file is read at a time (see readText). Its first slice is kept apart from its
// text, for what reads only the start (previews, the header): 4 MB holds a table's first
// hundreds of rows. Decoding a slice takes a few milliseconds.
export const SLICE_BYTES = 4 * 1024 * 1024;

// Remembers that `file`'s contents (its text now) were read from `blob`, and began with `head`
export function keepSource(file, blob, head = file && file.contents) {
  if (file && typeof file.contents === 'string' && typeof Blob !== 'undefined' && blob instanceof Blob) {
    sources.set(file, { blob, text: file.contents, head: typeof head === 'string' ? head : file.contents });
  }
}

// The source kept for `file`, while its contents are still the text read from it. (The same
// string compared with itself takes no time, and its parts are not joined to compare it.)
const current = file => {
  const source = file && sources.get(file);
  return source && source.text === file.contents ? source : null;
};

// What to send a parse worker for `text`, the text of `file` to be parsed: the File it was
// read from, when `text` is still that whole text (not a part of it, or the text something
// was turned into, such as a PHYLIP alignment's FASTA, or contents replaced since), or else
// the text itself.
export function sourceFor(file, text = file && file.contents) {
  const source = current(file);
  return source && text === source.text ? source.blob : text;
}

// The start of a file's text (its first slice, see readText, or all of it), for what reads no
// further: the text itself when nothing else is kept.
export function headOf(file) {
  const source = current(file);
  return source ? source.head : file.contents;
}

// A file's text, read a slice at a time, and its start: { text, head } (#482).
// FileReader.readAsText and blob.text() build a file's text in one task at the end, which held
// the page for 70 to 130 ms on a 200 MB FASTA file; and a Blob made on the page (the Generate
// button's) streams in one chunk, decoded in one task as long. Read a few megabytes at a time,
// each slice is decoded in a task of its own and joined to the text so far, which the browser
// keeps as a list of the parts until something reads the text whole. `head`, the first slice,
// is read without joining them. The text is what readAsText gave: UTF-8, a byte order mark
// dropped, and bytes that are not UTF-8 read as U+FFFD (which textProblem looks for, #430);
// a character split between two slices is decoded whole, as the decoder is told more follows.
export async function readText(blob, sliceBytes = SLICE_BYTES) {
  const decoder = new TextDecoder();
  let text = '', head = null;
  for (let at = 0; at < blob.size; at += sliceBytes) {
    const more = at + sliceBytes < blob.size;
    const part = decoder.decode(await blob.slice(at, at + sliceBytes).arrayBuffer(), { stream: more });
    if (head === null && part) head = part; // (a slice of only a byte order mark decodes to nothing)
    text += part;
  }
  return { text, head: head === null ? text : head };
}
