// @ts-check
// Auspice JSON as a file to read (#309): what the Files view needs to know before it reads one,
// so that the page fetches the reader (auspice.js) only when a file of this kind is read
// (Refs #421). See auspice.js for the format. json() is here so that detecting a file and
// reading it parse it once.
import { loadModule } from './shared.js';

export const name = 'auspice';
export const label = 'Auspice JSON';
export const button = 'Auspice';
export const extensions = ['json'];
export const carries = ['newick', 'node'];

// Nextstrain's own files are often called auspice.json or something_auspice.json, but a bare
// .json is not enough to call a file this kind (and the contents decide first, see detect)
export const matchName = (extension, fileName = '') => extension === 'json' && /auspice/i.test(fileName);

// The text last parsed, so detecting a file and reading it do not parse it twice
let lastText = null, lastValue = null;
export function json(text) {
  if (text === lastText) return lastValue;
  const value = JSON.parse(text);
  lastText = text;
  lastValue = value;
  return value;
}

export const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);

// A version 2 Auspice file has `version` "v2", a `meta` object and a `tree` object that is a
// node (with a name or children). Sessions, HIV-TRACE and GHOST output, and Microreact projects
// have no such version and tree, so none of them is taken for one. The text is checked for the
// three keys before it is parsed, so other files are not parsed for this.
export const detect = text => {
  const start = text.trimStart();
  if (!start.startsWith('{')) return false;
  if (!/"version"\s*:\s*"v2"/.test(start) || !/"meta"\s*:\s*\{/.test(start) || !/"tree"\s*:\s*\{/.test(start)) return false;
  try {
    const data = json(start);
    return isObject(data) && data.version === 'v2' && isObject(data.meta) && isObject(data.tree) && ('name' in data.tree || Array.isArray(data.tree.children));
  } catch {
    return false;
  }
};

export const load = () => loadModule(import('./auspice.js'));
// (The reader takes the options it needs of what the Files view passes)
export const parse = async (contents, options) => (/** @type {any} */ (await load())).parse(contents, options);
