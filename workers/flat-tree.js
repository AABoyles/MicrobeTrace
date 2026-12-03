// @ts-check
// A tree as flat arrays, for sending between the page and a worker (#369).
// postMessage copies nested objects with a structured clone, which recurses, so
// a tree thousands of levels deep (an unbalanced one, from a few thousand
// sequences) overflowed the stack on the way. Flat, it is three arrays of any
// depth, and two of them can be transferred rather than copied.
//
// An ES module (#334): the workers and the page import what they use from it.

// The tree under a patristic Branch, in pre-order: each node's id, the length
// of the branch to its parent, and its parent's position (-1 for the root).
// A parent comes before its children, which come in their order.
export function fromBranch(root) {
  const ids = [], lengths = [], parents = [], position = new Map();
  root.eachBefore(branch => {
    position.set(branch, ids.length);
    ids.push(branch.id);
    lengths.push(branch.length);
    parents.push(branch === root ? -1 : position.get(branch.parent));
  });
  return { ids, lengths: Float64Array.from(lengths), parents: Int32Array.from(parents) };
}

// The flat tree as nested { id, length, children } objects, for patristic.parseJSON
// (which, like everything here, doesn't recurse)
export function toObject(flat) {
  const { ids, lengths, parents } = flat, objects = new Array(ids.length);
  for (let i = 0; i < ids.length; i++) {
    const object = objects[i] = { id: ids[i], length: lengths[i] };
    if (parents[i] >= 0) {
      const parent = objects[parents[i]];
      (parent.children || (parent.children = [])).push(object);
    }
  }
  return objects[0];
}

// What to pass as postMessage's transfer list (the arrays are no use to the sender after)
export const transfer = flat => [flat.lengths.buffer, flat.parents.buffer];
