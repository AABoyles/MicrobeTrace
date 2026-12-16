// @ts-check
// The order a table's columns sort in (src/table.js): numbers as numbers, text naturally (2 before
// 10), lists as their text. The drawing is checked in the browser (test/e2e/table.spec.js).
import test from "node:test";
import assert from "node:assert";
import { compareValues } from "../../src/table.js";

const sorted = values => values.slice().sort(compareValues);

test("numbers sort as numbers, including infinities and negatives", () => {
  assert.deepStrictEqual(sorted([10, 2, -1, Infinity, 0.5]), [-1, 0.5, 2, 10, Infinity]);
  assert.strictEqual(compareValues(Infinity, Infinity), 0);
});

test("text sorts naturally, so IDs with numbers in them sort as people read them", () => {
  assert.deepStrictEqual(sorted(["S10", "S2", "S1"]), ["S1", "S2", "S10"]);
  assert.deepStrictEqual(sorted(["10", "9", "100"]), ["9", "10", "100"]);
});

test("text sorts without regard to case", () => {
  assert.strictEqual(compareValues("ohio", "Ohio"), 0);
  assert.ok(compareValues("apple", "Banana") < 0);
});

test("lists sort as their text, joined with commas", () => {
  assert.ok(compareValues(["a.csv", "b.csv"], ["a.csv"]) > 0);
  assert.strictEqual(compareValues(["a", "b"], "a, b"), 0);
});

test("a number and text compare as text", () => {
  assert.ok(compareValues(2, "10") < 0);
  assert.ok(compareValues("Texas", 3) > 0);
});
