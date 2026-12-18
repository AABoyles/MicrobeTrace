// @ts-check
// Class names and IDs are lower case and hyphen-delimited (#695), and the stylesheets style by
// class or attribute, never by ID (#696): a second copy of a view gets a suffix on every ID
// (src/views.js), so an ID rule for a view's markup would silently miss it. Golden Layout's own
// classes (lm_*) are the library's and keep its spelling. Every stylesheet under src/ is read, so
// the check covers every file of src/css/.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
const KEBAB = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const thirdParty = (/** @type {string} */ name) => name.startsWith('lm_');

/** @param {string} dir @param {string} ext @returns {string[]} */
function filesIn(dir, ext) {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap(entry => {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return filesIn(rel, ext);
    return entry.name.endsWith(ext) ? [rel] : [];
  });
}

/**
 * The text outside the comments that open with `open` and close with `close`, collected by
 * position (not by a replace, which CodeQL takes for sanitising).
 * @param {string} text @param {string} open @param {string} close
 */
function outsideComments(text, open, close) {
  let kept = '', from = 0;
  for (let start = text.indexOf(open); start >= 0; start = text.indexOf(open, from)) {
    kept += text.slice(from, start);
    const end = text.indexOf(close, start + open.length);
    from = end < 0 ? text.length : end + close.length;
  }
  return kept + text.slice(from);
}

/**
 * The selectors of a stylesheet: the text before each `{` that isn't inside a declaration or a
 * string. At-rule preludes (`@media ...`) are left out; declarations, where colors like #fff
 * live, never reach a selector.
 * @param {string} css
 */
function selectors(css) {
  const text = outsideComments(css, '/*', '*/');
  const found = [];
  let buffer = '', quote = '';
  for (const char of text) {
    if (quote) {
      if (char === quote) quote = '';
      continue;
    }
    if (char === '"' || char === "'") quote = char;
    else if (char === '{') {
      const prelude = buffer.trim();
      if (prelude && !prelude.startsWith('@')) found.push(prelude);
      buffer = '';
    } else if (char === '}' || char === ';') buffer = '';
    else buffer += char;
  }
  return found;
}

const stylesheets = filesIn('src', '.css');
const markup = [
  'index.html',
  ...filesIn('components', '.html'),
  ...filesIn('src/fragments', '.html'),
];

test('the stylesheets and the markup are found', () => {
  assert.ok(stylesheets.includes('src/css/settings.css') && stylesheets.length > 30, `only ${stylesheets.length} stylesheets found`);
  assert.ok(markup.length > 20, `only ${markup.length} HTML files found`);
});

test('classes and IDs in the markup are kebab-case', () => {
  const bad = [];
  for (const file of markup) {
    const text = outsideComments(fs.readFileSync(path.join(root, file), 'utf8'), '<!--', '-->');
    for (const [, attribute, value] of text.matchAll(/\s(class|id)\s*=\s*"([^"]*)"/g)) {
      for (const name of value.split(/\s+/).filter(Boolean)) {
        if (!KEBAB.test(name) && !thirdParty(name)) bad.push(`${file}: ${attribute} ${name}`);
      }
    }
  }
  assert.deepEqual(bad, []);
});

test('class selectors in the stylesheets are kebab-case', () => {
  const bad = [];
  for (const file of stylesheets) {
    for (const selector of selectors(fs.readFileSync(path.join(root, file), 'utf8'))) {
      // A class starts with a letter, underscore or hyphen, so 0.5 in :nth-child() isn't one
      for (const [, name] of selector.matchAll(/(?<![\w-])\.(-?[A-Za-z_][\w-]*)/g)) {
        if (!KEBAB.test(name) && !thirdParty(name)) bad.push(`${file}: .${name}`);
      }
    }
  }
  assert.deepEqual(bad, []);
});

test('the stylesheets have no ID selectors', () => {
  const bad = [];
  for (const file of stylesheets) {
    for (const selector of selectors(fs.readFileSync(path.join(root, file), 'utf8'))) {
      for (const [id] of selector.matchAll(/#-?[A-Za-z_][\w-]*/g)) bad.push(`${file}: ${id} in ${selector}`);
    }
  }
  assert.deepEqual(bad, []);
});

test('the selector reader finds what the checks look for', () => {
  const found = selectors('/* #not-this */ a#one .Two { color: #fff; background: url("#x"); }\n' +
    '@media (max-width: 575.98px) { .three { width: 0.5rem; } }\n[for="#y"] { order: 1; }');
  assert.deepEqual(found, ['a#one .Two', '.three', '[for=]']);
});
