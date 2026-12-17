// @ts-check
// The app's modules must not import each other in a circle, except the deliberate pairs below
// (#613). Cycles make load order matter, and src/webmcp.js <-> its tools once relied on every
// access happening at call time. The graph holds static imports and dynamic imports whose
// specifier is a string literal, over src/, components/ and workers/.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', '..');
const DIRS = ['src', 'components', 'workers'];

// Each entry is a set of files that may form one cycle together, with the reason.
const ALLOWED = [];
for (const f of ['auspice', 'genbank', 'mega', 'microreact', 'mstree', 'nexus', 'profile']) {
  ALLOWED.push({ files: ['src/formats/' + f + '.js', 'src/formats/' + f + '-file.js'], why: 'lazy-loading pair: X.js loads X-file.js on demand' });
}
ALLOWED.push({ files: ['src/report.js', 'src/analysis-log.js'], why: 'dynamic import, so the report code loads on first use' });

function walk(dir, out = []) {
  for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = dir + '/' + e.name;
    if (e.isDirectory()) walk(rel, out);
    else if (/\.m?js$/.test(e.name)) out.push(rel);
  }
  return out;
}

function importsOf(file) {
  const text = fs.readFileSync(path.join(root, file), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const specs = [];
  const re = /(?:\bimport\s*(?:[\w*${},\s]*?\bfrom\s*)?|\bexport\s*(?:\*|\{[^}]*\})\s*from\s*|\bimport\s*\(\s*)(['"])(\.{1,2}\/[^'"]+)\1/g;
  let m;
  while ((m = re.exec(text))) specs.push(m[2]);
  return specs
    .map(s => path.posix.normalize(path.posix.join(path.posix.dirname(file), s)))
    .filter(f => /\.m?js$/.test(f) && fs.existsSync(path.join(root, f)));
}

// Tarjan's strongly connected components; a component of two or more files is a cycle
function cycles(graph) {
  let n = 0;
  const index = new Map(), low = new Map(), onStack = new Set(), stack = [], found = [];
  const visit = v => {
    index.set(v, n); low.set(v, n); n++;
    stack.push(v); onStack.add(v);
    for (const w of graph.get(v) || []) {
      if (!index.has(w)) { visit(w); low.set(v, Math.min(low.get(v), low.get(w))); }
      else if (onStack.has(w)) low.set(v, Math.min(low.get(v), index.get(w)));
    }
    if (low.get(v) === index.get(v)) {
      const part = [];
      let w;
      do { w = stack.pop(); onStack.delete(w); part.push(w); } while (w !== v);
      if (part.length > 1 || (graph.get(v) || []).includes(v)) found.push(part.sort());
    }
  };
  for (const v of graph.keys()) if (!index.has(v)) visit(v);
  return found;
}

const graph = new Map();
for (const f of DIRS.flatMap(d => walk(d))) graph.set(f, importsOf(f));

test('the import graph is built from the app modules', () => {
  assert.ok(graph.size > 100);
  assert.ok(graph.get('src/webmcp/core.js').includes('src/webmcp/context.js'));
});

test('no module imports src/webmcp.js back from src/webmcp/ (#613)', () => {
  for (const [f, deps] of graph) {
    if (f.startsWith('src/webmcp/')) assert.ok(!deps.includes('src/webmcp.js'), f + ' imports src/webmcp.js');
  }
});

test('the only import cycles are the deliberate ones', () => {
  const allowed = ALLOWED.map(a => a.files.slice().sort().join('\n'));
  const unexpected = cycles(graph).filter(c => !allowed.includes(c.join('\n')));
  assert.deepStrictEqual(unexpected, [], 'import cycles that are not in ALLOWED:\n' + unexpected.map(c => '  ' + c.join(' <-> ')).join('\n'));
});

test('every allowed cycle still exists, so the list does not go stale', () => {
  const found = cycles(graph).map(c => c.join('\n'));
  for (const a of ALLOWED) {
    assert.ok(found.includes(a.files.slice().sort().join('\n')), a.files.join(' <-> ') + ' is no longer a cycle: remove it from ALLOWED');
  }
});
