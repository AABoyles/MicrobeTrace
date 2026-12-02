// @ts-check
// GEXF as a file to read (#306): Gephi's network format, with its attributes and the viz:
// position, color and size of its nodes. A composite format like GraphML's (graphml-file.js);
// the reading is in graph-read.js.
export const name = 'gexf';
export const label = 'GEXF';
export const button = 'GEXF';
export const extensions = ['gexf'];
export const carries = ['node', 'link'];

export const matchName = extension => extension === 'gexf';

export const detect = text => /^\s*</.test(text) && /<gexf[\s>]/i.test(text.slice(0, 8192));

export async function parse(contents) {
  return (await import('./graph-read.js')).readGEXF(contents);
}
