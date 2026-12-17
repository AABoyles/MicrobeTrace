// Unit tests for the global timeline's logic in src/timeline.js (#551). Run with: npm test
import test from 'node:test';
import assert from 'node:assert';
import { isTimelineDate, isTimelineField, countUpTo, playPosition, PLAY_MS } from '../../src/timeline.js';

test('dates, years and yyyymmdd days are dates to the timeline', () => {
  for (const value of ['2020-03-14', '3/14/2020', 'March 14, 2020', '2020-03', '2020', 2020, 20200314, '20200314', new Date(2020, 2, 14)]) {
    assert.strictEqual(isTimelineDate(value), true, String(value));
  }
});

test('other numbers, numeric text and words are not dates to the timeline', () => {
  // parseDate reads 35 as 35 ms into 1970, and Date reads "35" as 2035 (#551)
  for (const value of [35, 0, 3.5, -2, 999, 3000, '35', '3.5', '-2', 'red', 'Atlanta', '', null, undefined, new Date(NaN), true]) {
    assert.strictEqual(isTimelineDate(value), false, String(value));
  }
});

test('a field is a timeline field when at least half of its values are dates', () => {
  assert.strictEqual(isTimelineField(['2020-01-01', '2020-02-01', '', null]), true);
  assert.strictEqual(isTimelineField(['2020-01-01', '2020-02-01', 'unknown', 'n/a']), true);
  assert.strictEqual(isTimelineField(['2020-01-01', 'a', 'b', 'c']), false);
  assert.strictEqual(isTimelineField([2019, 2020, 2021]), true);
  // Ages, counts and categories make no timeline
  assert.strictEqual(isTimelineField([34, 51, 29, 60]), false);
  assert.strictEqual(isTimelineField(['34', '51', '29']), false);
  assert.strictEqual(isTimelineField(['A', 'B', 'C']), false);
  assert.strictEqual(isTimelineField([]), false);
  assert.strictEqual(isTimelineField(['', null, undefined]), false);
});

test('countUpTo counts the sorted times at or before a time, never the undated', () => {
  const sorted = Float64Array.from([5, 1, 3, 3, NaN, 9]).sort();
  assert.strictEqual(countUpTo(sorted, 0), 0);
  assert.strictEqual(countUpTo(sorted, 1), 1);
  assert.strictEqual(countUpTo(sorted, 3), 3);
  assert.strictEqual(countUpTo(sorted, 4), 3);
  assert.strictEqual(countUpTo(sorted, 9), 5);
  assert.strictEqual(countUpTo(sorted, Infinity), 5);
  assert.strictEqual(countUpTo(new Float64Array(0), 5), 0);
});

test('playing moves the handle at a steady pace by the time since it started, and stops at the end', () => {
  assert.strictEqual(playPosition(0, 0, 600), 0);
  assert.strictEqual(playPosition(0, PLAY_MS / 2, 600), 300);
  assert.strictEqual(playPosition(150, PLAY_MS / 4, 600), 300);
  assert.strictEqual(playPosition(0, PLAY_MS * 2, 600), 600);
  assert.strictEqual(playPosition(0, -5, 600), 0);
  assert.strictEqual(playPosition(0, 1000, 600, 2000), 300);
});
