// The loading dialog's base pairs (#514): they follow the strands index.html draws, and each is
// a base and its complement
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { strandHeights, COMPLEMENT, randomBases, TURN, PAIRS } from '../../src/dna.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');

// The points of a strand's path in index.html: [x, y] pairs from its d attribute
const pointsOf = d => [...d.matchAll(/[ML]([\d.]+) ([\d.]+)/g)].map(m => [+m[1], +m[2]]);

test('the pairs end on the strands index.html draws, at every point of them', () => {
  const page = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const turns = ['dna-turn-back', 'dna-turn-front'].map(id => page.slice(page.indexOf(`id="${id}"`), page.indexOf('</g>', page.indexOf(`id="${id}"`))));
  let checked = 0;
  for (const turn of turns) {
    for (const [strand, side] of [['dna-strand-a', 0], ['dna-strand-b', 1]]) {
      const d = new RegExp(`class="${strand}" d="([^"]+)"`).exec(turn)[1];
      for (const [x, y] of pointsOf(d)) {
        // (The paths are drawn to a tenth)
        assert.ok(Math.abs(strandHeights(x, 0)[side] - y) < 0.06, `${strand} at ${x}: ${strandHeights(x, 0)[side]} vs ${y}`);
        checked++;
      }
    }
  }
  assert.ok(checked > 50, String(checked));
});

test('a whole turn brings the strands back to where they were', () => {
  for (const x of [0, 7, 60, 119]) {
    const [a, b] = strandHeights(x, 0), [a2, b2] = strandHeights(x, 1);
    assert.ok(Math.abs(a - a2) < 1e-9 && Math.abs(b - b2) < 1e-9);
    // Half a turn moves them
    assert.ok(Math.abs(strandHeights(x, 0.5)[0] - a) > 1 || Math.abs(a - 35) > 20);
  }
  assert.equal(TURN, 120);
});

test('each base pairs with its complement, and the bases are random', () => {
  assert.deepEqual(COMPLEMENT, { A: 'T', T: 'A', C: 'G', G: 'C' });
  const bases = randomBases();
  assert.equal(bases.length, PAIRS);
  assert.ok(bases.every(b => 'ACGT'.includes(b)));
  let seed = 1;
  const r01 = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const many = randomBases(400, r01);
  for (const base of 'ACGT') assert.ok(many.filter(b => b === base).length > 60, base);
});
