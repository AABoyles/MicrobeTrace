// Unit tests for the parts of the WebMCP core in src/webmcp/core/ (#667), each loaded on its own,
// with no page: argument checking, result shaping, tool definitions, the switch's status line and
// the confirmation dialog's argument summary. And the public MTWebMCP object keeps its shape.
// Run with: node --test test/unit
const test = require('node:test');
const assert = require('node:assert');

const { ToolError, fail } = require('../../src/webmcp/core/errors.js');
const { checkArgs, validate } = require('../../src/webmcp/core/args.js');
const { image, toContent, envelope, errorContent, jsonReplacer } = require('../../src/webmcp/core/results.js');
const { prepareTool, describeTool, UNTRUSTED_NOTE, CONFIRM_NOTE } = require('../../src/webmcp/core/tool.js');
const { statusText, OFF } = require('../../src/webmcp/core/opt-in.js');
const { describeArgs } = require('../../src/webmcp/core/confirm.js');
const filters = require('../../src/webmcp/core/filters.js');

test('fail throws a ToolError with the message', () => {
  assert.throws(() => fail('No.'), e => e instanceof ToolError && e.message === 'No.');
});

test('checkArgs: types, required fields, enums, ranges and unknown fields', () => {
  const schema = {
    type: 'object',
    properties: {
      name: { type: 'string' },
      count: { type: 'integer', minimum: 1, maximum: 5 },
      mode: { type: 'string', enum: ['a', 'b'] },
      ids: { type: 'array', minItems: 1, items: { type: 'string' } },
      on: { type: 'boolean' }
    },
    required: ['name']
  };
  assert.strictEqual(checkArgs(schema, { name: 'x' }), null);
  assert.strictEqual(checkArgs(schema, {}), 'name is required');
  assert.strictEqual(checkArgs(schema, []), 'The arguments must be an object');
  assert.strictEqual(checkArgs(schema, { name: 1 }), '"name" must be a string');
  assert.strictEqual(checkArgs(schema, { name: 'x', count: 1.5 }), '"count" must be a whole number');
  assert.strictEqual(checkArgs(schema, { name: 'x', count: Infinity }), '"count" must be a number');
  assert.strictEqual(checkArgs(schema, { name: 'x', count: 9 }), '"count" must be at most 5');
  assert.strictEqual(checkArgs(schema, { name: 'x', count: 0 }), '"count" must be at least 1');
  assert.strictEqual(checkArgs(schema, { name: 'x', mode: 'c' }), '"mode" must be one of "a", "b" (not "c")');
  assert.strictEqual(checkArgs(schema, { name: 'x', ids: [] }), '"ids" must have at least 1 item');
  assert.strictEqual(checkArgs(schema, { name: 'x', ids: ['a', 2] }), '"ids[1]" must be a string');
  assert.strictEqual(checkArgs(schema, { name: 'x', on: 'yes' }), '"on" must be true or false');
  assert.strictEqual(checkArgs(schema, { name: 'x', nmae: 'y' }), 'There is no field "nmae"; the fields are name, count, mode, ids, on');
  // A null optional field counts as left out
  assert.strictEqual(checkArgs(schema, { name: 'x', count: null }), null);
  // An object that declares no properties takes any; additionalProperties checks the rest
  assert.strictEqual(checkArgs({ type: 'object' }, { anything: 1 }), null);
  assert.strictEqual(checkArgs({ type: 'object', additionalProperties: { type: 'number' } }, { a: 'x' }), '"a" must be a number');
});

test('validate fails with the tool name and the first problem', () => {
  const tool = { name: 'demo', inputSchema: { type: 'object', properties: { n: { type: 'number' } } } };
  assert.doesNotThrow(() => validate(tool, { n: 1 }));
  assert.throws(() => validate(tool, { n: 'x' }), e => e instanceof ToolError && e.message === 'Invalid arguments for demo: "n" must be a number.');
});

