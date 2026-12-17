// Unit tests for src/sortable.js (#616, #562): the keyboard moves (Alt+Up and Alt+Down on a focused
// item), the moves' announcements and callbacks, the item selector, and destroy. The DOM is a small
// stand-in: children with a parent, before, after and attributes, and the event listeners the
// container records so that a test can dispatch to them. (The pointer drag is checked in
// test/e2e/sankey_diagram.spec.js, where a real page lays the items out.)
import test from 'node:test';
import assert from 'node:assert';
import { sortable } from '../../src/sortable.js';

class FakeElement {
  constructor(text = '') {
    this.textContent = text;
    this.parentNode = null;
    this.children = [];
    this.attributes = new Map();
    this.classes = new Set();
    this.listeners = new Map();
  }
  get parentElement() { return this.parentNode; }
  get classList() { return { contains: c => this.classes.has(c), add: c => this.classes.add(c), remove: c => this.classes.delete(c) }; }
  matches(selector) { return selector.startsWith('.') ? this.classes.has(selector.slice(1)) : false; }
  hasAttribute(name) { return this.attributes.has(name); }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  contains(node) { for (let n = node; n; n = n.parentNode) if (n === this) return true; return false; }
  closest(selector) { for (let n = this; n; n = n.parentNode) if (n.matches(selector)) return n; return null; }
  addEventListener(type, fn) { if (!this.listeners.has(type)) this.listeners.set(type, new Set()); this.listeners.get(type).add(fn); }
  removeEventListener(type, fn) { this.listeners.get(type)?.delete(fn); }
  // Takes the node out of its parent, then puts it at the given place
  detach(node) { if (node.parentNode) node.parentNode.children.splice(node.parentNode.children.indexOf(node), 1); node.parentNode = null; }
  after(node) { this.detach(node); const at = this.parentNode.children.indexOf(this); node.parentNode = this.parentNode; this.parentNode.children.splice(at + 1, 0, node); }
  before(node) { this.detach(node); const at = this.parentNode.children.indexOf(this); node.parentNode = this.parentNode; this.parentNode.children.splice(at, 0, node); }
  get nextSibling() { const c = this.parentNode?.children; return c ? c[c.indexOf(this) + 1] ?? null : null; }
  dispatch(type, event) { for (const fn of this.listeners.get(type) ?? []) fn(event); }
}

// The browser's globals sortable tests `instanceof` against
globalThis.Element = FakeElement;
globalThis.HTMLElement = FakeElement;

function list(labels, { selector } = {}) {
  const container = new FakeElement();
  container.children = [];
  const items = labels.map(label => {
    const el = new FakeElement(label);
    el.classes.add('item');
    el.parentNode = container;
    container.children.push(el);
    return el;
  });
  const order = () => container.children.map(el => el.textContent);
  return { container, items, order, sort: options => sortable(container, { items: selector ?? '.item', ...options }) };
}

