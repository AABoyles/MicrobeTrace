// Unit tests for src/format.js, which writes numbers, dates, lists and plurals for the
// screen (#492). Run with: node --test test/unit
import test from 'node:test';
import assert from 'node:assert';
import * as intl from '../../src/format.js';

test.afterEach(() => intl.setLocale());

test('counts, distances and percentages in English', () => {
  intl.setLocale('en-US');
  assert.strictEqual(intl.count(1234567), '1,234,567');
  assert.strictEqual(intl.distance(0.0123456789), '0.012346');
  assert.strictEqual(intl.distance(0.5, 2), '0.5');
  assert.strictEqual(intl.percent(0.256), '25.6%');
  assert.strictEqual(intl.compact(12400), '12.4K');
});

test('NaN and Infinity do not throw', () => {
  intl.setLocale('en-US');
  assert.strictEqual(intl.distance(NaN), 'NaN');
  assert.strictEqual(intl.distance(Infinity), '∞');
  assert.strictEqual(intl.count(Infinity), '∞');
});

test('the locale changes the marks, and setLocale is the one place that sets it', () => {
  intl.setLocale('de-DE');
  assert.strictEqual(intl.count(1234567), '1.234.567');
  assert.strictEqual(intl.distance(0.5), '0,5');
  assert.strictEqual(intl.getLocale(), 'de-DE');
  intl.setLocale('not a locale!');
  assert.strictEqual(intl.getLocale(), 'de-DE');
});

test('plurals keep English words with formatted numbers', () => {
  intl.setLocale('en-US');
  assert.strictEqual(intl.plural(1, 'node'), '1 node');
  assert.strictEqual(intl.plural(0, 'node'), '0 nodes');
  assert.strictEqual(intl.plural(1500, 'cluster'), '1,500 clusters');
  assert.strictEqual(intl.plural(2, 'taxon', 'taxa'), '2 taxa');
  assert.strictEqual(intl.pluralCategory(1), 'one');
});

test('dates, relative times and lists', () => {
  intl.setLocale('en-US');
  assert.match(intl.date(Date.UTC(2024, 4, 3, 12)), /May 3, 2024/);
  const now = Date.UTC(2024, 4, 3, 12);
  assert.strictEqual(intl.relativeTime(now - 3 * 60000, now), '3 minutes ago');
  assert.strictEqual(intl.relativeTime(now + 2 * 86400000, now), 'in 2 days');
  assert.strictEqual(intl.list(['a', 'b', 'c']), 'a, b, and c');
  intl.setLocale('de-DE');
  assert.match(intl.date(Date.UTC(2024, 4, 3, 12)), /03\.05\.2024/);
});
