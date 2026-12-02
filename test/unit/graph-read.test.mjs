// Unit tests for reading GraphML, GEXF and GML (#306): the fixtures shaped like what NetworkX,
// Gephi and Cytoscape write, the GraphML our own export wrote, directed and undirected edges,
// typed attributes, the XML tokenizer's limits (entities, DOCTYPE, malformed files) and hostile
// IDs. Run with: node --test test/unit
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { readGraphML, readGEXF, readGML, parseXml, parseGmlTokens } from '../../src/formats/graph-read.js';
import { buildGraphML } from '../../src/formats/graphml.js';
import { readParts } from '../../src/formats/composite.js';
import { formats, detectFormat, isComposite, loadRank } from '../../src/formats/index.js';
import * as links from '../../src/formats/links.js';
import * as nodes from '../../src/formats/nodes.js';

globalThis.Papa = createRequire(import.meta.url)('papaparse');
const fixture = name => fs.readFileSync(new URL('../e2e/fixtures/' + name, import.meta.url), 'utf8');

test('the three formats are composite, load as node and link files, and are told from their contents', () => {
  for (const name of ['graphml', 'gexf', 'gml']) {
    assert.ok(isComposite(name));
    assert.deepStrictEqual(formats.find(f => f.name === name).carries, ['node', 'link']);
    assert.strictEqual(loadRank(name), loadRank('link'));
  }
  assert.strictEqual(detectFormat(fixture('outbreak.graphml'), 'x.xml').kind, 'graphml');
  assert.strictEqual(detectFormat(fixture('outbreak.gexf'), 'x.xml').kind, 'gexf');
  assert.strictEqual(detectFormat(fixture('outbreak.gml'), 'x.txt').kind, 'gml');
  assert.strictEqual(detectFormat('graph [\n node [ id 1 ]\n]', 'x.txt').kind, 'gml');
  // Look-alikes are not
  assert.notStrictEqual(detectFormat('Source,Target\ngraph [,b\n', 'x.csv').kind, 'gml');
  assert.notStrictEqual(detectFormat('<html><body>graphml</body></html>', 'x.html').kind, 'graphml');
  assert.strictEqual(formats.find(f => f.name === 'gml').matchName('gml'), true);
});

test('GraphML from NetworkX: typed node attributes, weights as distances, undirected', () => {
  const parts = readGraphML(fixture('outbreak.graphml'));
  assert.deepStrictEqual(parts.nodes.map(n => n._id), ['P1', 'P2', 'P3', 'P4']);
  assert.deepStrictEqual(parts.nodes[0], { _id: 'P1', county: 'Marion', age: 34, vaccinated: true });
  assert.strictEqual(parts.nodes[1].vaccinated, false);
  assert.strictEqual(parts.nodes[3].county, 'Hamilton & Co.');
  assert.deepStrictEqual(parts.links[0], { source: 'P1', target: 'P2', weight: 0.002, setting: 'household', distance: 0.002 });
  assert.strictEqual(parts.links.length, 3);
  assert.ok(parts.links.every(l => !('directed' in l)));
  assert.deepStrictEqual(parts.warnings, []);
});

test('GEXF from Gephi: attributes by title, viz as x, y, size and color, label as the ID, edge types', () => {
  const parts = readGEXF(fixture('outbreak.gexf'));
  assert.deepStrictEqual(parts.nodes.map(n => n._id), ['P1', 'P2', 'P3']);
  assert.deepStrictEqual(parts.nodes[0], { _id: 'P1', id: '0', county: 'Marion', age: 34, size: 12.5, x: 1.5, y: -2.25, color: '#ff0010' });
  assert.strictEqual(parts.nodes[1].county, 'Hancock');
  // The graph is directed by default; the second edge says it is not
  assert.deepStrictEqual(parts.links, [
    { source: 'P1', target: 'P2', weight: 0.004, distance: 0.004, directed: true },
    { source: 'P2', target: 'P3', weight: 0.02, distance: 0.02 }
  ]);
});

