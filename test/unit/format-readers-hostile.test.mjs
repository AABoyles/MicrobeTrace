// @ts-check
// Hostile and odd input to the format readers in src/formats/ (#616): an empty file, a file of the
// wrong kind, JSON of the wrong shape, and fields that are missing or of the wrong type. Each reader
// either refuses in words a person can read (a rejection, or a result with a problem) or reads what
// is there, and none throws a raw TypeError. The well-formed readers are checked in their own
// tests (auspice.test.mjs and the others); format-file-modules.test.mjs covers the descriptors.
import test from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
import * as auspice from '../../src/formats/auspice.js';
import * as genbank from '../../src/formats/genbank.js';
import * as mega from '../../src/formats/mega.js';
import * as microreact from '../../src/formats/microreact.js';
import * as mstree from '../../src/formats/mstree.js';
import * as nexus from '../../src/formats/nexus.js';
import * as profile from '../../src/formats/profile.js';

// The profile reader uses the bundle's Papa (see formats-parse.test.mjs)
const require = createRequire(import.meta.url);
/** @type {any} */ (globalThis).Papa = require('papaparse');

/**
 * A reader's outcome on an input: 'ok' when it reads (with or without a problem), 'refused' when it
 * rejects or throws an Error with a message, and the message. A raw TypeError is a bug, so it fails.
 * @param {(text: string) => any} parse
 * @param {string} text
 */
async function outcome(parse, text) {
  try {
    const result = await parse(text);
    return { kind: result && result.problem ? 'refused' : 'ok', result };
  } catch (error) {
    const e = /** @type {any} */ (error);
    assert.ok(!(e instanceof TypeError), `a raw TypeError for ${JSON.stringify(text).slice(0, 60)}: ${e.message}`);
    assert.ok(typeof e.message === 'string' && e.message.length > 0, 'a refusal has a message');
    return { kind: 'refused', message: e.message };
  }
}

const EMPTY_AND_JUNK = ['', '   \n\t', 'hello world', '\u0000\u0001'];

test('every reader that needs a format refuses an empty or unrelated file in words, never with a raw TypeError', async () => {
  // (The profile reader reads any table, so it is checked on its own below)
  const readers = { auspice: auspice.parse, genbank: genbank.parse, mega: mega.parse, microreact: microreact.parse, mstree: mstree.parse, nexus: nexus.parse };
  for (const [name, parse] of Object.entries(readers)) {
    for (const text of EMPTY_AND_JUNK) {
      const got = await outcome(parse, text);
      assert.strictEqual(got.kind, 'refused', `${name} should refuse ${JSON.stringify(text)}`);
    }
  }
});

test('JSON of the wrong shape is refused by the JSON readers', async () => {
  for (const text of ['null', '[]', '42', '"tree"', '{}']) {
    assert.strictEqual((await outcome(auspice.parse, text)).kind, 'refused', 'auspice ' + text);
    assert.strictEqual((await outcome(microreact.parse, text)).kind, 'refused', 'microreact ' + text);
  }
});

test('an Auspice tree whose nodes are not objects is refused in words', async () => {
  const nullChild = '{"version":"v2","meta":{},"tree":{"name":"r","children":[null]}}';
  const numberChild = '{"version":"v2","meta":{},"tree":{"name":"r","node_attrs":{"div":1},"children":[5]}}';
  for (const text of [nullChild, numberChild]) {
    assert.match((await outcome(auspice.parse, text)).message, /not an object/);
  }
});

test('an Auspice tree with no divergence or dates is refused, not read as zero distances', async () => {
  const text = '{"version":"v2","meta":{},"tree":{"name":"r","children":[]}}';
  assert.match((await outcome(auspice.parse, text)).message, /no divergence \(node_attrs\.div\) or dates/);
});

test('a Microreact project that names only datasets or trees by a URL says it cannot read them', async () => {
  const text = '{"datasets":{"a":null},"trees":{"t":{}}}';
  assert.match((await outcome(microreact.parse, text)).message, /has no data table or tree to read/);
  // Arrays and numbers where an object is expected do not throw
  assert.strictEqual((await outcome(microreact.parse, '{"datasets":[1,null,"x"],"trees":[]}')).kind, 'refused');
});

test('a MEGA file with a header and no sequences has a problem, and does not throw', async () => {
  const got = await mega.parse('#mega\n!Title t;\n');
  assert.match(got.problem, /holds no sequences/);
});

test('a GenBank record with no sequence is read as a node with a warning', async () => {
  const got = await genbank.parse('LOCUS       X\n');
  assert.deepStrictEqual(got.nodes, [{ _id: 'X' }]);
  assert.deepStrictEqual(got.sequences, []);
  assert.deepStrictEqual(got.warnings, ['1 record has no sequence']);
});

test('a Nexus file with no block MicrobeTrace reads is refused, and one without its header is not Nexus', async () => {
  assert.match((await outcome(nexus.parse, '#NEXUS\n')).message, /no TREES, DATA, CHARACTERS, DISTANCES or TAXA block/);
  assert.match((await outcome(nexus.parse, '(A,B);')).message, /does not start with #NEXUS/);
});

test('a Newick tree with no branch lengths gives no distances, and one with no parentheses is refused', async () => {
  assert.match((await outcome(mstree.parse, '();')).message, /no branch lengths/);
  assert.match((await outcome(mstree.parse, 'A,B')).message, /no branch lengths|comma/);
});

test('an empty or header-only allele table gives no profiles, and a table of words gives nodes with no loci', async () => {
  // The profile reader takes any table; detection (profile-file.js) is what tells a profile table apart
  for (const text of ['', 'FILE,l1,l2\n']) {
    const got = await profile.parse(text);
    assert.deepStrictEqual(got.profiles, [], JSON.stringify(text));
    assert.strictEqual(got.total, 0);
  }
  const words = await profile.parse('FILE,country\ng1,Kenya\ng2,Chad\n');
  assert.deepStrictEqual(words.loci, []);
  assert.deepStrictEqual(words.nodes.map(n => n.country), ['Kenya', 'Chad']);
});
