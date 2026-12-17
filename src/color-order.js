// @ts-check
// The order of a color table's values (#623). The colors are given to the values in this
// order, and the table lists them in it, so the node and link tables use this one function: a
// value is sorted by name, then by its count, and the count decides when both are set, as the
// tables' headers show (the arrow that shows is the one that decides). The polygon table keeps
// its own order (components/network.js), so a saved session's polygon colors, which are stored
// by position, stay on their groups.
//
// Names are text, but a name made of digits sorts as a number (07 and 10 come out 07, 10), and
// the names are read as numbers only if all of them are, so that the order does not depend on
// which name happens to come first.

/** @param {string} name */
const isNumeric = name => name.trim() !== '' && Number.isFinite(Number(name));

/**
 * Sorts values in place: by name ("ASC" or "DESC", or "" for none), then by their counts in
 * aggregates ("ASC", "DESC" or "" for none). Returns values.
 * @param {string[]} values
 * @param {Record<string, number>} aggregates
 * @param {string} nameSort
 * @param {string} countSort
 * @returns {string[]}
 */
export function sortColorValues(values, aggregates, nameSort, countSort) {
  const numeric = values.every(isNumeric);
  const byName = numeric ? (a, b) => Number(a) - Number(b) : (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  if (nameSort === 'ASC') values.sort(byName);
  else if (nameSort === 'DESC') values.sort((a, b) => byName(b, a));
  // Array.prototype.sort is stable, so values with the same count keep their name order
  if (countSort === 'ASC') values.sort((a, b) => aggregates[a] - aggregates[b]);
  else if (countSort === 'DESC') values.sort((a, b) => aggregates[b] - aggregates[a]);
  return values;
}
