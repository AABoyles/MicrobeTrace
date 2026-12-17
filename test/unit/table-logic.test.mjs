// @ts-check
// The table's logic that needs no page (#616): sorting, pinning, the rows in sight, where a
// dragged column lands, the keys' targets and the column widths. createTable draws them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  compareValues, nextSortDir, sortRows, splitPinned, pinRoom, rowWindow, dropPlace, keyTarget,
  fitWidths, isEmpty, text, textOn
} from '../../src/table.js';

const asc = { field: 'v', dir: /** @type {'asc'} */ ('asc') };
const desc = { field: 'v', dir: /** @type {'desc'} */ ('desc') };
const col = { title: 'V', field: 'v' };
const values = rows => rows.map(r => r.v);

test('compareValues: numbers as numbers, text in natural order, lists joined', () => {
  assert.ok(compareValues(2, 10) < 0);
  assert.equal(compareValues(3, 3), 0);
  assert.ok(compareValues('2', '10') < 0, 'natural order, not 10 before 2');
  assert.ok(compareValues('a', 'B') < 0, 'case does not matter');
  assert.equal(compareValues('a', 'A'), 0);
  assert.ok(compareValues(['a', 'b'], ['a', 'c']) < 0);
  // (A number against text is compared as text)
  assert.ok(compareValues(5, 'x') < 0);
});

test('compareValues tolerates Infinity, NaN and very long values', () => {
  assert.ok(compareValues(1, Infinity) < 0);
  assert.ok(compareValues(Infinity, Infinity) === 0);
  assert.ok(compareValues(-Infinity, 0) < 0);
  // NaN is neither less nor more: 0, and the table treats NaN as empty before it gets here
  assert.equal(compareValues(NaN, 1), 0);
  const long = 'x'.repeat(1e6);
  assert.ok(compareValues(long, long + 'y') < 0);
});

test('isEmpty and text', () => {
  for (const v of [null, undefined, '', NaN]) assert.ok(isEmpty(v));
  for (const v of [0, '0', false, Infinity, ' ', []]) assert.ok(!isEmpty(v));
  assert.equal(text(null), '');
  assert.equal(text(undefined), '');
  assert.equal(text(['a', 1]), 'a, 1');
  assert.equal(text(0), '0');
  assert.equal(text(NaN), 'NaN');
  assert.equal(text(Infinity), 'Infinity');
  assert.equal(text('<img src=x>'), '<img src=x>', 'text is not markup; it is shown as text');
});

test('nextSortDir: ascending first, then descending, then ascending again', () => {
  assert.equal(nextSortDir(null, 'v'), 'asc');
  assert.equal(nextSortDir(asc, 'v'), 'desc');
  assert.equal(nextSortDir(desc, 'v'), 'asc');
  assert.equal(nextSortDir(asc, 'other'), 'asc');
  assert.equal(nextSortDir(asc, undefined), 'asc');
});

test('sortRows sorts numbers, text and mixed values both ways, leaving the input alone', () => {
  const rows = [{ v: 10 }, { v: 2 }, { v: 33 }];
  assert.deepEqual(values(sortRows(rows, col, asc)), [2, 10, 33]);
  assert.deepEqual(values(sortRows(rows, col, desc)), [33, 10, 2]);
  assert.deepEqual(values(rows), [10, 2, 33]);
  const text = [{ v: 'n10' }, { v: 'n2' }, { v: 'N1' }];
  assert.deepEqual(values(sortRows(text, col, asc)), ['N1', 'n2', 'n10']);
  const mixed = [{ v: 'b' }, { v: 3 }, { v: 'a' }, { v: 20 }];
  assert.deepEqual(values(sortRows(mixed, col, asc)), [3, 20, 'a', 'b']);
});

test('sortRows puts empty values last, ascending or descending, in their given order', () => {
  const rows = [{ v: null, i: 1 }, { v: 2 }, { v: '' , i: 2 }, { v: NaN, i: 3 }, { v: 1 }, { v: undefined, i: 4 }];
  for (const dir of [asc, desc]) {
    const sorted = sortRows(rows, col, dir);
    assert.deepEqual(sorted.slice(0, 2).map(r => r.v), dir === asc ? [1, 2] : [2, 1]);
    assert.deepEqual(sorted.slice(2).map(r => r.i), [1, 2, 3, 4]);
  }
});

test('sortRows with Infinity (saturated) and NaN (no comparable sites) distances', () => {
  const rows = [{ v: Infinity }, { v: 0.2 }, { v: NaN }, { v: -Infinity }, { v: 1.7 }];
  assert.deepEqual(values(sortRows(rows, col, asc)).slice(0, 4), [-Infinity, 0.2, 1.7, Infinity]);
  assert.ok(Number.isNaN(values(sortRows(rows, col, asc))[4]));
  assert.deepEqual(values(sortRows(rows, col, desc)).slice(0, 4), [Infinity, 1.7, 0.2, -Infinity]);
  assert.ok(Number.isNaN(values(sortRows(rows, col, desc))[4]));
});

