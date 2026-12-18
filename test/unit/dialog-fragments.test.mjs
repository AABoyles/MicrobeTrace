// @ts-check
// The global dialogs kept out of index.html (#663): src/fragments/ID.html, fetched the first time
// each opens (src/dialogs.js). Checks the files against the list the page loads them by and against
// index.html, that the service worker keeps them with the app shell and the site publishes them,
// and how loadDialog, whenDialog and openDialog behave, with the document and fetch faked.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { FRAGMENT_DIALOGS, loadDialog, whenDialog, openDialog, isDialogOpen } from '../../src/dialogs.js';

const require = createRequire(import.meta.url);
const root = path.join(import.meta.dirname, '..', '..');
const dir = path.join(root, 'src', 'fragments');
const page = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const fragment = id => fs.readFileSync(path.join(dir, id + '.html'), 'utf8');
const idsIn = text => [...text.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]);

test('src/fragments/ holds exactly the dialogs the page fetches, one dialog a file', () => {
  const files = fs.readdirSync(dir).filter(file => !file.endsWith('.md')).sort();
  assert.deepStrictEqual(files, FRAGMENT_DIALOGS.map(id => id + '.html').sort());
  for (const id of FRAGMENT_DIALOGS) {
    const text = fragment(id);
    assert.strictEqual((text.match(/<dialog\b/g) || []).length, 1, id + ' has one dialog');
    assert.match(text.trim(), new RegExp('^<dialog\\b[^>]*\\sid="' + id + '"[^>]*>[\\s\\S]*</dialog>$'), id + ' is its dialog and nothing else');
    // (Named by its title, as every dialog is: a11y.spec.js)
    const label = /aria-labelledby="([^"]+)"/.exec(text);
    assert.ok(label && new RegExp('id="' + label[1] + '"[^>]*>|class="[^"]*modal-title[^"]*"[^>]*id="' + label[1] + '"').test(text), id + ' is named by a title inside it');
    // (The CSP forbids inline script, and a fragment is put in the page as it is)
    assert.doesNotMatch(text, /<script|\son[a-z]+=|javascript:/i, id + ' has no script');
  }
});

test('no ID is in both index.html and a fragment, and every dialog a button opens is in one of them', () => {
  const inPage = new Set(idsIn(page));
  const inFragments = FRAGMENT_DIALOGS.flatMap(id => idsIn(fragment(id)));
  assert.deepStrictEqual(inFragments.filter(id => inPage.has(id)), []);
  assert.strictEqual(new Set(inFragments).size, inFragments.length, 'an ID is in two fragments');
  for (const text of [page, ...FRAGMENT_DIALOGS.map(fragment)]) {
    for (const [, target] of text.matchAll(/data-bs-target="#([^"]+)"/g)) {
      assert.ok(inPage.has(target) || FRAGMENT_DIALOGS.includes(target), '#' + target + ' is opened but is nowhere');
    }
  }
});

test('index.html keeps its load order: theme.js first, then the primary bundle, then the modules', () => {
  const scripts = [...page.matchAll(/<script\b[^>]*src="([^"]+)"/g)].map(m => m[1]);
  assert.deepStrictEqual(scripts, ['src/theme.js', 'dist/bundle.primary.js', 'src/mt.js', 'src/index.js', 'src/webmcp.js']);
  assert.ok(page.indexOf('http-equiv="Content-Security-Policy"') < page.indexOf('<script'), 'the CSP comes before any script');
});

const built = ['dist/bundles.json'].every(file => fs.existsSync(path.join(root, file)));
const skip = built ? false : 'dist/ is missing: run `npm run bundle`';

test('the service worker keeps the fragments with the app shell, and the site publishes them', { skip }, () => {
  const { shellList } = require('../../scripts/build-sw.js');
  const { siteFiles } = require('../../scripts/build-site.js');
  const shell = shellList(), site = siteFiles();
  for (const id of FRAGMENT_DIALOGS) {
    assert.ok(shell.includes('src/fragments/' + id + '.html'), id + ' is not precached: it would not open offline');
    assert.ok(site.includes('src/fragments/' + id + '.html'), id + ' is not published');
  }
});

// A document with a body, getElementById and <template>, enough for loadDialog
class FakeDialog extends EventTarget {
  constructor(id) {
    super();
    this.id = id;
    this.open = false;
    this.isConnected = true;
    this.dataset = {};
    this.classes = new Set();
  }
  get classList() { return { add: c => this.classes.add(c), remove: c => this.classes.delete(c), contains: c => this.classes.has(c) }; }
  hasAttribute() { return false; }
  setAttribute() {}
  removeAttribute() {}
  querySelector() { return null; }
  getClientRects() { return [{}]; }
  showModal() { this.open = true; }
  close() { this.open = false; }
  contains(node) { return node === this; }
  focus() {}
}

