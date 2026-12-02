// @ts-check
// GraphML as a file to read (#306): a network from Cytoscape, Gephi, NetworkX, igraph or yEd, or
// one MicrobeTrace's own export wrote (graphml.js is the writer). A composite format: its nodes
// become nodes with their attributes as fields, its edges links with their attributes and a
// distance. The reading is in graph-read.js, loaded when a file is read, so the page does not
// fetch it until then; see that file for what is and is not read.
export const name = 'graphml';
export const label = 'GraphML';
export const button = 'GraphML';
export const extensions = ['graphml'];
export const carries = ['node', 'link'];

export const matchName = extension => extension === 'graphml';

// A <graphml> element near the top, after the XML declaration and any comments
export const detect = text => /^\s*</.test(text) && /<graphml[\s>]/i.test(text.slice(0, 8192));

export async function parse(contents) {
  return (await import('./graph-read.js')).readGraphML(contents);
}
