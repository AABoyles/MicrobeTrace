// @ts-check
// Nexus as a file to read (#316): what the Files view needs to know before it reads one, so that
// the page does not fetch the reader (nexus.js, which also writes Nexus for the exports) until a
// file of this kind is read (Refs #421). See nexus.js for the format.
import { loadModule } from './shared.js';

export const name = 'nexus';
export const label = 'a Nexus file';
export const button = 'Nexus';
export const extensions = ['nex', 'nexus', 'nxs'];
export const carries = ['newick', 'matrix', 'node', 'fasta'];

export const matchName = extension => extensions.includes(extension);

// The first thing in the file is "#NEXUS", in any case, whatever the file is called (#316).
// (MEGA's header, "#mega", is told apart by the word.)
export const detect = text => /^\s*#nexus(?![^\s;[])/i.test(text.slice(0, 4096).replace(/^﻿/, ''));

// Its files may hold several trees, listed by its reader for the Tree menu (#478)
export const listsTrees = true;

export const load = () => loadModule(import('./nexus.js'));
// (The reader takes the options it needs of what the Files view passes)
export const parse = async (contents, options) => (/** @type {any} */ (await load())).parse(contents, options);
