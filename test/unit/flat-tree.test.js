// workers/flat-tree.js (#369): trees sent between the page and the workers as flat
// arrays, which a structured clone copies at any depth. Run with: npm test
const test = require('node:test');
const assert = require('node:assert');
const patristic = require('../../vendor/patristic.min.js');
const MTFlatTree = require('../../workers/flat-tree.js');

// Through postMessage and back, as the page and a worker do
const roundTrip = branch => patristic.parseJSON(MTFlatTree.toObject(structuredClone(MTFlatTree.fromBranch(branch))));

test('a tree comes back the same: ids, branch lengths and the order of children', () => {
  const newick = '((a:1,b:3,c:0.5)x:2,(d:1)y:0.25,e:4)r;';
  assert.strictEqual(roundTrip(patristic.parseNewick(newick)).toNewick(), newick);
});

test('the flat form is pre-order, each parent before its children', () => {
  const flat = MTFlatTree.fromBranch(patristic.parseNewick('((a:1,b:3)x:2,c:4)r;'));
  assert.deepStrictEqual(flat.ids, ['r', 'x', 'a', 'b', 'c']);
  assert.deepStrictEqual(Array.from(flat.parents), [-1, 0, 1, 1, 0]);
  assert.deepStrictEqual(Array.from(flat.lengths), [0, 2, 1, 3, 4]);
});

test('a subtree flattens from its own root', () => {
  const tree = patristic.parseNewick('((a:1,b:3)x:2,c:4)r;');
  assert.strictEqual(roundTrip(tree.getDescendant('x')).toNewick(), '(a:1,b:3)x:2;');
});

test('a single leaf is a tree too', () => {
  assert.strictEqual(roundTrip(patristic.parseNewick('a:1;')).id, 'a');
});

test('numeric ids stay numbers', () => {
  const tree = new patristic.Branch({ id: 1, children: [{ id: 2, length: 1 }, { id: 3, length: 2 }] });
  assert.deepStrictEqual(roundTrip(tree).getLeaves().map(l => l.id), [2, 3]);
});

test('the arrays to transfer are the typed ones', () => {
  const flat = MTFlatTree.fromBranch(patristic.parseNewick('(a:1,b:2);'));
  assert.deepStrictEqual(MTFlatTree.transfer(flat), [flat.lengths.buffer, flat.parents.buffer]);
});

test('a tree 5,000 levels deep survives the structured clone a nested one overflows', () => {
  let newick = 'x0:1';
  for (let i = 1; i < 5000; i++) newick = '(' + newick + ',x' + i + ':1):1';
  const tree = patristic.parseNewick(newick + ';');
  const back = roundTrip(tree);
  assert.strictEqual(back.getLeaves().length, 5000);
  assert.strictEqual(back.toNewick(), tree.toNewick());
});
