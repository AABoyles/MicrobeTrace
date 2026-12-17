// Unit tests for src/collapse.js (#616, #565): collapsible sections and dismissable alerts, in
// place of Bootstrap's Collapse and Alert. The document is a small stand-in whose selectors
// handle what the module uses: compound selectors of classes, attributes and [attr="value"], and
// closest() walking up. The controls and sections are elements the stand-in holds.
import test from 'node:test';
import assert from 'node:assert';
import { setCollapse, installCollapse } from '../../src/collapse.js';

// A compound selector: .class, [attr] and [attr="value"], in any order, with no combinators
function matchesCompound(el, selector) {
  const parts = [...selector.matchAll(/\.([\w-]+)|\[([\w-]+)(?:="([^"]*)")?\]/g)];
  // What the stand-in does not understand is an invalid selector, as the browser would say
  if (!parts.length || selector.replace(/\.([\w-]+)|\[([\w-]+)(?:="([^"]*)")?\]/g, '') !== '') throw new SyntaxError('invalid selector ' + selector);
  return parts.every(([, cls, attr, value]) => {
    if (cls) return el.classes.has(cls);
    if (!el.attributes.has(attr)) return false;
    return value === undefined || el.attributes.get(attr) === value;
  });
}

class FakeElement extends EventTarget {
  constructor(tagName = 'DIV', attributes = {}, doc = null) {
    super();
    this.tagName = tagName;
    this.attributes = new Map(Object.entries(attributes));
    this.classes = new Set((attributes.class || '').split(' ').filter(Boolean));
    this.parentElement = null;
    this.doc = doc;
    this.removed = false;
  }
  get classList() {
    return {
      add: c => this.classes.add(c),
      remove: c => this.classes.delete(c),
      contains: c => this.classes.has(c),
      toggle: (c, on) => { if (on) this.classes.add(c); else this.classes.delete(c); }
    };
  }
  getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  closest(selector) { for (let el = this; el; el = el.parentElement) if (matchesCompound(el, selector)) return el; return null; }
  remove() { this.removed = true; this.doc.elements = this.doc.elements.filter(e => e !== this); }
}

// The document: elements the test adds, found by the selectors above
function fakeDocument() {
  const doc = {
    elements: [],
    listeners: new Map(),
    add(tagName, attributes, parent = null) {
      const el = new FakeElement(tagName, attributes, doc);
      el.parentElement = parent;
      doc.elements.push(el);
      return el;
    },
    querySelectorAll(selector) {
      if (!selector.startsWith('.') && !selector.startsWith('[')) throw new Error('unsupported selector ' + selector);
      return doc.elements.filter(el => matchesCompound(el, selector));
    },
    querySelector(selector) {
      if (selector.startsWith('#')) return doc.elements.find(el => el.getAttribute('id') === selector.slice(1)) || null;
      return doc.querySelectorAll(selector)[0] || null;
    },
    addEventListener(type, fn) { doc.listeners.set(type, fn); }
  };
  return doc;
}

const saved = { document: globalThis.document };
test.afterEach(() => { globalThis.document = saved.document; });

test('opening a section shows it, and its controls say so; shutting it does the reverse', () => {
  const doc = fakeDocument();
  globalThis.document = doc;
  const section = doc.add('DIV', { id: 'details', class: 'collapse' });
  const toggle = doc.add('BUTTON', { 'data-bs-toggle': 'collapse', 'data-bs-target': '#details', class: 'collapsed' });
  const events = [];
  section.addEventListener('collapse-show', () => events.push('show'));
  section.addEventListener('collapse-hide', () => events.push('hide'));

  setCollapse(section, true);
  assert.strictEqual(section.classList.contains('show'), true);
  assert.strictEqual(toggle.classList.contains('collapsed'), false);
  assert.strictEqual(toggle.getAttribute('aria-expanded'), 'true');

  setCollapse(section, false);
  assert.strictEqual(section.classList.contains('show'), false);
  assert.strictEqual(toggle.classList.contains('collapsed'), true);
  assert.strictEqual(toggle.getAttribute('aria-expanded'), 'false');
  assert.deepStrictEqual(events, ['show', 'hide']);
});

test('a plain .show section gets .collapse when it is set, so it can be hidden again', () => {
  const doc = fakeDocument();
  globalThis.document = doc;
  const section = doc.add('DIV', { id: 'loading-details', class: 'show' });
  setCollapse(section, false);
  assert.strictEqual(section.classList.contains('collapse'), true);
  assert.strictEqual(section.classList.contains('show'), false);
});

test('in an accordion, opening one section shuts the others with the same parent', () => {
  const doc = fakeDocument();
  globalThis.document = doc;
  const a = doc.add('DIV', { class: 'collapse show', 'data-bs-parent': '#acc' });
  const b = doc.add('DIV', { class: 'collapse', 'data-bs-parent': '#acc' });
  const elsewhere = doc.add('DIV', { class: 'collapse show', 'data-bs-parent': '#other' });
  setCollapse(b, true);
  assert.strictEqual(a.classList.contains('show'), false, 'the sibling is shut');
  assert.strictEqual(b.classList.contains('show'), true);
  assert.strictEqual(elsewhere.classList.contains('show'), true, 'another accordion is left alone');
});

test('a click on a toggle opens and shuts its section, and a link toggle is not followed', () => {
  const doc = fakeDocument();
  globalThis.document = doc;
  const section = doc.add('DIV', { id: 'more', class: 'collapse' });
  const link = doc.add('A', { 'data-bs-toggle': 'collapse', href: '#more' });
  const label = doc.add('SPAN', {}, link);
  installCollapse(null, { document: doc });
  const click = doc.listeners.get('click');
  let prevented = 0;
  const event = target => ({ target, preventDefault() { prevented++; } });

  click(event(label));
  assert.strictEqual(section.classList.contains('show'), true);
  assert.strictEqual(link.getAttribute('aria-expanded'), 'true');
  assert.strictEqual(prevented, 1, 'a link that names its target does not navigate');
  click(event(link));
  assert.strictEqual(section.classList.contains('show'), false);
});

test('a toggle naming no section, or "#", does nothing', () => {
  const doc = fakeDocument();
  globalThis.document = doc;
  const empty = doc.add('BUTTON', { 'data-bs-toggle': 'collapse', 'data-bs-target': '#' });
  installCollapse(null, { document: doc });
  assert.doesNotThrow(() => doc.listeners.get('click')({ target: empty, preventDefault() {} }));
});

test('a dismiss button removes the alert it is in, and a click elsewhere does not', () => {
  const doc = fakeDocument();
  globalThis.document = doc;
  const alert = doc.add('DIV', { class: 'alert' });
  const close = doc.add('BUTTON', { 'data-bs-dismiss': 'alert' }, alert);
  const stray = doc.add('BUTTON', {});
  installCollapse(null, { document: doc });
  const click = doc.listeners.get('click');
  click({ target: stray, preventDefault() {} });
  assert.strictEqual(alert.removed, false);
  click({ target: close, preventDefault() {} });
  assert.strictEqual(alert.removed, true);
});

test('a bad selector in a target is not an error: the control simply has no section', () => {
  const doc = fakeDocument();
  globalThis.document = doc;
  const bad = doc.add('BUTTON', { 'data-bs-toggle': 'collapse', 'data-bs-target': '[[[' });
  installCollapse(null, { document: doc });
  assert.doesNotThrow(() => doc.listeners.get('click')({ target: bad, preventDefault() {} }));
});
