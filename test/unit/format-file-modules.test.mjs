// Unit tests for the format descriptors in src/formats/*-file.js (#616): what the Files view asks of
// each before it reads a file, its name matching and its content detection, without fetching the
// readers (the descriptor is what the app shell holds, Refs #421). formats-lazy.test.mjs checks
// that each descriptor agrees with its reader; formats-detect.test.mjs checks the registry as a whole.
import test from 'node:test';
import assert from 'node:assert';
import * as auspice from '../../src/formats/auspice-file.js';
import * as genbank from '../../src/formats/genbank-file.js';
import * as graphml from '../../src/formats/graphml-file.js';
import * as mega from '../../src/formats/mega-file.js';
import * as mstree from '../../src/formats/mstree-file.js';
import * as nexus from '../../src/formats/nexus-file.js';
import * as microreact from '../../src/formats/microreact-file.js';
import * as profile from '../../src/formats/profile-file.js';

test('each descriptor has a name, a label and a parse; all but GraphML also load their reader on demand', () => {
  for (const d of [auspice, genbank, graphml, mega, mstree, nexus, microreact, profile]) {
    assert.strictEqual(typeof d.name, 'string');
    assert.strictEqual(typeof d.label, 'string');
    assert.strictEqual(typeof d.parse, 'function');
  }
  // GraphML's reader is imported by its parse, so it has no load of its own
  for (const d of [auspice, genbank, mega, mstree, nexus, microreact, profile]) assert.strictEqual(typeof d.load, 'function');
});

test('Auspice JSON is a .json whose name says auspice, and whose contents are a v2 tree', () => {
  assert.strictEqual(auspice.matchName('json', 'ebola_auspice.json'), true);
  assert.strictEqual(auspice.matchName('json', 'tree.json'), false);
  assert.strictEqual(auspice.matchName('csv', 'auspice.csv'), false);
  assert.strictEqual(auspice.detect('{"version":"v2","meta":{"title":"x"},"tree":{"name":"root"}}'), true);
  assert.strictEqual(auspice.detect('{"version":"v2","meta":{},"tree":{"children":[]}}'), true);
  // Not v2, no tree, or not JSON at all
  assert.strictEqual(auspice.detect('{"version":"v1","meta":{},"tree":{"name":"r"}}'), false);
  assert.strictEqual(auspice.detect('{"version":"v2","meta":{},"tree":{}}'), false);
  assert.strictEqual(auspice.detect('{"version":"v2","meta":{ ,"tree":{'), false);
  assert.strictEqual(auspice.detect('[{"version":"v2"}]'), false);
});

test('a GenBank or EMBL file is found by its first line, or by its extension and a LOCUS or ID start', () => {
  assert.strictEqual(genbank.matchName('gbk'), true);
  assert.strictEqual(genbank.matchName('fasta'), false);
  assert.strictEqual(genbank.detect('LOCUS       AB000001 10 bp    DNA\nORIGIN\n'), true);
  assert.strictEqual(genbank.detect('ID   X56734; SV 1; linear; mRNA; STD; PLN; 1859 BP.\n'), true);
  // A CSV header that starts with ID is not EMBL
  assert.strictEqual(genbank.detect('ID,name\n1,a\n'), false);
  assert.strictEqual(genbank.detect('ID   x\n'), false);
  // A LOCUS line with one space is taken only from a name the format owns
  assert.strictEqual(genbank.detect('LOCUS x\n', 'notes.txt'), false);
  assert.strictEqual(genbank.detect('LOCUS x\n', 'seq.gb'), true);
});

test('GraphML is a .graphml, and its contents have a graphml element near the top', () => {
  assert.strictEqual(graphml.matchName('graphml'), true);
  assert.strictEqual(graphml.matchName('gexf'), false);
  assert.strictEqual(graphml.detect('<?xml version="1.0"?>\n<graphml xmlns="http://graphml.graphdrawing.org/xmlns">'), true);
  assert.strictEqual(graphml.detect('<html><body></body></html>'), false);
  assert.strictEqual(graphml.detect('{"graphml": 1}'), false);
});