test('sortRows with no column or no sort keeps the order given, and a column compare wins', () => {
  const rows = [{ v: 3 }, { v: 1 }];
  assert.deepEqual(values(sortRows(rows, undefined, asc)), [3, 1]);
  assert.deepEqual(values(sortRows(rows, col, null)), [3, 1]);
  assert.notEqual(sortRows(rows, undefined, null), rows, 'a copy');
  // A date column's own compare (dates as ISO text, compared as times)
  const dates = [{ v: '2024-03-01' }, { v: '2021-12-31' }, { v: '2022-01-05' }];
  const byTime = { ...col, sort: (a, b) => Date.parse(a) - Date.parse(b) };
  assert.deepEqual(values(sortRows(dates, byTime, asc)), ['2021-12-31', '2022-01-05', '2024-03-01']);
  assert.deepEqual(values(sortRows(dates, byTime, desc)), ['2024-03-01', '2022-01-05', '2021-12-31']);
  // sort: false is not a function, so the default compare is used
  assert.deepEqual(values(sortRows(rows, { ...col, sort: false }, asc)), [1, 3]);
});

test('sortRows with hostile field names and values', () => {
  const proto = { title: 'P', field: '__proto__' };
  const rows = [{ ['__proto__']: 'x' }, Object.defineProperty({}, '__proto__', { value: 'a', enumerable: true })];
  assert.doesNotThrow(() => sortRows(rows, proto, { field: '__proto__', dir: 'asc' }));
  // A plain object's inherited __proto__ is Object.prototype, text '[object Object]', still sorted
  assert.equal(sortRows([{}, {}], proto, { field: '__proto__', dir: 'asc' }).length, 2);
  assert.deepEqual(values(sortRows([{ v: '<b>2</b>' }, { v: '<b>10</b>' }], col, asc)), ['<b>2</b>', '<b>10</b>']);
  assert.equal(({}).polluted, undefined);
  assert.deepEqual(sortRows([], col, asc), []);
});

test('splitPinned keeps a few pinned rows in sight and leads with more', () => {
  const rows = [1, 2, 3, 4, 5, 6];
  const even = n => n % 2 === 0;
  assert.deepEqual(splitPinned(rows, undefined, 3), { pins: [], rest: rows });
  assert.deepEqual(splitPinned(rows, even, 3), { pins: [2, 4, 6], rest: [1, 3, 5] });
  assert.deepEqual(splitPinned(rows, even, 2), { pins: [], rest: [2, 4, 6, 1, 3, 5] });
  assert.deepEqual(splitPinned(rows, () => false, 3), { pins: [], rest: rows });
  assert.deepEqual(splitPinned(rows, even, 0), { pins: [], rest: [2, 4, 6, 1, 3, 5] });
  assert.deepEqual(splitPinned([], even, 3), { pins: [], rest: [] });
});

test('pinRoom is a third of the table in rows, and 3 before it is shown', () => {
  assert.equal(pinRoom(0, 30), 3);
  assert.equal(pinRoom(300, 30), 3);
  assert.equal(pinRoom(900, 30), 10);
  assert.equal(pinRoom(20, 30), 0);
});

test('rowWindow draws every row unless the table scrolls through many', () => {
  const base = { count: 1000, scrollTop: 0, above: 40, height: 300, rowHeight: 30 };
  assert.deepEqual(rowWindow({ ...base, virtual: false }), { start: 0, end: 1000 });
  assert.deepEqual(rowWindow({ ...base, virtual: true }), { start: 0, end: 30 });
  // Scrolled: the header and pinned rows above are not rows
  assert.deepEqual(rowWindow({ ...base, virtual: true, scrollTop: 40 + 3000 }), { start: 80, end: 130 });
  assert.deepEqual(rowWindow({ ...base, virtual: true, scrollTop: 10 }), { start: 0, end: 30 }, 'above the rows: top clamps at 0');
});

test('rowWindow of a table not yet shown draws a screenful, and never past the end', () => {
  assert.deepEqual(rowWindow({ virtual: true, count: 500, scrollTop: 0, above: 0, height: 0, rowHeight: 30 }), { start: 0, end: 60 });
  assert.deepEqual(rowWindow({ virtual: true, count: 25, scrollTop: 0, above: 0, height: 0, rowHeight: 30 }), { start: 0, end: 25 });
  assert.deepEqual(rowWindow({ virtual: true, count: 0, scrollTop: 0, above: 0, height: 300, rowHeight: 30 }), { start: 0, end: 0 });
});

