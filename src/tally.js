// @ts-check
// The counting behind the Aggregation view (#553), apart from its table and its colors so it can be
// tested in Node: the items counted by the values of a column variable (X) and a row variable (Y),
// the totals, and the text of a cell for the Show menu. Imports nothing and sets no globals; the
// view passes in MT.valueLabel, which says what counts as an empty value.

/** The menu choice for "no variable" */
export const NONE = 'None';

/** @typedef {Record<string, any>} Item */
/** @typedef {{ col: string, [field: string]: any }} TallyRow */

/**
 * Values in natural order (2 before 10), missing ones last.
 * @param {(value: any) => string} valueLabel
 */
export function naturalOrder(valueLabel) {
  const missing = v => valueLabel(v) === '(Empty)';
  return (/** @type {string} */ a, /** @type {string} */ b) =>
    (Number(missing(a)) - Number(missing(b))) || a.localeCompare(b, undefined, { numeric: true });
}

/**
 * Count items by the values of two variables, either of which may be 'None'.
 * Each X value's field is named for its place in natural order (v0, v1...), so it keeps its name
 * wherever the user drags the column; with no X variable the one field is 'n'. With no Y variable
 * there is one row, labelled 'All'; with neither, one row and one field holding every item. Each
 * row has `col` (its label) and a count per field.
 * @param {Item[]} items
 * @param {string} xVar
 * @param {string} yVar
 * @param {(value: any) => string} valueLabel
 * @param {string[]} [arrangedX] the user's saved order of this X variable's values
 */
export function tally(items, xVar, yVar, valueLabel, arrangedX) {
  const byX = xVar !== NONE, byY = yVar !== NONE;
  const natural = naturalOrder(valueLabel);
  const xOf = d => byX ? String(d[xVar]) : '';
  const yOf = d => byY ? String(d[yVar]) : '';
  const sorted = byX ? Array.from(new Set(items.map(xOf))).sort(natural) : [''];
  /** @type {Map<string, string>} */
  const column = new Map(sorted.map((x, i) => [x, byX ? 'v' + i : 'n']));
  let xValues = sorted;
  // The user's order, less values gone since, with any new value at the end
  if (byX && arrangedX) {
    const before = arrangedX.filter(x => column.has(x));
    xValues = before.concat(sorted.filter(x => !before.includes(x)));
  }
  const fields = xValues.map(x => /** @type {string} */ (column.get(x)));
  /** @type {Map<string, TallyRow>} */
  const byYValue = new Map();
  // An item for each row and each X value, for the view to color them by
  /** @type {Map<TallyRow, Item>} */
  const rowItem = new Map();
  /** @type {Map<string, Item>} */
  const firstX = new Map();
  items.forEach(d => {
    const y = yOf(d), x = xOf(d);
    let row = byYValue.get(y);
    if (!row) {
      row = { col: byY ? valueLabel(y) : 'All' };
      column.forEach(field => { /** @type {TallyRow} */ (row)[field] = 0; });
      byYValue.set(y, row);
      rowItem.set(row, d);
    }
    if (!firstX.has(x)) firstX.set(x, d);
    row[/** @type {string} */ (column.get(x))]++;
  });
  const rows = Array.from(byYValue.keys()).sort(natural).map(y => /** @type {TallyRow} */ (byYValue.get(y)));
  return { xValues, fields, column, rows, total: items.length, rowItem, firstX };
}

/** @param {number[]} list */
const sum = list => list.reduce((a, b) => a + b, 0);

/** A row's total across the fields */
export const rowTotal = (row, fields) => sum(fields.map(f => row[f]));

/**
 * The footer row: each field's column sum, and the grand total (every item counted)
 * @param {TallyRow[]} rows
 * @param {string[]} fields
 * @param {number} total
 */
export function footerRow(rows, fields, total) {
  /** @type {TallyRow} */
  const totals = { col: 'Total', total };
  fields.forEach(f => { totals[f] = sum(rows.map(row => row[f])); });
  return totals;
}

/**
 * A cell as the Show menu asks: 'count' (a number), 'percent' (a share of the total to one
 * decimal, 0.0% when the total is 0), 'both' ("12 (3.4%)") or 'percent-count' ("3.4% (12)").
 * @param {number} n
 * @param {number} total
 * @param {string} show
 * @returns {number | string}
 */
export function cellText(n, total, show) {
  const percent = (total ? n / total * 100 : 0).toFixed(1) + '%';
  return show === 'percent' ? percent : show === 'both' ? `${n} (${percent})` : show === 'percent-count' ? `${percent} (${n})` : n;
}
