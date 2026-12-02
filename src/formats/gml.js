// @ts-check
// GML, the Graph Modelling Language, as a file to read (#306): `graph [ node [ id 1 label "a" ]
// edge [ source 1 target 2 ] ]`, as NetworkX, igraph and Cytoscape write it. A composite format
// like GraphML's (graphml-file.js); the reading is in graph-read.js.
export const name = 'gml';
export const label = 'GML';
export const button = 'GML';
export const extensions = ['gml'];
export const carries = ['node', 'link'];

export const matchName = extension => extension === 'gml';

// `graph [` as the first thing in the file, after comments and the Creator and Version lines
// some writers put first. Only the start of the file is looked at.
export const detect = text => /^(?:\s|#[^\n]*\n|(?:creator|version)[ \t]+(?:"[^"]*"|[\d.]+))*graph\s*\[/i.test(text.slice(0, 2000).replace(/^﻿/, ''));

export async function parse(contents) {
  return (await import('./graph-read.js')).readGML(contents);
}
