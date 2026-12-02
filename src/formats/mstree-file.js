// @ts-check
// A GrapeTree MSTree as a file to read (#312): what the Files view needs to know before it reads
// one, so that the page fetches the reader (mstree.js) only when a file of this kind is read
// (Refs #421). See mstree.js for the format.
import { detect as looksLikeNewick } from './newick.js';
import { loadModule } from './shared.js';

export const name = 'mstree';
export const label = 'a GrapeTree MSTree (Newick)';
export const button = 'GrapeTree MSTree';
export const extensions = ['mstree'];
export const carries = ['link', 'node'];

export const matchName = extension => extension === 'mstree';

export const detect = (text, fileName = '') => /ms_?tree|grapetree/i.test(fileName) && looksLikeNewick(text);

export const load = () => loadModule(import('./mstree.js'));
// (The reader takes the options it needs of what the Files view passes)
export const parse = async (contents, options) => (/** @type {any} */ (await load())).parse(contents, options);