const key = (target, key, mods = {}) => {
  const event = { key, altKey: true, ctrlKey: false, metaKey: false, target, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
  Object.assign(event, mods);
  return event;
};

test('Alt+ArrowDown moves the focused item one place down and Alt+ArrowUp one place up', () => {
  const { container, items, order, sort } = list(['A', 'B', 'C']);
  const moves = [];
  sort({ onMove: (item, from, to) => moves.push([item.textContent, from, to]) });
  const a = items[0];
  container.dispatch('keydown', key(a, 'ArrowDown'));
  assert.deepStrictEqual(order(), ['B', 'A', 'C']);
  container.dispatch('keydown', key(a, 'ArrowUp'));
  assert.deepStrictEqual(order(), ['A', 'B', 'C']);
  assert.deepStrictEqual(moves, [['A', 0, 1], ['A', 1, 0]]);
});

test('a key pressed on something inside an item moves the item, not the thing pressed on', () => {
  const { container, items, order, sort } = list(['A', 'B', 'C']);
  sort();
  const inner = new FakeElement('menu');
  inner.parentNode = items[1];
  items[1].children.push(inner);
  container.dispatch('keydown', key(inner, 'ArrowUp'));
  assert.deepStrictEqual(order(), ['B', 'A', 'C']);
});

test('the default of a handled key is prevented; other keys and modifiers are left alone', () => {
  const { container, items, order, sort } = list(['A', 'B']);
  sort();
  const plain = key(items[0], 'ArrowDown', { altKey: false });
  container.dispatch('keydown', plain);
  const ctrl = key(items[0], 'ArrowDown', { ctrlKey: true });
  container.dispatch('keydown', ctrl);
  const meta = key(items[0], 'ArrowDown', { metaKey: true });
  container.dispatch('keydown', meta);
  const other = key(items[0], 'Enter');
  container.dispatch('keydown', other);
  assert.deepStrictEqual(order(), ['A', 'B']);
  assert.strictEqual(plain.defaultPrevented || ctrl.defaultPrevented || meta.defaultPrevented || other.defaultPrevented, false);
  const moved = key(items[0], 'ArrowDown');
  container.dispatch('keydown', moved);
  assert.strictEqual(moved.defaultPrevented, true);
});

test('an item already at the end does not move, and nothing is announced or reported', () => {
  const { container, items, order, sort } = list(['A', 'B']);
  const announced = [], moves = [];
  sort({ announce: m => announced.push(m), onMove: (...args) => moves.push(args) });
  container.dispatch('keydown', key(items[0], 'ArrowUp'));
  container.dispatch('keydown', key(items[1], 'ArrowDown'));
  assert.deepStrictEqual(order(), ['A', 'B']);
  assert.deepStrictEqual(announced, []);
  assert.deepStrictEqual(moves, []);
});

test('a key on the container itself, not an item, does nothing', () => {
  const { container, order, sort } = list(['A', 'B']);
  sort();
  container.dispatch('keydown', key(container, 'ArrowDown'));
  assert.deepStrictEqual(order(), ['A', 'B']);
});

test('a move is announced with the item\'s label and its new place of its total', () => {
  const { container, items, sort } = list(['Alpha', 'Beta', 'Gamma']);
  const announced = [];
  sort({ announce: m => announced.push(m) });
  container.dispatch('keydown', key(items[0], 'ArrowDown'));
  assert.deepStrictEqual(announced, ['Alpha moved to position 2 of 3.']);
});

test('a label option names the item in the announcement', () => {
  const { container, items, sort } = list(['x', 'y']);
  const announced = [];
  sort({ announce: m => announced.push(m), label: item => `Variable ${item.textContent.toUpperCase()}` });
  container.dispatch('keydown', key(items[1], 'ArrowUp'));
  assert.deepStrictEqual(announced, ['Variable Y moved to position 1 of 2.']);
});

test('the items are only the children matching the selector, so a header is not moved', () => {
  const { container, items, order } = list(['A', 'B'], { selector: '.item' });
  const header = new FakeElement('Header');
  header.parentNode = container;
  container.children.unshift(header);
  sortable(container, { items: '.item' });
  container.dispatch('keydown', key(header, 'ArrowDown'));
  assert.deepStrictEqual(order(), ['Header', 'A', 'B']);
  container.dispatch('keydown', key(items[0], 'ArrowDown'));
  assert.deepStrictEqual(order(), ['Header', 'B', 'A']);
});

test('move() moves an item by a place and says whether it did', () => {
  const { items, order, sort } = list(['A', 'B', 'C']);
  const s = sort();
  assert.strictEqual(s.move(items[2], -1), true);
  assert.deepStrictEqual(order(), ['A', 'C', 'B']);
  assert.strictEqual(s.move(items[0], -1), false, 'the first item has nowhere to go up');
  assert.strictEqual(s.move(new FakeElement('outside'), 1), false, 'an element that is not an item');
  assert.deepStrictEqual(order(), ['A', 'C', 'B']);
});

test('a focused item is named as taking the move keys once, and the container is not', () => {
  const { container, items, sort } = list(['A']);
  sort();
  container.dispatch('focusin', { target: items[0] });
  container.dispatch('focusin', { target: items[0] });
  assert.strictEqual(items[0].getAttribute('aria-keyshortcuts'), 'Alt+ArrowUp Alt+ArrowDown');
  container.dispatch('focusin', { target: container });
  assert.strictEqual(container.hasAttribute('aria-keyshortcuts'), false);
});

test('destroy stops the keys and the focus naming', () => {
  const { container, items, order, sort } = list(['A', 'B']);
  const s = sort();
  s.destroy();
  container.dispatch('keydown', key(items[0], 'ArrowDown'));
  assert.deepStrictEqual(order(), ['A', 'B']);
  container.dispatch('focusin', { target: items[0] });
  assert.strictEqual(items[0].hasAttribute('aria-keyshortcuts'), false);
});
