// Loaded files are read in slices on the page and parsed in workers from the File itself
// (#482): src/file-source.js, the parse workers given a Blob, the detection worker, and the
// helpers that read only a file's first lines. Run with: npm test
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { readText, keepSource, sourceFor, headOf, releaseTexts, isReleased, releasedBlob, textOf, withTexts, restoreTexts } from '../../src/file-source.js';
import { firstLines, countLines, tableSample } from '../../src/formats/shared.js';
import { detectFormat } from '../../src/formats/index.js';
import { gunzipText } from '../../src/formats/vcf.js';
import { parseFasta, parseFastaBlob } from '../../workers/parse-fasta.js';
import { parseCsvMatrix } from '../../workers/parse-csv-matrix.js';
import { parseLinks } from '../../workers/parse-links.js';
import { parseProfiles } from '../../workers/parse-profiles.js';
import { parseVcf } from '../../workers/parse-vcf.js';

const require = createRequire(import.meta.url);
const { runWorker, loadApp } = require('../golden/harness.js');
globalThis.Papa = require('papaparse');
const fixtureText = name => fs.readFileSync(new URL('../e2e/fixtures/' + name, import.meta.url), 'utf8');
const fixtureBytes = name => fs.readFileSync(new URL('../e2e/fixtures/' + name, import.meta.url));

// A Blob-like whose stream gives the bytes in the chunks named, to split lines, \r\n and
// characters between chunks as a browser's stream may
const chunked = (...parts) => ({
  stream: () => new ReadableStream({
    start(controller) {
      parts.forEach(p => controller.enqueue(typeof p === 'string' ? new TextEncoder().encode(p) : p));
      controller.close();
    }
  })
});

test('readText reads what blob.text() does, in slices, with its first slice as the head', async () => {
  // é is two bytes in UTF-8: slices of 3 bytes split it, and the decoder must join it up
  const text = 'id,é\nàb,ç\n'.repeat(5);
  const blob = new Blob(['﻿' + text]);
  const read = await readText(blob, 3);
  assert.strictEqual(read.text, await blob.text());
  assert.strictEqual(read.text, text, 'the byte order mark is dropped, as readAsText drops it');
  assert.ok(text.startsWith(read.head) && read.head.length > 0 && read.head.length <= 3);
  // A file of one slice is its own head; an empty file is ''
  assert.deepStrictEqual(await readText(new Blob(['a\nb\n'])), { text: 'a\nb\n', head: 'a\nb\n' });
  assert.deepStrictEqual(await readText(new Blob([])), { text: '', head: '' });
  // Bytes that aren't UTF-8 read as U+FFFD, as readAsText reads them (#430)
  assert.strictEqual((await readText(new Blob([new Uint8Array([0x61, 0xff, 0x62])]))).text, 'a�b');
});

test('a worker is sent the File only while the text is still its whole text', () => {
  const blob = new Blob(['>a\nACGT\n']);
  const file = { name: 'a.fasta', contents: '>a\nACGT\n' };
  keepSource(file, blob, '>a\n');
  assert.strictEqual(sourceFor(file), blob);
  assert.strictEqual(sourceFor(file, file.contents), blob);
  assert.strictEqual(headOf(file), '>a\n');
  // Text made from it (a PHYLIP alignment's FASTA) is sent as the text
  assert.strictEqual(sourceFor(file, '>b\nAC\n'), '>b\nAC\n');
  // A copy of the entry (as a matrix read from a sheet is) has no File
  const copy = Object.assign({}, file);
  assert.strictEqual(sourceFor(copy), copy.contents);
  assert.strictEqual(headOf(copy), copy.contents);
  // Contents replaced since: the new text, and its own head
  file.contents = '>c\nGG\n';
  assert.strictEqual(sourceFor(file), '>c\nGG\n');
  assert.strictEqual(headOf(file), '>c\nGG\n');
});

