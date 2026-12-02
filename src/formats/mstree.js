// @ts-check
// A GrapeTree minimum spanning tree written as Newick (#312). Despite the format, it is a network, not
// a phylogeny: GrapeTree draws isolates as nodes joined by edges, and the Newick it saves lays that
// network out as a tree rooted somewhere. Each branch length is the distance (in alleles or SNPs)
// between the two isolates the branch joins, and an internal node is usually a real isolate with a
// name, not a hypothetical ancestor. Reading it as a Newick file would give the patristic distance,
// the sum of branch lengths along the path, which is not the distance between two isolates, so this
// format keeps the tree's own edges instead: each branch is a link carrying its length, and every
// named node (leaf or internal) is a node. Nothing is inferred between nodes the tree does not join.
//
// What was confirmed from GrapeTree's documentation (the GrapeTree README on GitHub): the tree is
// Newick; the profile file is tab-delimited with a first row starting with "#" and unique
// identifiers in the first column; the metadata file has an "ID" column (or else its first column
// is the identifier). The documentation does not say what the branch lengths of the exported Newick
// mean or whether internal nodes are named, so that comes from GrapeTree's description of an
// MSTree as a network. Internal nodes with no name are treated as hypothetical: they are skipped
// over and the named nodes either side of them joined by a link whose distance is the sum of the
// branches, with a warning.
//
// An MSTree cannot be told from an ordinary tree by its contents, so the file is taken as one when its
// name says so (a ".mstree" extension, or "mstree" or "grapetree" in the name), and otherwise by the
// user's choice of the GrapeTree MSTree kind on the file's row. An ordinary .nwk file loads as before.
import { detect as looksLikeNewick, branchLengths } from './newick.js';

export const name = 'mstree';
export const label = 'a GrapeTree MSTree (Newick)';
export const button = 'GrapeTree MSTree';
export const extensions = ['mstree'];
export const carries = ['link', 'node'];

export const matchName = extension => extension === 'mstree';

export const detect = (text, fileName = '') => /ms_?tree|grapetree/i.test(fileName) && looksLikeNewick(text);

// The most links a file may give: a tree has about as many links as nodes, so only a node with
// very many unnamed neighbours (which joins all of them in pairs) could reach this
const MAX_LINKS = 2000000;

// The branches of a Newick text as nodes { label, parent, length }, read without recursion so that a
// deep tree cannot overflow the stack. A [comment] is skipped and a quoted label may hold any
// character ('' is a quote).
function readTree(text) {
  const nodes = [];
  const make = parent => { nodes.push({ label: '', parent, length: undefined }); return nodes.length - 1; };
  let i = 0;
  const n = text.length;
  let current = make(-1);
  const stack = [];
  const skip = () => {
    for (;;) {
      while (i < n && /\s/.test(text[i])) i++;
      if (text[i] === '[') {
        const end = text.indexOf(']', i);
        i = end < 0 ? n : end + 1;
      } else return;
    }
  };
  const label = () => {
    skip();
    if (text[i] === "'") {
      let out = '';
      i++;
      while (i < n) {
        if (text[i] === "'") {
          if (text[i + 1] === "'") { out += "'"; i += 2; continue; }
          i++;
          break;
        }
        out += text[i++];
      }
      return out;
    }
    const start = i;
    while (i < n && !'(),:;[]'.includes(text[i])) i++;
    return text.slice(start, i).trim();
  };
  const length = () => {
    skip();
    if (text[i] !== ':') return undefined;
    i++;
    skip();
    const start = i;
    while (i < n && !'(),;[]'.includes(text[i])) i++;
    const value = text.slice(start, i).trim();
    return value === '' ? undefined : Number(value);
  };
  skip();
  while (i < n) {
    skip();
    const c = text[i];
    if (c === '(') {
      stack.push(current);
      current = make(current);
      i++;
    } else if (c === ',') {
      if (!stack.length) throw new Error('This tree has a comma outside its parentheses');
      current = make(stack[stack.length - 1]);
      i++;
    } else if (c === ')') {
      if (!stack.length) throw new Error('This tree has an unmatched closing parenthesis');
      current = /** @type {number} */ (stack.pop());
      i++;
    } else if (c === ';') {
      break;
    } else {
      // A label and length belong to the node that has just been read or closed
      const before = i;
      nodes[current].label = label();
      const len = length();
      if (len !== undefined) nodes[current].length = len;
      // A stray character no reader takes (a lone "]") is skipped, so the loop always ends
      if (i === before) i++;
    }
  }
  if (stack.length) throw new Error('This tree has unbalanced parentheses');
  return nodes;
}

// The tree's branches as links between its named nodes, as the parts readParts takes
export function parse(contents) {
  const text = String(contents).replace(/^﻿/, '');
  const { branches, withLength } = branchLengths(text);
  if (withLength === 0) {
    throw new Error('This tree has no branch lengths, so it gives no distances between isolates');
  }
  const tree = readTree(text);
  const warnings = [];
  if (withLength < branches) {
    warnings.push(`Only ${withLength.toLocaleString()} of this tree's ${branches.toLocaleString()} branches have a length. The others count as 0.`);
  }
  // Each named node's index, the first time it is met; a repeat would join two isolates into one
  const named = new Map();
  tree.forEach((node, k) => {
    if (node.label === '') return;
    if (named.has(node.label)) throw new Error(`The name ${node.label} is used by more than one node in this tree`);
    named.set(node.label, k);
  });
  if (!named.size) throw new Error('This tree has no named nodes');
  // The branches as an undirected graph over every node, named or not
  const adjacent = tree.map(() => []);
  tree.forEach((node, k) => {
    if (node.parent < 0) return;
    const d = Number.isFinite(node.length) ? /** @type {number} */ (node.length) : 0;
    adjacent[k].push([node.parent, d]);
    adjacent[node.parent].push([k, d]);
  });
  const rows = [];
  let hidden = false;
  const rank = new Map([...named.values()].map((k, r) => [k, r]));
  for (const [id, start] of named) {
    // Walk outwards through unnamed nodes until a named one is met, summing the branch lengths
    const seen = new Set([start]);
    const queue = [[start, 0]];
    while (queue.length) {
      const [at, sum] = /** @type {[number, number]} */ (queue.pop());
      for (const [next, d] of adjacent[at]) {
        if (seen.has(next)) continue;
        seen.add(next);
        if (tree[next].label === '') {
          hidden = true;
          queue.push([next, sum + d]);
        } else if (rank.get(start) < rank.get(next)) {
          if (rows.length >= MAX_LINKS) throw new Error('This tree would give too many links');
          rows.push({ source: id, target: tree[next].label, distance: sum + d });
        }
      }
    }
  }
  if (hidden) {
    warnings.push('This tree has unnamed internal nodes, which are not isolates. The named nodes either side of one are linked directly, with the lengths of the branches between them added.');
  }
  return { links: rows, nodes: [...named.keys()].map(_id => ({ _id })), warnings };
}