test('MEGA is told by its #mega header, or by a #name line in a file with a MEGA extension', () => {
  assert.strictEqual(mega.matchName('meg'), true);
  assert.strictEqual(mega.matchName('fasta'), false);
  assert.strictEqual(mega.detect('#mega\n!Title sample;'), true);
  assert.strictEqual(mega.detect('#MEGA\n'), true);
  assert.strictEqual(mega.detect('#name1\nACGT\n', 'align.meg'), true);
  assert.strictEqual(mega.detect('#name1\nACGT\n', 'align.fasta'), false);
  // Nexus's header is not MEGA's, whatever the name
  assert.strictEqual(mega.detect('#NEXUS\nbegin taxa;'), false);
});

test('Nexus is told by its #NEXUS header, in any case, whatever the file is called', () => {
  assert.strictEqual(nexus.matchName('nxs'), true);
  assert.strictEqual(nexus.matchName('tre'), false);
  assert.strictEqual(nexus.detect('#NEXUS\nbegin taxa;'), true);
  assert.strictEqual(nexus.detect('  #nexus\n'), true);
  assert.strictEqual(nexus.detect('#mega\n'), false);
  assert.strictEqual(nexus.detect('(A,B);'), false);
});

test('GrapeTree MSTree is a Newick tree in a file named as one', () => {
  assert.strictEqual(mstree.matchName('mstree'), true);
  assert.strictEqual(mstree.matchName('nwk'), false);
  assert.strictEqual(mstree.detect('(A:1,B:2);', 'run1_mstree.txt'), true);
  assert.strictEqual(mstree.detect('(A:1,B:2);', 'GrapeTree.nwk'), true);
  assert.strictEqual(mstree.detect('(A:1,B:2);', 'tree.nwk'), false, 'a Newick file with no tree name is not one');
  assert.strictEqual(mstree.detect('A,B', 'run_mstree.txt'), false, 'not Newick');
});

test('a Microreact project is a JSON object with datasets or trees and the keys its shape needs', () => {
  assert.strictEqual(microreact.matchName('microreact'), true);
  assert.strictEqual(microreact.matchName('json'), false);
  assert.strictEqual(microreact.detect('{"datasets":{"a":{}},"files":{"b":{}}}'), true);
  assert.strictEqual(microreact.detect('{"schema":"microreact-v2","trees":{"t":{}}}'), true);
  assert.strictEqual(microreact.detect('{"trees":{}}'), false, 'no files and no schema');
  assert.strictEqual(microreact.detect('{"format": 2}'), false, 'a session is not checked as a project');
  assert.strictEqual(microreact.detect('not json {"datasets":'), false);
});

test('an allele profile table is named for its scheme, and detected by its calls and its header', () => {
  assert.strictEqual(profile.matchName('tsv', 'my_cgmlst_profiles.tsv'), true);
  assert.strictEqual(profile.matchName('tsv', 'data.tsv'), false);
  const loci = ['l1', 'l2', 'l3', 'l4', 'l5', 'l6', 'l7', 'l8', 'l9'];
  const table = (rows, delimiter = ',') => () => ({ rows, usable: true, delimiter });
  const body = [['g1', '1', '2', '3', '4', '5', '6', '7', '8', '9'], ['g2', '1', '2', '3', '4', '5', '6', '7', '8', '10']];
  assert.strictEqual(profile.detect('', 'x.csv', table([['FILE', ...loci], ...body])), true);
  // Not usable, or a table of text, is not a profile
  assert.strictEqual(profile.detect('', 'x.csv', () => ({ rows: [], usable: false, delimiter: ',' })), false);
  const words = [['FILE', 'country', 'host'], ['g1', 'Kenya', 'cow'], ['g2', 'Chad', 'goat']];
  assert.strictEqual(profile.detect('', 'x.csv', table(words)), false);
});
