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
    // A comment may mention one; markup may not
    const markup = text.replace(/<!--[\s\S]*?-->/g, '');
    if (/<[a-zA-Z][^<>]*\sstyle\s*=/.test(markup)) found.push(file);
  }
  assert.deepStrictEqual(found, []);
});
