// Unit tests for src/csp-report.js (#670): the loading-log line a policy violation makes. The line
// names the directive and the kind or origin of the blocked source, and never a path or query,
// since a loaded value can be in those.
import test from 'node:test';
import assert from 'node:assert';
import { blockedSourceKind, cspViolationText } from '../../src/csp-report.js';

test('keywords the browser reports are named as they are', () => {
  for (const keyword of ['inline', 'eval', 'wasm-eval', 'trusted-types-sink']) {
    assert.strictEqual(blockedSourceKind(keyword), keyword);
  }
});

test('a URL is named by its origin, so its path and query are left out', () => {
  assert.strictEqual(blockedSourceKind('https://example.org/some/file.csv?name=Jane+Doe'), 'https://example.org');
});

test('a data: URL is named by its scheme, and a blob: URL by its origin', () => {
  assert.strictEqual(blockedSourceKind('data:text/plain,secret'), 'data URL');
  assert.strictEqual(blockedSourceKind('blob:https://example.org/3f2a-secret'), 'https://example.org');
});

test('an empty or unparseable source is named generically', () => {
  assert.strictEqual(blockedSourceKind(''), 'an unnamed source');
  assert.strictEqual(blockedSourceKind('not a url'), 'an unparsed source');
});

test('the line names the directive and the source, and no loaded value', () => {
  const text = cspViolationText({
    violatedDirective: 'script-src-elem',
    blockedURI: 'https://example.org/Jane%20Doe/sequences.fasta',
  });
  assert.match(text, /script-src-elem/);
  assert.match(text, /https:\/\/example\.org/);
  assert.doesNotMatch(text, /Jane|sequences\.fasta/);
});

test('a violation with no directive still gives a line', () => {
  const text = cspViolationText({ violatedDirective: '', blockedURI: 'inline' });
  assert.match(text, /an unnamed directive for inline/);
});