test('a large file\'s text is let go after a launch, and read again from its File when needed (#502)', async () => {
  const text = '>a\nACGT\n'.repeat(4);
  const blob = new Blob([text]);
  const big = { name: 'a.fasta', format: 'fasta', contents: text };
  const small = { name: 'b.csv', format: 'node', contents: 'id\nx\n' };
  const tree = { name: 't.nwk', format: 'newick', contents: '(a:1,b:2);'.repeat(4) };
  const saved = { name: 'c.fasta', format: 'fasta', contents: text }; // (from a session file: no File)
  keepSource(big, blob, '>a\n');
  keepSource(small, new Blob([small.contents]));
  keepSource(tree, new Blob([tree.contents]));
  const files = [big, small, tree, saved];
  // Only files longer than the minimum, with a File, that are not trees
  assert.strictEqual(releaseTexts(files, 10), 1);
  assert.strictEqual(big.contents, undefined);
  assert.ok(isReleased(big) && !isReleased(small) && !isReleased(tree) && !isReleased(saved));
  assert.strictEqual(releasedBlob(big), blob);
  // Workers are sent the File, and previews read the start kept
  assert.strictEqual(sourceFor(big), blob);
  assert.strictEqual(headOf(big), '>a\n');
  assert.strictEqual(releaseTexts(files, 10), 0, 'once');
  // A save reads it into a copy, and the entry stays let go
  assert.strictEqual(await textOf(big), text);
  const copies = await withTexts(files);
  assert.notStrictEqual(copies, files);
  assert.strictEqual(copies[0].contents, text);
  assert.strictEqual(copies[1], small);
  assert.strictEqual(big.contents, undefined);
  assert.strictEqual(await withTexts([small, saved]).then(f => f.length), 2);
  // The Files view reads it back into the entry, which is then as it was
  await restoreTexts(files);
  assert.strictEqual(big.contents, text);
  assert.ok(!isReleased(big));
  assert.strictEqual(sourceFor(big), blob);
  // A File that can't be read again says so, for the user
  const gone = { name: 'gone.fasta', rawName: 'gone.fasta', format: 'fasta', contents: text };
  const broken = new Blob([text]);
  keepSource(gone, broken);
  releaseTexts([gone], 0);
  broken.text = async () => { throw Object.assign(new Error('changed'), { name: 'NotReadableError' }); };
  await assert.rejects(textOf(gone), error => error.forUser && /"gone\.fasta" could not be read again/.test(error.message));
});

test('a session saved with a file\'s text let go is the session saved with the text in hand (#502)', async () => {
  const a = loadApp({});
  const text = '>a\nACGT\n>b\nACGA\n'.repeat(50);
  a.ctx.session.files = [{ name: 'a.fasta', format: 'fasta', contents: text }, { name: 'b.xlsx', contents: new Uint8Array([1, 2, 3]).buffer }];
  const inHand = await a.MT.sessionJSON();
  keepSource(a.ctx.session.files[0], new Blob([text]));
  assert.strictEqual(releaseTexts(a.ctx.session.files, 0), 1);
  assert.strictEqual(await a.MT.sessionJSON(), inHand);
  // and the live session still has let it go
  assert.strictEqual(a.ctx.session.files[0].contents, undefined);
});

test('a saved session cannot give a file a source: what it holds is sent as text', () => {
  // A session's JSON gives a "blob" or "source" of its own, which is never read
  const file = JSON.parse('{"name":"x.csv","contents":"a,b\\n1,2\\n","blob":{"size":1},"source":{"text":"a"}}');
  assert.strictEqual(sourceFor(file), file.contents);
  assert.strictEqual(headOf(file), file.contents);
  // keepSource takes only a real Blob, and only for text
  keepSource(file, /** @type {any} */ ({ text: () => 'x' }));
  assert.strictEqual(sourceFor(file), file.contents);
  keepSource({ contents: new ArrayBuffer(2) }, new Blob(['x']));
});

test('firstLines and countLines read no further than they need', () => {
  assert.strictEqual(firstLines('a\nb\nc\n', 2), 'a\nb\n');
  assert.strictEqual(firstLines('a\nb', 5), 'a\nb');
  assert.strictEqual(firstLines('a\r\nb\r\nc', 1), 'a\r\n');
  assert.strictEqual(firstLines('', 3), '');
  assert.strictEqual(countLines('a\n\n b\r\nc\rd'), 4);
  assert.strictEqual(countLines('a\n \n'), 1);
  assert.strictEqual(countLines('a\nb\nc\nd\ne\n', 2), 3, 'stops one past the most it is asked to count');
  assert.strictEqual(countLines(''), 0);
});

test('detection is unchanged on a large table and matrix, though it reads only their start', () => {
  // A link list of 20,000 rows: sampled from its first lines, with the same delimiter
  const links = 'source;target;distance\n' + Array.from({ length: 20000 }, (_, i) => `n${i};n${i + 1};0.0${i % 10}`).join('\n') + '\n';
  assert.deepStrictEqual(detectFormat(links, 'x.csv'), { delimiter: ';' });
  assert.strictEqual(tableSample(links).rows.length, 60);
  // A square matrix of 300 rows is still a matrix, and one cut short is not
  const ids = Array.from({ length: 300 }, (_, i) => 'id' + i);
  const matrix = ',' + ids.join(',') + '\n' + ids.map((id, r) => id + ',' + ids.map((_, c) => Math.abs(r - c) / 1000).join(',')).join('\n') + '\n';
  assert.strictEqual(detectFormat(matrix, 'm.csv').kind, 'matrix');
  assert.notStrictEqual(detectFormat(matrix.split('\n').slice(0, 200).join('\n'), 'm.csv').kind, 'matrix');
  // A matrix with more rows than columns is not one
  assert.notStrictEqual(detectFormat(matrix + 'idx,' + ids.map(() => 0).join(',') + '\n', 'm.csv').kind, 'matrix');
});

