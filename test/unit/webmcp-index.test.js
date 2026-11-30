// The static index of the WebMCP tools (src/webmcp/tool-index.js, #351), which list() gives
// while WebMCP is off, checked against the tool modules themselves. A tool added, removed,
// renamed, moved to another group, or with changed flags makes the index out of date:
// `node scripts/webmcp-index.js` writes it again. Run with: node --test test/unit
const test = require('node:test');
const assert = require('node:assert');

// The tool modules read self.MT when they load, as in webmcp.test.js
globalThis.self = { MT: { maxGeneratedSequences: 250000, distanceMetrics: {} }, session: null, layout: { contentItems: [] }, temp: {} };
const { MTWebMCP: W } = require('../../src/webmcp.js');
const { groups } = require('../../src/webmcp/index.js');
const { summarize } = require('../../scripts/webmcp-index.js');
const TOOL_INDEX = require('../../src/webmcp/tool-index.js').default;

test('the index matches the tools: names, titles, groups and flags, in list() order', () => {
  // The full entries are listed only while WebMCP is on (#351)
  W.setEnabled(true);
  let full;
  try { full = W.list(); } finally { W.setEnabled(false); }
  assert.ok(full.length >= 90, 'only ' + full.length + ' tools');
  assert.deepStrictEqual(TOOL_INDEX, summarize(full, groups),
    'src/webmcp/tool-index.js is out of date: a tool was added, removed or renamed, or changed group or flags. ' +
    'Run `node scripts/webmcp-index.js` and commit the result.');
});

test('the index groups are the four tool groups', () => {
  assert.deepStrictEqual(Object.keys(groups), ['session', 'query', 'style', 'views']);
  assert.deepStrictEqual([...new Set(TOOL_INDEX.map(t => t.group))].sort(), ['query', 'session', 'style', 'views']);
});

test('while WebMCP is off, list() gives the index entries, marked full: false, with no description or schema', () => {
  assert.strictEqual(W.enabled(), false);
  const listed = W.list();
  assert.deepStrictEqual(listed, TOOL_INDEX.map(entry => Object.assign({}, entry, { full: false })));
  for (const tool of listed) {
    assert.strictEqual(tool.full, false);
    assert.ok(!('description' in tool) && !('inputSchema' in tool) && !('execute' in tool), tool.name + ' carries more than the index');
  }
});

test('while WebMCP is on, list() gives the full entries, marked full: true', () => {
  W.setEnabled(true);
  try {
    const listed = W.list();
    assert.ok(listed.every(tool => tool.full === true && typeof tool.description === 'string'));
    assert.deepStrictEqual(listed.map(tool => tool.name), TOOL_INDEX.map(tool => tool.name));
  } finally {
    W.setEnabled(false);
  }
});
