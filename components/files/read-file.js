// @ts-check
// Reading a file added to the Files view (#667, after #614), moved out of components/files.js:
// sessions, zips and SVGs go to the app's own readers, and any other file is read into the
// { name, contents, ... } record the view lists. What the record's kind looks like is guessed
// here too (guessOf), in a worker for a large file. The view passes in its ctx (whose session
// is read when used), MT, and `added`, which lists a file once it is read.

import { zipProblem } from '../../src/zip-limits.js';
import { readGzipSession } from '../../src/session-file.js';
import { detectFormat } from '../../src/formats/index.js';
import { gunzipText } from '../../src/formats/vcf.js';
import { isSheet, workbookProblem } from '../../src/formats/shared.js';
import { keepSource, readText, headOf, SLICE_BYTES } from '../../src/file-source.js';

// Session files (and zips, which hold them) replace the current session
// (A compressed session is name.microbetrace.gz, #483)
/** @param {{ name: string }} file */
export const isGzipSession = file => /\.(microbetrace|hivtrace)\.gz$/i.test(file.name);
/** @param {{ name: string }} file */
export const isSession = file => ['zip', 'microbetrace', 'hivtrace'].includes(file.name.split('.').pop().toLowerCase()) || isGzipSession(file);

// Files larger than this are told apart in a worker (#482): below it, a file is one slice
// (see readText), and reading its text whole takes the page a few milliseconds
const DETECT_IN_WORKER_BYTES = SLICE_BYTES;

// Reads a spreadsheet as bytes. A read that fails never settles, as it never
// did (the reader's onload was all that was set).
const readBytes = rawfile => new Promise(resolve => {
  const reader = new FileReader();
  reader.onload = e => resolve(e.target.result);
  reader.readAsArrayBuffer(rawfile);
});

/**
 * @param {object} env
 * @param {any} env.app the view's ctx
 * @param {any} env.MT
 * @param {(file: any) => Promise<void>} env.added lists a file that has been read
 */
export function createFileReader({ app, MT, added }) {
  // What the worker found a file to be, { kind, delimiter }, kept until its row is drawn
  const guesses = new WeakMap();
  // What a file is from its contents (see detectFormat), found in a worker for a large file
  // (A file whose text was let go after a launch is told apart by its start, #502)
  const guessOf = (file, options) => guesses.get(file) || detectFormat(typeof file.contents === 'string' ? file.contents : headOf(file), file.name, options);

  async function processFile(rawfile) {
    const extension = rawfile.name.split('.').pop().toLowerCase();
    if (isGzipSession(rawfile)) {
      try {
        const { text, extension: inner } = await readGzipSession(rawfile);
        MT.processJSON(text, inner);
      } catch (error) {
        MT.toast.error(error.message);
      }
      return;
    }
    // The spreadsheet reader is fetched the first time one is added (#324)
    if (extension === 'xlsx' || extension === 'xls') {
      try {
        await MT.loadLibrary('xlsx');
      } catch {
        MT.toast.error('"' + rawfile.name + '" could not be read, because the spreadsheet library could not be loaded. Check your connection and try again.');
        return;
      }
    }
    if (extension === 'zip') {
      // Zips are read with the browser's own deflate, not the spreadsheet bundle (#564)
      const cannot = error => MT.toast.error('"' + rawfile.name + '" could not be opened: ' + (error && error.forUser ? error.message : 'it is not a readable zip file') + '.');
      let entries;
      try {
        const { readZip } = await import('../../src/zip.js');
        entries = (await readZip(rawfile)).entries.filter(entry => !entry.dir);
      } catch (error) {
        console.warn(error);
        cannot(error);
        return;
      }
      // Refuse a zip that would inflate to far too much, before reading any of it (#404)
      const tooBig = zipProblem(rawfile.name, entries);
      if (tooBig) { MT.toast.error(tooBig); return; }
      // Each entry is read on its own, not one after another
      entries.forEach(entry => entry.text().then(text => MT.processJSON(text, entry.name.split('.').pop()), error => {
        console.warn(error);
        cannot(error);
      }));
      return;
    }
    if (extension === 'microbetrace' || extension === 'hivtrace') {
      MT.processJSON(await rawfile.text(), extension);
      return;
    }
    if (extension === 'svg') {
      MT.processSVG(await rawfile.text());
      return;
    }
    // A gzipped VCF is unzipped here and then read as the VCF it holds (#306)
    const gzipped = /\.vcf\.b?gz$/i.test(rawfile.name);
    const file = { name: gzipped ? rawfile.name.replace(/\.b?gz$/i, '') : rawfile.name, lastModified: rawfile.lastModified, extension: extension, contents: null };
    file.rawName = file.name; // for the loading log, which shows text
    file.name = MT.escape(file.name);
    file.extension = file.name.split('.').pop().toLowerCase();
    // A file's text is read a few megabytes at a time, and what a large one is is found in a
    // worker from the File, so that no task of the page's reads the whole text: it is kept for
    // the session, and the parse workers are sent the File (#482)
    const text = !gzipped && !isSheet(extension);
    const inWorker = text && rawfile.size > DETECT_IN_WORKER_BYTES;
    try {
      const [contents, guess] = await Promise.all([
        gzipped ? gunzipText(rawfile) : text ? readText(rawfile) : readBytes(rawfile),
        inWorker ? MT.runWorker('workers/detect-format.js', { file: rawfile, name: file.name }, { name: 'The file reader' }).catch(() => null) : null
      ]);
      if (text) {
        file.contents = contents.text;
        keepSource(file, rawfile, contents.head);
      } else file.contents = contents;
      if (guess) guesses.set(file, guess);
      // A workbook that would inflate to too much is refused before SheetJS reads it (#596)
      const problem = !text && isSheet(extension) ? workbookProblem(file.contents, rawfile.name) : null;
      if (problem) { MT.toast.error(problem); return; }
    } catch (error) {
      MT.toast.error('"' + rawfile.name + '" could not be read: ' + (error && error.message || error));
      return;
    }
    app.session.files.push(file);
    await added(file);
  }

  return { processFile, guessOf };
}