test('toContent: text, JSON with Maps, Sets, typed arrays and non-finite numbers, and images', () => {
  assert.deepStrictEqual(toContent(undefined), { content: [{ type: 'text', text: 'Done.' }] });
  assert.deepStrictEqual(toContent('hi'), { content: [{ type: 'text', text: 'hi' }] });
  const value = { m: new Map([['a', 1]]), s: new Set([1, 2]), t: new Float32Array([0.5]), inf: Infinity };
  assert.strictEqual(toContent(value).content[0].text, '{"m":{"a":1},"s":[1,2],"t":[0.5],"inf":null}');
  assert.strictEqual(jsonReplacer('', NaN), null);
  const withImage = toContent(image('data:image/png;base64,AAAA', { w: 1 }));
  assert.deepStrictEqual(withImage.content, [{ type: 'text', text: '{"w":1}' }, { type: 'image', data: 'AAAA', mimeType: 'image/png' }]);
  // Not a base64 data: URL, so no image block
  assert.deepStrictEqual(toContent(image('https://example.com/x.png')).content, [{ type: 'text', text: '{}' }]);
});

test('envelope wraps results that may hold the data\'s text, and only those (#405)', () => {
  assert.deepStrictEqual(envelope({}, { a: 1 }), { untrusted: true, data: { a: 1 } });
  assert.deepStrictEqual(envelope({ untrusted: false }, { a: 1 }), { a: 1 });
  assert.strictEqual(envelope({}, undefined), undefined);
  const wrapped = envelope({}, image('data:image/png;base64,AAAA', { a: 1 }));
  assert.deepStrictEqual(toContent(wrapped).content[0], { type: 'text', text: '{"untrusted":true,"data":{"a":1}}' });
  assert.deepStrictEqual(errorContent('Nope'), { content: [{ type: 'text', text: 'Error: Nope' }], isError: true });
});

test('prepareTool checks a definition and completes it without changing it', () => {
  const none = new Map();
  const execute = () => 1;
  assert.throws(() => prepareTool({ name: 'bad name', description: 'd', execute }, none), /Invalid WebMCP tool name/);
  assert.throws(() => prepareTool(null, none), /Invalid WebMCP tool name/);
  assert.throws(() => prepareTool({ name: 'a', execute }, none), /needs a description/);
  assert.throws(() => prepareTool({ name: 'a', description: 'd' }, none), /needs execute/);
  assert.throws(() => prepareTool({ name: 'a', description: 'd', execute }, new Map([['a', {}]])), /defined twice/);
  assert.throws(() => prepareTool({ name: 'a', description: 'd', execute, confirm: true }, none), /confirm must be a message or a function/);

  const definition = { name: 'a', description: 'Does a.', execute, confirm: 'Sure?', annotations: { readOnlyHint: false } };
  const tool = prepareTool(definition, none);
  assert.notStrictEqual(tool, definition);
  assert.strictEqual(definition.description, 'Does a.');
  assert.strictEqual(tool.description, 'Does a.' + CONFIRM_NOTE + UNTRUSTED_NOTE);
  assert.deepStrictEqual(tool.annotations, { readOnlyHint: false, consequentialHint: true });
  assert.deepStrictEqual(tool.inputSchema, { type: 'object', properties: {} });

  const plain = prepareTool({ name: 'b', description: 'Does b.', execute, untrusted: false }, none);
  assert.strictEqual(plain.description, 'Does b.');
  assert.deepStrictEqual(plain.annotations, {});
  assert.deepStrictEqual(describeTool(tool), {
    name: 'a', title: undefined, description: tool.description, inputSchema: tool.inputSchema,
    annotations: tool.annotations, asksUser: true, full: true
  });
});

