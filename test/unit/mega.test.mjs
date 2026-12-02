// MEGA files (#303): detection, sequences (sequential, interleaved, with "."), distance
// matrices, malformed input, and the round trip through the Sequences view's export.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import * as mega from '../../src/formats/mega.js';
import { detectFormat, guessByName } from '../../src/formats/index.js';

globalThis.Papa = createRequire(import.meta.url)('papaparse');
const fixture = name => fs.readFileSync(new URL('../e2e/fixtures/' + name, import.meta.url), 'utf8');

test('detects the #mega header in any case, and #name lines only with a MEGA extension', () => {
  assert.strictEqual(detectFormat('#MEGA\n!Title x;\n#a\nAC\n', 'x.txt').kind, 'mega');
  assert.strictEqual(detectFormat('﻿\n#mega\n#a\nAC\n', 'x.txt').kind, 'mega');
  assert.strictEqual(detectFormat('#a\nACGT\n#b\nACGA\n', 'x.meg').kind, 'mega');
  assert.notStrictEqual(detectFormat('#a\nACGT\n', 'x.csv').kind, 'mega');
  assert.notStrictEqual(detectFormat('#megabyte,x\n1,2\n', 'x.csv').kind, 'mega');
  for (const ext of ['meg', 'mega', 'mas']) assert.strictEqual(guessByName('f.' + ext), 'mega');
});

test('the header, commands over several lines and comments are not sequences', () => {
  const r = mega.parse(fixture('seqs.mega'));
  assert.strictEqual(r.kind, 'sequences');
  assert.deepStrictEqual(r.sequences.map(s => s.id), ['P1', 'P2', 'P3', 'P4']);
  assert.strictEqual(r.sequences[0].seq, 'ACGTACGTACGTACGTACGT');
  const multi = mega.parse('#mega\r\n!Title a\r\n  long title;\r\n!Format\r\n DataType=DNA;\r\n#a\r\nac gt\r\n#b\r\nacgt\r\n');
  assert.deepStrictEqual(multi.sequences, [{ id: 'a', seq: 'ACGT' }, { id: 'b', seq: 'ACGT' }]);
});

test('interleaved blocks are joined and "." means the first sequence\'s character', () => {
  const r = mega.parse('#mega\n!Format DataType=DNA MatchChar=.;\n#a\nACGT\n#b\n..T.\n#a\nGGCC\n#b\n.A..\n');
  assert.deepStrictEqual(r.sequences, [{ id: 'a', seq: 'ACGTGGCC' }, { id: 'b', seq: 'ACTTGACC' }]);
});

test('a lower triangle, an upper triangle and one with its diagonal give the same square', () => {
  const lower = mega.parse(fixture('dm.mega'));
  assert.strictEqual(lower.kind, 'matrix');
  assert.deepStrictEqual(lower.ids, ['A', 'B', 'C', 'D']);
  const rows = lower.csv.split('\n');
  assert.strictEqual(rows[0], ',"A","B","C","D"');
  assert.strictEqual(rows[1], '"A",0,0.01,0.02,0.04');
  assert.strictEqual(rows[4], '"D",0.04,0.05,0.06,0');
  const upper = mega.parse('#mega\n!Format DataType=Distance DataFormat=UpperRight;\n#A\n#B\n#C\n#D\n0.01 0.02 0.04\n0.03 0.05\n0.06\n');
  assert.strictEqual(upper.csv, lower.csv);
  const diagonal = mega.parse('#mega\n!Format DataType=Distance;\n#A\n#B\n0\n0.5 0\n');
  assert.strictEqual(diagonal.csv, ',"A","B"\n"A",0,0.5\n"B",0.5,0');
  assert.strictEqual(mega.parse('#mega\n!Format DataType=Distance;\n#A\n#B\n#C\n?\n0.2 0.3\n').csv.split('\n')[1], '"A",0,,0.2');
});

test('malformed files say why', () => {
  assert.ok(mega.parse('#mega\n!Title x;\n').problem);
  assert.ok(mega.parse('').problem);
  assert.match(mega.parse('#mega\n!Format DataType=Distance;\n#A\n#B\n#C\n0.1\n').problem, /needs 3 distances/);
  assert.ok(mega.parse('#mega\n!Format DataType=Distance;\n#A\n').problem);
  // hostile names stay text, and a prototype name is an ordinary sequence
  const r = mega.parse('#mega\n#__proto__\nACGT\n#<img src=x onerror=alert(1)>\nACGT\n');
  assert.deepStrictEqual(r.sequences.map(s => s.id), ['__proto__', '<img src=x onerror=alert(1)>']);
  const names = Array.from({ length: 5001 }, (_, i) => '#n' + i).join('\n');
  assert.match(mega.parse('#mega\n!Format DataType=Distance;\n' + names).problem, /more than 5,000/);
  assert.strictEqual(mega.parse('#mega\n#a\n' + 'A'.repeat(2e6) + '\n').sequences[0].seq.length, 2e6);
});

test('what the Sequences view exports is read back as the same alignment', () => {
  const records = [{ id: 'P1', seq: 'ACGT-ACGT' }, { id: 'P 2', seq: 'ACGTNACGT' }, { id: 'P3', seq: 'ACG--ACGA' }];
  const text = mega.write(records, 'my; export');
  assert.match(text, /^#mega\r\n!Title my export;\r\n!Format DataType=Nucleotide;\r\n/);
  assert.strictEqual(detectFormat(text, 'x.mega').kind, 'mega');
  const back = mega.parse(text);
  assert.deepStrictEqual(back.sequences, records.map(r => ({ id: r.id.replace(' ', '_'), seq: r.seq })));
  assert.strictEqual(mega.toFasta(back.sequences), '>P1\nACGT-ACGT\n>P_2\nACGTNACGT\n>P3\nACG--ACGA\n');
});