const saved = { document: globalThis.document, fetch: globalThis.fetch, getComputedStyle: globalThis.getComputedStyle };
let fetched, inBody;
test.beforeEach(() => {
  fetched = [];
  inBody = [];
  const body = { appendChild: el => { inBody.push(el); return el; }, contains: () => false };
  globalThis.document = /** @type {any} */ ({
    body,
    activeElement: body,
    getElementById: id => inBody.find(el => el.id === id) || null,
    createElement: () => {
      const template = { markup: '', content: { querySelector: selector => new FakeDialog(selector.replace('dialog#', '')) } };
      Object.defineProperty(template, 'innerHTML', { set(value) { template.markup = value; } });
      return template;
    }
  });
  globalThis.fetch = /** @type {any} */ (async url => {
    fetched.push(url);
    return { ok: true, text: async () => '<dialog id="x"></dialog>' };
  });
  globalThis.getComputedStyle = /** @type {any} */ (() => ({ transitionDuration: '0s', transitionDelay: '0s' }));
});
test.afterEach(() => Object.assign(globalThis, saved));

test('a dialog is fetched once, however often it is asked for, and wired once it is in the page', async () => {
  const wired = [];
  whenDialog('help-modal', el => wired.push(el.id));
  assert.deepStrictEqual(wired, [], 'nothing to wire before it is loaded');
  const [a, b] = await Promise.all([loadDialog('help-modal'), loadDialog('help-modal')]);
  assert.strictEqual(a, b);
  assert.deepStrictEqual(fetched, ['src/fragments/help-modal.html']);
  assert.deepStrictEqual(inBody.map(el => el.id), ['help-modal']);
  assert.deepStrictEqual(wired, ['help-modal']);
  // (Wiring asked for once it is there runs at once)
  whenDialog('help-modal', el => wired.push('again ' + el.id));
  assert.deepStrictEqual(wired, ['help-modal', 'again help-modal']);
  assert.strictEqual(await loadDialog('help-modal'), a);
  assert.strictEqual(fetched.length, 1);
});

test('only the listed dialogs are fetched', async () => {
  await assert.rejects(loadDialog('../index'), /No dialog/);
  await assert.rejects(loadDialog('settings'), /No dialog/);
  assert.deepStrictEqual(fetched, []);
});

test('openDialog fills a dialog in before it opens, and opens one in the page at once', async () => {
  const order = [];
  const el = await openDialog('exit-modal', {}, dialog => order.push('prepare ' + dialog.id + ' ' + dialog.open));
  assert.ok(el && isDialogOpen(el));
  assert.deepStrictEqual(order, ['prepare exit-modal false']);
  // (Already in the page: no fetch, and open before the promise settles)
  const again = new FakeDialog('replace-modal');
  inBody.push(again);
  openDialog('replace-modal');
  assert.strictEqual(isDialogOpen(again), true);
  assert.deepStrictEqual(fetched, ['src/fragments/exit-modal.html']);
});

test('a dialog that could not be fetched is fetched again the next time', async () => {
  const working = globalThis.fetch;
  globalThis.fetch = /** @type {any} */ (async url => { fetched.push(url); return { ok: false, status: 503 }; });
  await assert.rejects(loadDialog('recover-modal'), /HTTP 503/);
  globalThis.fetch = working;
  const el = await loadDialog('recover-modal');
  assert.strictEqual(el.id, 'recover-modal');
  assert.deepStrictEqual(fetched, ['src/fragments/recover-modal.html', 'src/fragments/recover-modal.html']);
});

test('the markup fetched ahead is used when the dialog opens, and nothing is put in the page before', async () => {
  const { prefetchDialogs } = await import('../../src/dialogs.js');
  prefetchDialogs();
  // (Those loaded by the tests above are not fetched again)
  const ahead = fetched.slice();
  assert.ok(ahead.includes('src/fragments/share-modal.html'));
  assert.ok(!ahead.includes('src/fragments/help-modal.html'));
  assert.deepStrictEqual(inBody, []);
  prefetchDialogs();
  assert.deepStrictEqual(fetched, ahead, 'fetched once');
  // Offline now: the markup fetched ahead still opens it
  globalThis.fetch = /** @type {any} */ (async () => { throw new TypeError('Failed to fetch'); });
  const el = await loadDialog('share-modal');
  assert.strictEqual(el.id, 'share-modal');
  assert.deepStrictEqual(inBody.map(d => d.id), ['share-modal']);
});
