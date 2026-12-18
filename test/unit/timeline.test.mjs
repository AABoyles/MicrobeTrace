// Unit tests for the global timeline's logic in src/timeline.js (#551). Run with: npm test
import test from 'node:test';
import assert from 'node:assert';
import { isTimelineDate, isTimelineField, countUpTo, playPosition, keyStep, PLAY_MS } from '../../src/timeline.js';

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

test('the slider\'s keys step through the nodes\' dates, by tenths, and to the ends (#651)', () => {
  // Times 10, 20, 20 and 40 on a track from 0 to 100, and an undated node
  const sorted = Float64Array.from([10, 20, 20, 40, NaN]);
  const step = (key, date) => keyStep(key, date, sorted, 0, 100);
  assert.strictEqual(step('ArrowRight', 0), 10);
  assert.strictEqual(step('ArrowRight', 10), 20);
  assert.strictEqual(step('ArrowUp', 15), 20);
  assert.strictEqual(step('ArrowRight', 20), 40);
  // Past the last date, the end of the track; the undated aren't a step
  assert.strictEqual(step('ArrowRight', 40), 100);
  assert.strictEqual(step('ArrowRight', 100), 100);
  assert.strictEqual(step('ArrowLeft', 100), 40);
  assert.strictEqual(step('ArrowLeft', 40), 20);
  assert.strictEqual(step('ArrowDown', 20), 10);
  assert.strictEqual(step('ArrowLeft', 10), 0);
  assert.strictEqual(step('ArrowLeft', 0), 0);
  assert.strictEqual(step('PageUp', 50), 60);
  assert.strictEqual(step('PageDown', 50), 40);
  assert.strictEqual(step('PageUp', 95), 100);
  assert.strictEqual(step('PageDown', 5), 0);
  assert.strictEqual(step('Home', 50), 0);
  assert.strictEqual(step('End', 50), 100);
  assert.strictEqual(step('a', 50), null);
  assert.strictEqual(step('Tab', 50), null);
  // With no dated nodes, the arrows go to the ends
  assert.strictEqual(keyStep('ArrowRight', 30, new Float64Array([NaN]), 0, 100), 100);
  assert.strictEqual(keyStep('ArrowLeft', 30, new Float64Array(0), 0, 100), 0);
});

test('realistic non-date columns are not timeline fields (#551)', () => {
  const columns = [
    ['A1', 'B2', 'C3'], [1, 2, 3, 4, 5, 100, 200], [100234, 100235, 100236], [0, 3, 12, 45, 7, 1],
    [34, '35', 60, 2, 19], [1.5, 2.25, 3], [43900, 43901, 44000], ['12', 'abc', '7'],
    ['male', 'female', 'unknown'], ['Site 1', 'Site 2', 'Region 5'], ['1-2', '3-4'], ['1.2.3', '2.0'],
    [12345678, 23456789, 10000000],
  ];
  for (const values of columns) assert.strictEqual(isTimelineField(values), false, JSON.stringify(values));
});

test('real date columns stay timeline fields (#551)', () => {
  const columns = [
    [2018, 2019, 2020], ['2018', '2019'], [20200314, 20210101], ['20200314', '20210101'],
    ['2020-01-01', '2020-02-03'], ['3/4/2020', '5/6/21'], ['Mar 2020', 'Apr 2020'], ['2020-01-01', 'x', 'y', '2020-02-02'],
  ];
  for (const values of columns) assert.strictEqual(isTimelineField(values), true, JSON.stringify(values));
});
