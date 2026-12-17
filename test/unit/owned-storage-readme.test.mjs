// The list under "Delete it all" in README.md's Privacy section must name every store that
// "Delete everything" clears (src/owned-storage.js and the database and directories it is
// given), and nothing else (#595). The list is read from the README, so a new key, store or
// directory has to be written down there too.
import test from 'node:test';
import assert from 'node:assert';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { LOCAL_KEYS, SESSION_KEYS, CACHE_PREFIX } from '../../src/owned-storage.js';
import { APP_DIRECTORY } from '../../src/opfs-store.js';
import { DB_NAME } from '../../src/db.js';
import { SUBDIRECTORY as STASH_DIRECTORY } from '../../src/stashes.js';
import { SUBDIRECTORY as DISTANCE_DIRECTORY } from '../../src/distance-store.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = file => readFileSync(path.join(root, file), 'utf8');

// Every OPFS directory the page or a worker opens is one of the two named above. A new
// store with its own name would fail here until it is added to the README list.
test('every openStore call uses one of the directories Delete everything clears', () => {
  const dirs = new Set(['src', 'workers'].flatMap(dir => readdirSync(path.join(root, dir))
    .filter(name => name.endsWith('.js'))
    .map(name => path.join(dir, name))));
  const used = new Set();
  for (const file of dirs) {
    if (file === path.join('src', 'opfs-store.js')) continue; // the definition itself
    for (const [, argument] of read(file).matchAll(/\bopenStore\(\s*([^,)\s]+)/g)) used.add(argument);
  }
  assert.ok(used.size > 0, 'found no openStore calls');
  for (const argument of used) {
    assert.ok(['SUBDIRECTORY', 'subdirectory'].includes(argument), `openStore(${argument}) is not a known directory`);
  }
  assert.strictEqual(STASH_DIRECTORY, 'stash-sequences');
  assert.strictEqual(DISTANCE_DIRECTORY, 'distances');
});

test('the README list under "Delete it all" names exactly what Delete everything clears', () => {
  const readme = read('README.md');
  const privacy = readme.slice(readme.indexOf('\n## Privacy'), readme.indexOf('\n## Contributing'));
  const lines = privacy.split('\n');
  const marker = lines.findIndex(line => line.includes('test/unit/owned-storage-readme.test.mjs'));
  assert.ok(marker >= 0, 'the README list has no marker comment');
  const listed = [];
  for (const line of lines.slice(marker + 1)) {
    if (!/^\s+- /.test(line)) break;
    for (const [, code] of line.matchAll(/`([^`]+)`/g)) listed.push(code);
  }
  const expected = [
    DB_NAME,
    ...LOCAL_KEYS,
    ...SESSION_KEYS,
    `${CACHE_PREFIX}*`,
    `${APP_DIRECTORY}/${STASH_DIRECTORY}`,
    `${APP_DIRECTORY}/${DISTANCE_DIRECTORY}`,
  ];
  assert.deepStrictEqual([...new Set(listed)].sort(), [...new Set(expected)].sort());
  assert.strictEqual(listed.length, new Set(listed).size, 'the README list names something twice');
});