test('GML from NetworkX: the label is the ID, graphics become x, y and color, direction, entities', () => {
  const parts = readGML(fixture('outbreak.gml'));
  assert.deepStrictEqual(parts.nodes[0], { _id: 'P1', id: '0', county: 'Marion', age: 34, x: 10.5, y: 20, color: '#ff0000' });
  assert.deepStrictEqual(parts.links[0], { source: 'P1', target: 'P2', weight: 0.003, setting: 'work & home', distance: 0.003, directed: true });
  assert.strictEqual(parts.links.length, 2);
});

test('GML without labels is named by id, duplicate labels fall back to ids, and nested lists flatten', () => {
  const a = readGML('graph [ node [ id 7 ] node [ id 8 extra [ deep [ k 1 ] ] ] edge [ source 7 target 8 value 2 ] ]');
  assert.deepStrictEqual(a.nodes.map(n => n._id), ['7', '8']);
  assert.strictEqual(a.nodes[1]['extra.deep.k'], 1);
  assert.strictEqual(a.links[0].distance, 2);
  assert.ok(a.warnings.length === 0);
  const b = readGML('graph [ node [ id 1 label "x" ] node [ id 2 label "x" ] edge [ source 1 target 2 ] ]');
  assert.deepStrictEqual(b.nodes.map(n => [n._id, n.label]), [['1', 'x'], ['2', 'x']]);
  assert.match(b.warnings.join('|'), /no edge has a distance/);
});

test('a file our own export wrote reads back the same, layout fields included', () => {
  const ns = [
    { _id: 'a', county: 'Marion', age: 30, ok: true, tags: ['p', 'q'], x: 1.5, y: -3, color: '#ff0000', size: 12 },
    { _id: 'b <&> "c"', county: 'Hancock', age: 41, ok: false, x: 0, y: 2.25, color: '#00ff00', size: 8 },
    { _id: 'c', county: undefined, age: NaN, x: 5, y: 6, color: '#0000ff', size: 9 }
  ];
  const ls = [
    { source: 'a', target: 'b <&> "c"', distance: 0.01, tn93: 0.01, kind: 'household', cluster: 2 },
    { source: 'b <&> "c"', target: 'c', distance: 0.5, tn93: 0.5, kind: 'work' }
  ];
  const { text } = buildGraphML(ns, ls, ['county', 'age', 'ok', 'tags', 'x', 'y', 'color', 'size'], ['distance', 'tn93', 'kind', 'cluster'], false);
  const parts = readGraphML(text);
  assert.deepStrictEqual(parts.nodes, [
    { _id: 'a', county: 'Marion', age: 30, ok: true, tags: 'p; q', x: 1.5, y: -3, color: '#ff0000', size: 12 },
    { _id: 'b <&> "c"', county: 'Hancock', age: 41, ok: false, x: 0, y: 2.25, color: '#00ff00', size: 8 },
    { _id: 'c', x: 5, y: 6, color: '#0000ff', size: 9 }
  ]);
  // (`cluster` is a name links keep for themselves, so it comes back as edge_cluster)
  assert.deepStrictEqual(parts.links, [
    { source: 'a', target: 'b <&> "c"', distance: 0.01, tn93: 0.01, kind: 'household', edge_cluster: 2 },
    { source: 'b <&> "c"', target: 'c', distance: 0.5, tn93: 0.5, kind: 'work' }
  ]);
  // Directed graphs keep their direction
  const directed = readGraphML(buildGraphML(ns, ls, [], ['distance'], true).text);
  assert.ok(directed.links.every(l => l.directed === true));
});

