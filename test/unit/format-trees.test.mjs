// Choosing a tree from a file that holds several (#316, #310): src/formats/nexus.js and
// microreact.js take options.tree (from 0) and export listTrees, which the Files view's Tree menu
// uses (see the composite contract in src/formats/index.js).
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import * as nexus from '../../src/formats/nexus.js';
import * as microreact from '../../src/formats/microreact.js';

globalThis.Papa = createRequire(import.meta.url)('papaparse');
const fixture = name => fs.readFileSync(new URL('../e2e/fixtures/' + name, import.meta.url), 'utf8');

test('Nexus: a tree is chosen by its index, and the default stays the first', () => {
  const text = fixture('beast.trees.nex');
  assert.deepStrictEqual(nexus.listTrees(text), { count: 3, shown: [{ index: 0, name: 'STATE_0' }, { index: 1, name: 'STATE_1000' }, { index: 2, name: 'STATE_2000' }] });
  const second = nexus.parse(text, { tree: 1 });
  assert.strictEqual(second.tree, "((A_2019:0.5,B_2020:0.5):0.5,('C [ward 3]':0.5,'D''s case':0.5):0.5);");
  assert.deepStrictEqual(second.warnings, ['It holds 3 trees; only tree 2, "STATE_1000", was read.']);
  assert.strictEqual(nexus.parse(text, { tree: 0 }).tree, nexus.parse(text).tree);
  assert.throws(() => nexus.parse(text, { tree: 3 }), /has 3 trees, so there is no tree 4/);
  assert.deepStrictEqual(nexus.listTrees('not nexus'), { count: 0, shown: [] });
});

test('Nexus: listTrees names the first and last few trees of a 20,000-tree posterior cheaply', () => {
  const many = ['#NEXUS', 'begin trees;', 'translate 1 a, 2 b, 3 c;']
    .concat(Array.from({ length: 20000 }, (_, i) => `tree STATE_${i} [&lnP=-${i}] = [&R] ((1[&rate=1]:0.${i % 9 + 1},2:0.5):0.5,3:1);`), ['end;']).join('\n');
  const start = performance.now();
  const listed = nexus.listTrees(many);
  assert.ok(performance.now() - start < 1000);
  assert.strictEqual(listed.count, 20000);
  assert.deepStrictEqual(listed.shown.map(t => t.index), [0, 1, 2, 3, 4, 19995, 19996, 19997, 19998, 19999]);
  assert.strictEqual(listed.shown[9].name, 'STATE_19999');
  assert.strictEqual(nexus.parse(many, { tree: 19999 }).tree, '((a:0.2,b:0.5):0.5,c:1);');
});

test('Microreact: a project with several trees reads the one chosen, and lists them', () => {
  const project = fixture('outbreak.microreact');
  const two = JSON.parse(project);
  const first = Object.values(two.trees)[0];
  two.trees = [first, { id: 't2', title: 'Second', newickString: '((S1:1,S2:1):1,(S3:1,S4:1):1);' }];
  const text = JSON.stringify(two);
  const listed = microreact.listTrees(text);
  assert.strictEqual(listed.count, 2);
  assert.strictEqual(listed.shown[1].name, 'Second');
  assert.match(microreact.parse(text).warnings.join(' '), /holds 2 trees; only the first/);
  const b = microreact.parse(text, { tree: 1 });
  assert.strictEqual(b.tree, '((S1:1,S2:1):1,(S3:1,S4:1):1);');
  assert.match(b.warnings.join(' '), /only tree 2, "Second", was read/);
  assert.throws(() => microreact.parse(text, { tree: 2 }), /no tree 3/);
  assert.deepStrictEqual(microreact.listTrees('{"a":1}'), { count: 0, shown: [] });
  assert.strictEqual(microreact.listTrees(project).count, 1);
});
