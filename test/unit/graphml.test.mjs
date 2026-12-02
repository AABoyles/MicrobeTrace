// Unit tests for the GraphML export (#314): escaping of IDs, names and values, the
// characters XML 1.0 forbids, the types of the keys, NaN and Infinity, an empty network,
// and that the output is well formed. Node has no XML parser, so well-formedness is checked
// here by its tags: each opened element is closed in order, and no bare & or < is left in
// the text. Run with: npm test
import test from 'node:test';
import assert from 'node:assert';
import { toGraphML, xmlText } from '../../src/formats/graphml.js';

// Checks that a document is well formed: the tags nest and close, every & starts a
// reference, and no < or > is left in the text. Returns the names of the elements opened.
function wellFormed(xml) {
  assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n'), 'has the XML declaration');
  const body = xml.replace(/^<\?xml[^>]*\?>/, '');
  const stack = [], opened = [];
  for (const [tag] of body.matchAll(/<[^>]*>/g)) {
    if (tag.startsWith('<?')) continue;
    if (tag.startsWith('</')) {
      assert.strictEqual(stack.pop(), tag.slice(2, -1), 'closing tag matches the open one: ' + tag);
    } else if (tag.endsWith('/>')) {
      opened.push(tag.match(/^<([\w:.-]+)/)[1]);
    } else {
      const name = tag.match(/^<([\w:.-]+)/)[1];
      stack.push(name);
      opened.push(name);
    }
  }
  assert.deepStrictEqual(stack, [], 'every element is closed');
  const text = body.replace(/<[^>]*>/g, '');
  assert.doesNotMatch(text, /[<>]/);
  assert.doesNotMatch(body, /&(?!(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/);
  assert.doesNotMatch(body, /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
  return opened;
}

// The value of one attribute of the first tag that matches
const attr = (xml, tag, name) => {
  const m = new RegExp(`<${tag}\\b[^>]*\\b${name}="([^"]*)"`).exec(xml);
  return m && m[1];
};

test('xmlText escapes the five markup characters', () => {
  assert.strictEqual(xmlText('<script>alert("x")</script>'), '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
  assert.strictEqual(xmlText("a&b and 'c'"), 'a&amp;b and &apos;c&apos;');
  assert.strictEqual(xmlText('Zürich 🙂'), 'Zürich 🙂', 'non-ASCII text is kept');
});

test('xmlText drops the characters XML 1.0 forbids, and keeps tab, newline and carriage return', () => {
  assert.strictEqual(xmlText('a\u0001b\u0000c￾d'), 'abcd');
  assert.strictEqual(xmlText('a\tb\nc\rd'), 'a\tb\nc\rd');
  assert.strictEqual(xmlText('x\uD800y'), 'xy', 'a lone surrogate is dropped');
  assert.strictEqual(xmlText('\u{1F642}'), '\u{1F642}', 'a surrogate pair is kept');
});

test('hostile IDs, field names and values are escaped and the file is well formed', () => {
  const nodes = [
    { _id: '<script>', distance: 1, note: 'a&b' },
    { _id: 'a&b', distance: 2, note: '"quoted" \'single\'' },
    { _id: 'Zürich 🙂', distance: 3, note: 'ctl\u0001' }
  ];
  const links = [
    { source: '<script>', target: 'a&b', tn93: 0.5 },
    { source: 'a&b', target: 'Zürich 🙂', tn93: 0.25 }
  ];
  const xml = toGraphML(nodes, links, ['_id', 'distance', 'note'], ['tn93']);
  wellFormed(xml);
  assert.ok(!xml.includes('<script>'), 'no raw script tag');
  assert.ok(xml.includes('&lt;script&gt;'));
  assert.ok(xml.includes('a&amp;b'));
  assert.ok(xml.includes('&quot;quoted&quot; &apos;single&apos;'));
  assert.ok(xml.includes('Zürich 🙂'));
  assert.ok(xml.includes('ctl</data>'), 'the control character is dropped from the value');
  assert.strictEqual((xml.match(/<node /g) || []).length, 3);
  assert.strictEqual((xml.match(/<edge /g) || []).length, 2);
});

test('a field named __proto__ is written as a field, not as the prototype', () => {
  const node = JSON.parse('{"_id":"x","__proto__":"proto value"}');
  const xml = toGraphML([node], [], ['_id', '__proto__'], []);
  wellFormed(xml);
  assert.ok(xml.includes('attr.name="__proto__"'));
  assert.ok(xml.includes('>proto value</data>'));
});

test('keys are typed by their values: boolean, int, double and string', () => {
  const nodes = [
    { _id: 'a', flag: true, count: 3, ratio: 0.5, label: 'x', mixed: 1 },
    { _id: 'b', flag: false, count: 7, ratio: 2, label: 'y', mixed: 'two' }
  ];
  const xml = toGraphML(nodes, [], ['_id', 'flag', 'count', 'ratio', 'label', 'mixed'], []);
  wellFormed(xml);
  const type = name => new RegExp(`attr\\.name="${name}" attr\\.type="(\\w+)"`).exec(xml)[1];
  assert.strictEqual(type('_id'), 'string');
  assert.strictEqual(type('flag'), 'boolean');
  assert.strictEqual(type('count'), 'int');
  assert.strictEqual(type('ratio'), 'double');
  assert.strictEqual(type('label'), 'string');
  assert.strictEqual(type('mixed'), 'string', 'a number and a text in one field make it a string');
  assert.ok(xml.includes('>true</data>') && xml.includes('>false</data>'));
});

test('an int beyond 32 bits is a double, and a list is written joined', () => {
  const xml = toGraphML([{ _id: 'a', big: 2 ** 40, origin: ['f1', 'f2'] }], [], ['_id', 'big', 'origin'], []);
  assert.strictEqual(new RegExp('attr\\.name="big" attr\\.type="(\\w+)"').exec(xml)[1], 'double');
  assert.ok(xml.includes('>f1; f2</data>'));
});

test('NaN and Infinity distances are written as no data element, and do not change the type', () => {
  const nodes = [{ _id: 'a', n: 1 }, { _id: 'b', n: 2 }, { _id: 'c', n: 3 }];
  const links = [
    { source: 'a', target: 'b', distance: 0.1 },
    { source: 'b', target: 'c', distance: NaN },
    { source: 'a', target: 'c', distance: Infinity }
  ];
  const xml = toGraphML(nodes, links, ['_id', 'n'], ['distance']);
  wellFormed(xml);
  assert.strictEqual(new RegExp('attr\\.name="distance" attr\\.type="(\\w+)"').exec(xml)[1], 'double');
  assert.strictEqual((xml.match(/<data key="ek0">/g) || []).length, 1, 'only the finite distance is written');
  assert.doesNotMatch(xml, /NaN|Infinity/);
  assert.strictEqual((xml.match(/<edge /g) || []).length, 3, 'the links are still written');
});

test('a null or missing value is written as no data element', () => {
  const xml = toGraphML([{ _id: 'a', note: null }, { _id: 'b' }], [], ['_id', 'note'], []);
  wellFormed(xml);
  assert.strictEqual((xml.match(/<data /g) || []).length, 2, 'only the IDs');
});

test('an empty network is a well-formed graph with no nodes or edges', () => {
  const xml = toGraphML([], [], ['_id'], ['distance']);
  const opened = wellFormed(xml);
  assert.ok(opened.includes('graphml') && opened.includes('graph'));
  assert.strictEqual(attr(xml, 'graph', 'edgedefault'), 'undirected');
  assert.doesNotMatch(xml, /<node |<edge /);
  assert.strictEqual(wellFormed(toGraphML([], [])).length, 2, 'with no fields either');
});

test('the edge default follows directed, and a link to a node that is not written is left out', () => {
  const xml = toGraphML([{ _id: 'a' }, { _id: 'b' }], [
    { source: 'a', target: 'b' },
    { source: 'a', target: 'gone' }
  ], ['_id'], [], true);
  wellFormed(xml);
  assert.strictEqual(attr(xml, 'graph', 'edgedefault'), 'directed');
  assert.strictEqual((xml.match(/<edge /g) || []).length, 1);
});

test('the node and edge elements take the first node with an ID, and no field name becomes an XML ID', () => {
  const xml = toGraphML([{ _id: '1' }, { _id: '1' }, { _id: '2' }], [{ source: '1', target: '2' }], ['_id'], []);
  wellFormed(xml);
  assert.ok(xml.includes('<edge id="e0" source="n0" target="n2"/>'));
  assert.ok(xml.includes('<key id="nk0" for="node" attr.name="_id" attr.type="string"/>'));
});