test('the parts go through the node and link readers, with the distance and direction kept', () => {
  const parts = readParts(readGEXF(fixture('outbreak.gexf')));
  assert.strictEqual(parts.links.distance, true);
  const l = links.parse('', { field1: 'source', field2: 'target', field3: 'distance', metric: 'tn93', origin: 'g.gexf', rows: parts.links.rows });
  assert.strictEqual(l.links[0].tn93, 0.004);
  assert.strictEqual(l.links[0].directed, true);
  assert.strictEqual(l.links[1].directed, undefined);
  const n = nodes.parse('', { field1: '_id', field2: 'None', origin: 'g.gexf', rows: parts.nodes.rows });
  assert.deepStrictEqual(n.nodes.map(x => x._id), ['P1', 'P2', 'P3']);
});

test('distance names: distance first, then weight, length, dist, in any case; non-numbers are skipped', () => {
  const xml = k => `<graphml><key id="a" for="edge" attr.name="${k[0]}" attr.type="string"/><key id="b" for="edge" attr.name="${k[1]}" attr.type="string"/><graph><node id="1"/><node id="2"/><edge source="1" target="2"><data key="a">x</data><data key="b">0.25</data></edge></graph></graphml>`;
  assert.strictEqual(readGraphML(xml(['Weight', 'name'])).links[0].distance, undefined, 'Weight is not a number');
  assert.strictEqual(readGraphML(xml(['Weight', 'Length'])).links[0].distance, 0.25, 'the next name that is a number');
  assert.strictEqual(readGraphML(xml(['name', 'DISTANCE'])).links[0].distance, 0.25);
});

test('values that do not fit their type are left out and counted; NaN is no value', () => {
  const parts = readGraphML('<graphml><key id="a" for="node" attr.name="n" attr.type="int"/><key id="b" for="node" attr.name="d" attr.type="double"/><graph><node id="1"><data key="a">x</data><data key="b">NaN</data></node><node id="2"><data key="a">12</data><data key="b">1e-3</data></node></graph></graphml>');
  assert.deepStrictEqual(parts.nodes, [{ _id: '1' }, { _id: '2', n: 12, d: 0.001 }]);
  assert.match(parts.warnings[0], /^1 value did not fit/);
});

test('GraphML defaults and per-edge direction', () => {
  const parts = readGraphML('<graphml><key id="c" for="node" attr.name="c" attr.type="string"><default>none</default></key><graph edgedefault="directed"><node id="1"/><node id="2"><data key="c">x</data></node><edge source="1" target="2"/><edge source="2" target="1" directed="false"/></graph></graphml>');
  assert.deepStrictEqual(parts.nodes.map(n => n.c), ['none', 'x']);
  assert.deepStrictEqual(parts.links.map(l => l.directed), [true, undefined]);
});

test('hostile IDs and names stay text; __proto__ is never a field and prototypes stay clean', () => {
  const parts = readGraphML(`<graphml><key id="p" for="node" attr.name="__proto__" attr.type="string"/><key id="q" for="edge" attr.name="origin" attr.type="string"/><key id="r" for="node" attr.name="polluted" attr.type="string"/><graph><node id="__proto__"><data key="p">x</data><data key="r">y</data></node><node id="&lt;img src=x onerror=alert(1)&gt;"/><edge source="__proto__" target="&lt;img src=x onerror=alert(1)&gt;"><data key="q">mine</data></edge></graph></graphml>`);
  assert.deepStrictEqual(parts.nodes.map(n => n._id), ['__proto__', '<img src=x onerror=alert(1)>']);
  assert.deepStrictEqual(Object.keys(parts.nodes[0]), ['_id', 'polluted']);
  assert.strictEqual(parts.nodes[0].polluted, 'y');
  assert.strictEqual(({}).polluted, undefined);
  assert.strictEqual(parts.links[0].origin, undefined, 'an edge attribute does not overwrite the link\'s own origin');
  assert.strictEqual(parts.links[0].edge_origin, 'mine');
  readParts(parts);
});

