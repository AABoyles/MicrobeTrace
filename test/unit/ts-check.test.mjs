// Every JavaScript file of the app, its workers and its build scripts opts in to type checking
// (#346, #433), so a new file without `// @ts-check` would quietly go unchecked. The bundle
// entries in scripts/entries are only re-exports of npm packages, and sw.js is built from
// scripts/sw.template.js, so both stay out.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');

function jsFiles(dir, recurse) {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap(entry => {
    const rel = dir ? `${dir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) return recurse && rel !== 'scripts/entries' ? jsFiles(rel, recurse) : [];
    return /\.m?js$/.test(entry.name) ? [rel] : [];
  });
}

test('every app, worker and script file starts with // @ts-check', () => {
  const files = [
    ...jsFiles('', false).filter(file => file !== 'sw.js'),
    ...jsFiles('src', true),
    ...jsFiles('components', true),
    ...jsFiles('workers', true),
    ...jsFiles('scripts', true),
  ];
  assert.ok(files.length > 150, `only ${files.length} files found`);
  // The check comment comes first, or right after a shebang line
  const missing = files.filter(file => {
    const lines = fs.readFileSync(path.join(root, file), 'utf8').split('\n', 2);
    const first = lines[0].startsWith('#!') ? lines[1] : lines[0];
    return first.trim() !== '// @ts-check';
  });
  assert.deepEqual(missing, []);
});
