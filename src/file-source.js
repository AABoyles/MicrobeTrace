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
//
// Once a launch has read them, a large file's text is let go (releaseTexts, #502): the entry's
// contents become undefined, and its File (with the start of its text) is all the page keeps.
// What needs the whole text again reads it back from the File: a save or a stash
// (withTexts, textOf), the Files view and a launch from it (restoreTexts). Small files, files
// with no File (a saved session's, WebMCP's add_file) and trees (read again by the tree view,
// which can't wait for a read) keep their text, as before.

/** @type {WeakMap<object, { blob: Blob, text: string | undefined, head: string, released?: boolean }>} */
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
// A released file's contents are undefined, and are still its File's text.
const current = file => {
  const source = file && sources.get(file);
  if (!source) return null;
  if (source.released) return file.contents === undefined ? source : null;
  return source.text === file.contents ? source : null;
};

// What to send a parse worker for `text`, the text of `file` to be parsed: the File it was
// read from, when `text` is still that whole text (not a part of it, or the text something
// was turned into, such as a PHYLIP alignment's FASTA, or contents replaced since), or else
// the text itself.
export function sourceFor(file, text = file && file.contents) {
  const source = current(file);
  if (source && source.released) return text === undefined ? source.blob : text;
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

// Files whose text is larger than this are let go after a launch (#502); smaller ones are
// read whole in one slice anyway, and keeping them costs little.
export const RELEASE_CHARS = SLICE_BYTES;
// Trees are read again, whole, by the Phylogenetic Tree view when it opens on a session
const KEEP_FORMATS = new Set(['newick', 'nexus']);

// Whether `file`'s text has been let go, and is read from its File when needed
export const isReleased = file => {
  const source = current(file);
  return !!(source && source.released);
};

// The File (or Blob) a released file's text is read from, or null
export const releasedBlob = file => {
  const source = current(file);
  return source && source.released ? source.blob : null;
};

// Lets go of the text of each large file of `files` that has its File, which is read again
// when the text is needed (#502). Returns how many were let go.
export function releaseTexts(files, minChars = RELEASE_CHARS) {
  let n = 0;
  for (const file of Array.isArray(files) ? files : []) {
    const source = current(file);
    if (!source || source.released || KEEP_FORMATS.has(file.format)) continue;
    if (typeof file.contents !== 'string' || file.contents.length <= minChars) continue;
    source.released = true;
    source.text = undefined;
    file.contents = undefined;
    n++;
  }
  return n;
}

// A file's whole text: its contents, or for a released file, its File's text read again.
// A File the user has since changed or moved can't be read, and the error says so (#502).
export async function textOf(file) {
  const blob = releasedBlob(file);
  if (!blob) return file.contents;
  try {
    // (Read whole, not a slice at a time as readText does: what asks for it is about to
    // build the session's text in one task anyway, and a 100 MB file is read in a tenth of
    // the time. blob.text() decodes as readText does: UTF-8, a byte order mark dropped.)
    return await blob.text();
  } catch (error) {
    const name = typeof file.rawName === 'string' ? file.rawName : String(file.name);
    throw Object.assign(new Error('"' + name + '" could not be read again from your computer (it may have been changed, moved or deleted since it was added), so it could not be included. Add the file again, launch, and try once more.'), { forUser: true, cause: error });
  }
}

// `files` with every released file's text read back in, as copies (the entries are not
// changed, so the page doesn't keep the text): what a save writes. The same array when
// none is released.
export async function withTexts(files) {
  if (!Array.isArray(files) || !files.some(isReleased)) return files;
  const out = [];
  for (const file of files) out.push(isReleased(file) ? Object.assign({}, file, { contents: await textOf(file) }) : file);
  return out;
}

// Reads every released file's text back into its entry, for what reads files' contents in
// place (the Files view, and a launch from it).
export async function restoreTexts(files) {
  for (const file of Array.isArray(files) ? files : []) {
    if (!isReleased(file)) continue;
    const text = await textOf(file);
    // (Another caller may have restored it while this one read it)
    if (!isReleased(file)) continue;
    const source = /** @type {any} */ (sources.get(file));
    file.contents = text;
    source.text = text;
    source.released = false;
  }
}
