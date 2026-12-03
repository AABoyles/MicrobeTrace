// The E2E specs don't run in serial mode (#177). In serial mode one failing test skips the rest
// of its file, and a retry reruns the whole file; without it a failure starts a fresh worker that
// reruns beforeAll and carries on, and a retry reruns the failed test alone. So each test sets up
// what it needs, and steps that only make sense in order are one test with test.step.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../e2e');

test('no E2E spec runs its tests in serial mode', () => {
  const specs = fs.readdirSync(dir).filter(name => name.endsWith('.spec.js'));
  assert.ok(specs.length > 50, `only ${specs.length} specs found`);
  const serial = specs.filter(name => /mode:\s*['"]serial['"]/.test(fs.readFileSync(path.join(dir, name), 'utf8')));
  assert.deepEqual(serial, []);
});
