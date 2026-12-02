// The page's own markup carries no style="" attribute, so style-src can drop
// 'unsafe-inline' (#488): a style attribute parsed from markup is what that
// policy blocks. Spacing and layout live in classes in src/main.css.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', '..');
const files = ['index.html', ...fs.readdirSync(path.join(root, 'components'))
  .filter(f => f.endsWith('.html')).map(f => path.join('components', f))];

test('index.html and the view templates have no style attribute', () => {
  const found = [];
  for (const file of files) {
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    // A comment may mention one; markup may not. The text outside comments is
    // collected by position (not by a replace, which CodeQL takes for sanitising)
    let markup = '', from = 0;
    for (let start = text.indexOf('<!--'); start >= 0; start = text.indexOf('<!--', from)) {
      markup += text.slice(from, start);
      const end = text.indexOf('-->', start + 4);
      from = end < 0 ? text.length : end + 3;
    }
    markup += text.slice(from);
    if (/<[a-zA-Z][^<>]*\sstyle\s*=/.test(markup)) found.push(file);
  }
  assert.deepStrictEqual(found, []);
});