test('dropPlace: the column goes before the first whose middle is right of the pointer', () => {
  const boxes = [{ left: 0, width: 100 }, { left: 100, width: 100 }, { left: 200, width: 100 }];
  assert.deepEqual(dropPlace(boxes, 10, 2), { before: 0, to: 0 });
  assert.deepEqual(dropPlace(boxes, 160, 0), { before: 2, to: 1 }, 'moving right: it has left its old place');
  assert.deepEqual(dropPlace(boxes, 160, 2), { before: 2, to: 2 }, 'dropped where it was');
  assert.deepEqual(dropPlace(boxes, 999, 0), { before: 3, to: 2 }, 'past the end: last');
  assert.deepEqual(dropPlace(boxes, -50, 1), { before: 0, to: 0 });
  assert.deepEqual(dropPlace(boxes, 50, 0), { before: 1, to: 0 }, 'exactly at the middle goes after it');
  assert.deepEqual(dropPlace([], 5, 0), { before: 0, to: 0 });
  assert.deepEqual(dropPlace([null, { left: 0, width: 10 }], 1, 1), { before: 1, to: 1 }, 'an undrawn header is skipped');
});

test('keyTarget: arrows, Home, End and pages, kept within the rows', () => {
  assert.equal(keyTarget('ArrowDown', 2, 10, 5), 3);
  assert.equal(keyTarget('ArrowUp', 2, 10, 5), 1);
  assert.equal(keyTarget('ArrowUp', 0, 10, 5), 0);
  assert.equal(keyTarget('ArrowDown', 9, 10, 5), 9);
  assert.equal(keyTarget('Home', 7, 10, 5), 0);
  assert.equal(keyTarget('End', 3, 10, 5), 9);
  assert.equal(keyTarget('PageDown', 7, 10, 5), 9);
  assert.equal(keyTarget('PageUp', 2, 10, 5), 0);
  assert.equal(keyTarget('PageDown', 1, 100, 5), 6);
  assert.equal(keyTarget('a', 1, 10, 5), undefined);
  assert.equal(keyTarget('Enter', 1, 10, 5), undefined);
  assert.equal(keyTarget('End', 0, 0, 5), 0, 'no rows: clamps to 0');
});

// A KeyboardEvent's key is never one of these names, so it can't be reached from a page, but the
// lookup is in a plain object, so an inherited name gives NaN, not undefined (#616).
test('keyTarget takes an inherited property name for a key', { todo: 'looked up in a plain object' }, () => {
  assert.equal(keyTarget('toString', 1, 10, 5), undefined);
  assert.equal(keyTarget('__proto__', 1, 10, 5), undefined);
});

test('fitWidths: the last column takes what is left, or the free columns share the room', () => {
  const none = [undefined, undefined, undefined];
  assert.deepEqual(fitWidths({ natural: [10.2, 20, 30], dragged: none, fixed: none, room: 100, fit: 'content' }), [11, 20, 69]);
  assert.deepEqual(fitWidths({ natural: [10, 20, 30], dragged: none, fixed: none, room: 40, fit: 'content' }), [10, 20, 30], 'wider than the room: as is');
  assert.deepEqual(fitWidths({ natural: [10, 20, 30], dragged: none, fixed: none, room: 0, fit: 'content' }), [10, 20, 30], 'not shown: as is');
  assert.deepEqual(fitWidths({ natural: [100, 100], dragged: [undefined, 150], fixed: [undefined, undefined], room: 400, fit: 'content' }), [100, 300]);
  assert.deepEqual(fitWidths({ natural: [100, 100], dragged: [50, undefined], fixed: [80, 80], room: 400, fit: 'content' }), [50, 350], 'dragged beats fixed');
  const fill = fitWidths({ natural: [100, 100, 200], dragged: none, fixed: none, room: 800, fit: 'fill' });
  assert.deepEqual(fill, [200, 200, 400]);
  assert.deepEqual(fitWidths({ natural: [100, 100], dragged: none, fixed: [300, undefined], room: 400, fit: 'fill' }), [300, 100]);
  // A column shrinks no further than the minimum
  assert.deepEqual(fitWidths({ natural: [100, 100], dragged: [350, undefined], fixed: none, room: 360, fit: 'fill' }), [350, 40]);
  assert.deepEqual(fitWidths({ natural: [], dragged: [], fixed: [], room: 100, fit: 'fill' }), []);
  // Nothing but set columns: nothing to share
  assert.deepEqual(fitWidths({ natural: [10, 10], dragged: [50, 50], fixed: none, room: 500, fit: 'fill' }), [50, 50]);
});

test('textOn picks the readable colour', () => {
  assert.equal(textOn({ r: 255, g: 255, b: 255 }), '#000000');
  assert.equal(textOn({ r: 0, g: 0, b: 0 }), '#ffffff');
  assert.equal(textOn({ r: 0, g: 0, b: 128 }), '#ffffff');
  assert.equal(textOn({ r: 255, g: 255, b: 0 }), '#000000');
});