test('statusText says what the switch is doing', () => {
  const base = { enabled: false, loaded: false, loadError: null, available: false, count: 0 };
  assert.strictEqual(statusText(base), 'Off: no tools are offered to agents.');
  assert.match(statusText({ ...base, loadError: new Error('offline') }), /could not be loaded \(offline\)/);
  assert.strictEqual(statusText({ ...base, enabled: true }), 'On in this tab: the tools are loading.');
  assert.match(statusText({ ...base, enabled: true, loaded: true }), /this browser has no WebMCP/);
  assert.strictEqual(statusText({ ...base, enabled: true, loaded: true, available: true, count: 7 }),
    'On in this tab: 7 tools are offered to AI agents in this browser.');
  assert.match(OFF, /Settings > AI Agents/);
});

test('describeArgs keeps the confirmation short: long strings and long JSON are cut', () => {
  assert.strictEqual(describeArgs({}), '{}');
  assert.strictEqual(describeArgs(undefined), '{}');
  const long = describeArgs({ contents: 'x'.repeat(5000) });
  assert.match(long, /\.\.\. \(5,000 characters\)/);
  const many = describeArgs({ list: Array.from({ length: 1000 }, (_, i) => i) });
  assert.ok(many.length <= 2004 && many.endsWith('\n...'));
  const cyclic = {};
  cyclic.self = cyclic;
  assert.strictEqual(describeArgs(cyclic), '[object Object]');
});

test('MTWebMCP keeps its public shape, built from the core\'s parts (#667)', () => {
  globalThis.self = globalThis.self || /** @type {any} */ ({ MT: { maxGeneratedSequences: 250000, distanceMetrics: {} }, session: null, layout: { contentItems: [] }, temp: {} });
  const { MTWebMCP: W } = require('../../src/webmcp.js');
  assert.deepStrictEqual(Object.keys(W), [
    'define', 'undefine', 'call', 'callAsAgent', 'list', 'tools', 'ready', 'available', 'enabled', 'setEnabled', 'onChange',
    'fail', 'image', 'ToolError', 'waitFor', 'nextEvent', 'requireData', 'nodeById', 'pick',
    'filter', 'sort', 'page', 'compare', 'isEmpty', 'regex', 'regexInput', 'schemas', 'OPS', 'MAX_REGEX', 'MAX_REGEX_INPUT'
  ]);
  assert.deepStrictEqual(Object.keys(W.schemas), ['filter', 'match', 'sort', 'page']);
  assert.strictEqual(W.ToolError, ToolError);
  assert.strictEqual(W.fail, fail);
  assert.strictEqual(W.image, image);
  assert.strictEqual(W.filter, filters.filter);
  assert.strictEqual(W.schemas.filter, filters.filterSchema);
  assert.strictEqual(W.OPS, filters.OPS);
  assert.ok(Object.getOwnPropertyDescriptor(W, 'ready').get, 'ready is a getter, as a failed load replaces it');
  assert.strictEqual(globalThis.MTWebMCP, W);
});

test('only src/webmcp.js and the other parts import the core\'s parts, and no part imports the core or a tool (#613, #667)', () => {
  const fs = require('fs');
  const path = require('path');
  const { importsOf, root } = require('../../scripts/build-sw.js');
  const walk = dir => fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? walk(dir + '/' + e.name) : e.name.endsWith('.js') ? [dir + '/' + e.name] : []);
  for (const file of [...walk('src'), ...walk('components')]) {
    const parts = importsOf(file).filter(f => f.startsWith('src/webmcp/core/'));
    if (file === 'src/webmcp.js' || file.startsWith('src/webmcp/core/')) continue;
    assert.deepStrictEqual(parts, [], file + ' imports the core\'s parts; tools use MTWebMCP (src/webmcp/core.js)');
  }
  for (const file of walk('src/webmcp/core')) {
    for (const imported of importsOf(file)) {
      assert.ok(imported !== 'src/webmcp.js' && (!imported.startsWith('src/webmcp/') || imported.startsWith('src/webmcp/core/')),
        file + ' imports ' + imported);
    }
  }
});
