// @ts-check
// A Newick tree: its leaves are the nodes, and the distances along the tree the links (#337).
export const name = 'newick';
export const label = 'a Newick tree';
export const extensions = ['nwk', 'newick'];

export const matchName = extension => extension.indexOf('nwk') > -1 || extension.indexOf('newick') > -1;

// Parenthesised and ended by a ";", with the parentheses balanced
const balanced = text => {
  let depth = 0;
  for (const c of text) {
    if (c === '(') depth++;
    else if (c === ')' && --depth < 0) return false;
  }
  return depth === 0;
};

export const detect = text => text.trimStart().startsWith('(') && /;\s*$/.test(text) && balanced(text);

// How many branches the text has and how many of them give a length, read from the text
// because patristic gives a branch with no length the length 0, as ":0" does (#408). Quoted
// labels and [comments] are blanked first, so a colon inside one is not a length.
export function branchLengths(text) {
  const bare = text.replace(/\[[^\]]*\]/g, '').replace(/'(?:[^']|'')*'/g, "''");
  const branches = (bare.match(/,/g) || []).length + (bare.match(/\(/g) || []).length;
  const withLength = (bare.match(/:/g) || []).length;
  const negative = (bare.match(/:\s*-/g) || []).length;
  return { branches, withLength, negative };
}

// The tree, its nodes ({ _id, origin }) and a link ({ source, target, origin, [metric]:
// distance }) between every pair of them. The links are made on demand, because a
// tree of n leaves has n(n - 1) / 2 of them (#337): linksOf(i) yields those between
// nodes[i] and the nodes before it, and linkCount is how many there are in all. A
// caller that adds each node before linksOf(its index) gets the pairs in the order
// they are met. `warnings` are things to tell the user. Throws when the tree has no branch
// lengths, since every distance would be 0 (#408). Needs patristic, a global of the bundle.
export function parse(contents, { origin, metric }) {
  const { branches, withLength, negative } = branchLengths(contents);
  if (withLength === 0) {
    throw new Error('This tree has no branch lengths, so it gives no distances. Open it in the Phylogenetic Tree view instead');
  }
  const warnings = [];
  if (withLength < branches) {
    warnings.push(`Only ${withLength.toLocaleString()} of this tree's ${branches.toLocaleString()} branches have a length. The others count as 0, so the distances through them are too short.`);
  }
  if (negative) {
    warnings.push(`This tree has ${negative.toLocaleString()} negative branch length${negative === 1 ? '' : 's'}, so some distances may be too short or negative.`);
  }
  const tree = patristic.parseNewick(contents);
  const { matrix, ids } = tree.toMatrix();
  const nodes = ids.map(_id => ({ _id, origin }));
  function* linksOf(i) {
    for (let j = 0; j < i; j++) {
      yield { source: ids[i], target: ids[j], origin, [metric]: parseFloat(matrix[i][j]) };
    }
  }
  const linkCount = ids.length * (ids.length - 1) / 2;
  return { tree, nodes, linksOf, linkCount, labels: ids, warnings };
}