test('repeated and blank IDs, and edges to unknown nodes, are dropped with a warning', () => {
  const parts = readGraphML('<graphml><graph><node id="a"/><node id="a"/><node id=" "/><node id="b"/><edge source="a" target="b"/><edge source="a" target="zzz"/></graph></graphml>');
  assert.deepStrictEqual(parts.nodes.map(n => n._id), ['a', 'b']);
  assert.strictEqual(parts.links.length, 1);
  assert.strictEqual(parts.warnings.length, 4, parts.warnings.join('|')); // blank, repeat, unknown end, no distance
});

test('the XML tokenizer: five entities and numbers only, CDATA, comments, no DOCTYPE subset', () => {
  const root = parseXml('<?xml version="1.0"?><!-- c --><a x="1 &amp; 2" y=\'&#65;&#x42;\'>t&lt;<![CDATA[<raw>&]]><b/></a>');
  assert.strictEqual(root.attrs.x, '1 & 2');
  assert.strictEqual(root.attrs.y, 'AB');
  assert.strictEqual(root.text, 't<<raw>&');
  assert.throws(() => parseXml('<a>&nbsp;</a>'), /entity/);
  assert.throws(() => parseXml('<a>&amp</a>'), /entity/);
  // The billion laughs: refused before any entity is expanded
  const laughs = '<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;&lol;">]><lolz>&lol2;</lolz>';
  assert.throws(() => parseXml(laughs), /DOCTYPE with an internal subset/);
  assert.throws(() => readGraphML(laughs), /DOCTYPE/);
  // An external DOCTYPE is ignored, never fetched
  assert.strictEqual(parseXml('<!DOCTYPE graphml SYSTEM "http://example.com/x.dtd"><graphml/>').name, 'graphml');
  // Characters XML forbids, even as references, are dropped
  assert.strictEqual(parseXml('<a>x&#0;y&#1;z</a>').text, 'xyz');
});

test('malformed files give a plain message', () => {
  for (const [text, pattern] of [
    ['<graphml><graph><node id="a"></graph></graphml>', /does not close/],
    ['<graphml><graph>', /not closed/],
    ['<graphml a=1/>', /not quoted/],
    ['<graphml a="1" a="2"/>', /twice/],
    ['no xml here', /outside the root|no elements/],
    ['', /no elements/],
    ['<a/><b/>', /more than one root/],
    ['<notgraphml/>', /not GraphML/],
    ['<graphml/>', /no <graph>/],
    ['<graphml><graph/></graphml>', /no nodes or edges/]
  ]) assert.throws(() => readGraphML(text), pattern, text);
  assert.throws(() => readGEXF('<graphml/>'), /not GEXF/);
  for (const text of ['graph [ node [ id 1 ]', 'graph [ node [ id ] ]', 'graph ] [', 'node [ id 1 ]', 'graph [ "x" 1 ]', 'graph [ a "unclosed ]']) {
    assert.throws(() => readGML(text), Error, text);
  }
});

test('nesting is capped', () => {
  assert.throws(() => parseXml('<a>'.repeat(300)), /nested too deeply/);
  assert.throws(() => parseGmlTokens('a ['.repeat(100)), /nested too deeply/);
});

test('a large graph is read in reasonable time', () => {
  const n = 50000;
  const parts = ['<graphml><key id="k" for="node" attr.name="g" attr.type="int"/><key id="w" for="edge" attr.name="weight" attr.type="double"/><graph edgedefault="undirected">'];
  for (let i = 0; i < n; i++) parts.push(`<node id="n${i}"><data key="k">${i % 7}</data></node>`);
  for (let i = 1; i < n; i++) parts.push(`<edge source="n${i - 1}" target="n${i}"><data key="w">0.01</data></edge>`);
  parts.push('</graph></graphml>');
  const start = performance.now();
  const result = readGraphML(parts.join(''));
  assert.strictEqual(result.nodes.length, n);
  assert.strictEqual(result.links.length, n - 1);
  assert.ok(performance.now() - start < 5000);
});
