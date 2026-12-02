// @ts-check
// MEGA as a file to read (#303): what the Files view needs to know before it reads one, so that
// the page fetches the reader (mega.js, which also writes MEGA for the Sequences view's export)
// only when a file of this kind is read (Refs #421). See mega.js for the format. `load` gives
// the reader, whose toFasta the Files view uses too.
import { loadModule } from './shared.js';

export const name = 'mega';
export const label = 'MEGA';
export const extensions = ['meg', 'mega', 'mas'];

export const matchName = extension => extensions.includes(extension);

// The "#mega" header, in any case, or "#name" lines in a file with a MEGA extension
export const detect = (text, fileName = '') => {
  const start = text.trimStart();
  if (/^#mega(?![^\s;!])/i.test(start)) return true;
  return start.startsWith('#') && extensions.includes(fileName.split('.').pop().toLowerCase());
};

export const load = () => loadModule(import('./mega.js'));
// (The reader takes the options it needs of what the Files view passes)
export const parse = async (contents, options) => (/** @type {any} */ (await load())).parse(contents, options);