test('the detection worker finds what detectFormat does, from the File', async () => {
  for (const name of ['links.csv', 'nodes.csv', 'dm.csv', 'seqs.fasta', 'outbreak.vcf', 'paup.nex', 'tree.txt', 'grapetree-profile.tsv', 'auspice.json']) {
    const text = fixtureText(name);
    const { kind = null, delimiter } = detectFormat(text, name);
    assert.deepStrictEqual(await runWorker('workers/detect-format.js', { file: new Blob([text]), name }), { kind, delimiter }, name);
  }
});

test('each parse worker gives the same from the File as from its text', async () => {
  const same = async (script, message, blobMessage) => {
    assert.deepStrictEqual(await runWorker(script, blobMessage), await runWorker(script, message), script);
  };
  const fasta = fixtureText('seqs.fasta');
  const fromText = await runWorker('workers/parse-fasta.js', fasta);
  const fromBlob = await runWorker('workers/parse-fasta.js', new Blob([fasta]));
  assert.deepStrictEqual(fromBlob.nodes, fromText.nodes);
  assert.ok(fromText.nodes.length > 0);
  const matrix = fixtureText('dm.csv');
  const m1 = await runWorker('workers/parse-csv-matrix.js', matrix), m2 = await runWorker('workers/parse-csv-matrix.js', new Blob([matrix]));
  assert.deepStrictEqual(m2.data, m1.data);
  assert.deepStrictEqual(parseCsvMatrix(matrix).data, m1.data);
  const links = fixtureText('links.csv');
  await same('workers/parse-links.js', { text: links, delimiter: ',', field1: 'source', field2: 'target' }, { text: new Blob([links]), delimiter: ',', field1: 'source', field2: 'target' });
  assert.deepStrictEqual(await runWorker('workers/parse-links.js', { text: new Blob([links]), delimiter: ',', field1: 'source', field2: 'target' }), parseLinks({ text: links, delimiter: ',', field1: 'source', field2: 'target' }));
  const profiles = fixtureText('grapetree-profile.tsv');
  await same('workers/parse-profiles.js', { text: profiles, delimiter: '\t', idColumn: 'None' }, { text: new Blob([profiles]), delimiter: '\t', idColumn: 'None' });
  assert.deepStrictEqual(await runWorker('workers/parse-profiles.js', { text: new Blob([profiles]), delimiter: '\t', idColumn: 'None' }), parseProfiles({ text: profiles, delimiter: '\t', idColumn: 'None' }));
  const vcf = fixtureText('outbreak.vcf');
  assert.deepStrictEqual(await runWorker('workers/parse-vcf.js', new Blob([vcf])), parseVcf(vcf));
});

test('FASTA read as a stream joins lines, \\r\\n and characters split between chunks', async () => {
  const text = '﻿; note\r\n>a first\r\nAC\r\ngt\r\n\r\n>b\nNN\n>ç\nA';
  const bytes = new TextEncoder().encode(text);
  // Every split of the bytes into two chunks, and one byte at a time
  for (let at = 0; at <= bytes.length; at++) {
    assert.deepStrictEqual(await parseFastaBlob(chunked(bytes.slice(0, at), bytes.slice(at))), parseFasta(text), 'split at ' + at);
  }
  assert.deepStrictEqual(await parseFastaBlob(chunked(...Array.from(bytes, b => new Uint8Array([b])))), parseFasta(text));
  assert.deepStrictEqual(await parseFastaBlob(new Blob([])), []);
  assert.deepStrictEqual(parseFasta(text), [{ id: 'a', description: 'first', seq: 'ACGT' }, { id: 'b', seq: 'NN' }, { id: 'ç', seq: 'A' }]);
});

test('a gzipped VCF is unzipped from its File as from its bytes', async () => {
  const gz = fixtureBytes('outbreak.vcf.gz');
  assert.strictEqual(await gunzipText(new Blob([gz])), await gunzipText(gz));
  assert.strictEqual(await gunzipText(new Blob([zlib.gzipSync('x\n')])), 'x\n');
});
