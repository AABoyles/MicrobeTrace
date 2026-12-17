// @ts-check
// The key and drop arithmetic of the tabs and the sortable lists, with no page (#616): which tab
// an arrow key lands on, and where a dragged item goes among the others.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tabKeyTarget } from '../../src/tabs.js';
import { dropIndex } from '../../src/sortable.js';

test('horizontal tabs: Left and Right step and wrap, Up and Down do nothing', () => {
  assert.equal(tabKeyTarget('ArrowRight', false, 4, 1), 2);
  assert.equal(tabKeyTarget('ArrowRight', false, 4, 3), 0, 'wraps to the first');
  assert.equal(tabKeyTarget('ArrowLeft', false, 4, 2), 1);
  assert.equal(tabKeyTarget('ArrowLeft', false, 4, 0), 3, 'wraps to the last');
  assert.equal(tabKeyTarget('ArrowUp', false, 4, 1), -1);
  assert.equal(tabKeyTarget('ArrowDown', false, 4, 1), -1);
});

test('vertical tabs: Up and Down step and wrap, Left and Right do nothing', () => {
  assert.equal(tabKeyTarget('ArrowDown', true, 3, 2), 0);
  assert.equal(tabKeyTarget('ArrowUp', true, 3, 0), 2);
  assert.equal(tabKeyTarget('ArrowDown', true, 3, 0), 1);
  assert.equal(tabKeyTarget('ArrowLeft', true, 3, 1), -1);
  assert.equal(tabKeyTarget('ArrowRight', true, 3, 1), -1);
});

test('Home and End go to the ends, either way up', () => {
  for (const vertical of [false, true]) {
    assert.equal(tabKeyTarget('Home', vertical, 5, 3), 0);
    assert.equal(tabKeyTarget('End', vertical, 5, 1), 4);
  }
});

test('one tab stays put; no tabs, and other keys, move nowhere', () => {
  assert.equal(tabKeyTarget('ArrowRight', false, 1, 0), 0);
  assert.equal(tabKeyTarget('ArrowLeft', false, 1, 0), 0);
  assert.equal(tabKeyTarget('Home', false, 0, -1), -1);
  assert.equal(tabKeyTarget('ArrowRight', false, 0, -1), -1);
  for (const key of ['a', 'Enter', 'Tab', ' ', 'PageDown', '']) {
    assert.equal(tabKeyTarget(key, false, 4, 1), -1, JSON.stringify(key));
  }
});

test('a focused tab that is not usable (disabled or hidden) steps in from outside the list', () => {
  assert.equal(tabKeyTarget('ArrowRight', false, 3, -1), 0);
  assert.equal(tabKeyTarget('ArrowLeft', false, 3, -1), 1, 'one before the last: -1 - 1 wraps to count - 2');
});

const rects = [{ top: 0, height: 20 }, { top: 20, height: 20 }, { top: 40, height: 20 }];

test('dropIndex: before the first item whose middle is below the pointer, -1 past them all', () => {
  assert.equal(dropIndex(rects, -100), 0);
  assert.equal(dropIndex(rects, 5), 0);
  assert.equal(dropIndex(rects, 10), 1, 'on a middle: after that item');
  assert.equal(dropIndex(rects, 25), 1);
  assert.equal(dropIndex(rects, 49), 2);
  assert.equal(dropIndex(rects, 50), -1);
  assert.equal(dropIndex(rects, 1e9), -1);
  assert.equal(dropIndex([], 5), -1, 'no other items');
});

test('dropIndex with odd pointers and boxes', () => {
  assert.equal(dropIndex(rects, NaN), -1, 'NaN is below nothing: last');
  assert.equal(dropIndex(rects, -Infinity), 0);
  assert.equal(dropIndex(rects, Infinity), -1);
  assert.equal(dropIndex([{ top: 0, height: 0 }], 0), -1, 'a collapsed item has its middle at its top');
  assert.equal(dropIndex([{ top: 0, height: 0 }, { top: 0, height: 10 }], -1), 0);
  // Items out of order on screen (a wrapped list): the first match in list order wins
  assert.equal(dropIndex([{ top: 100, height: 10 }, { top: 0, height: 10 }], 20), 0);
});

// A KeyboardEvent's key is never an inherited property name, so a page can't reach this, but the
// lookup is in a plain object, so one gives NaN, not -1 (#616).
test('tabKeyTarget takes an inherited property name for a key', { todo: 'looked up in a plain object' }, () => {
  assert.equal(tabKeyTarget('toString', false, 4, 1), -1);
});
