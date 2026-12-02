// @ts-check
// How many links a network can draw before the page freezes, and the threshold
// that keeps it under that (#423). A load counts the links within the link
// threshold before it draws them, as the distances are known by then; above the
// limit it asks whether to lower the threshold or draw them all.
import * as intl from './format.js';

// Drawing a million links froze the page for 15 to 18 seconds; a hundred
// thousand took about 3 (#417, #423). Above this many the load asks first.
export const DEFAULT_LINK_LIMIT = 200000;

// A number in words for the question: "1.08 million", or "245,000"
export function linkCountText(n) {
  if (n >= 1e6) return intl.number(n / 1e6, { maximumFractionDigits: 2 }) + ' million';
  return intl.count(n);
}

// The largest number of at most two significant figures that is no more than x,
// so a suggested threshold reads as 0.0073 rather than 0.007324218
export function niceFloor(x) {
  if (!(x > 0) || x === Infinity) return x;
  const step = Math.pow(10, Math.floor(Math.log10(x)) - 1);
  const nice = Math.floor(x / step + 1e-9) * step;
  // (Rounding error must not take it past x)
  return nice <= x ? +nice.toPrecision(2) : x;
}

// The number of sorted values at or below t
export function countAtMost(sorted, t) {
  let lo = 0, hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// The threshold to suggest: the highest (rounded down to two figures) at which
// no more than limit links show. values are the distances within the current
// threshold, sorted ascending (NaN left out); always is the number of links
// shown at any threshold (from files without a distance column). Returns null
// when no threshold gets under the limit (always alone is over it, or the
// limit is taken by ties at the smallest distance).
export function suggestThreshold(sorted, limit, always = 0) {
  const room = limit - always;
  if (room < 0) return null;
  if (sorted.length <= room) return sorted.length ? sorted[sorted.length - 1] : null;
  // The first value that has to go goes with every value equal to it
  const keep = lowerBound(sorted, sorted[room]);
  if (keep === 0) return null;
  const highest = sorted[keep - 1];
  const nice = niceFloor(highest);
  // A rounded value must not drop below every link
  return nice >= sorted[0] ? nice : highest;
}

// The index of the first value not below t
function lowerBound(sorted, t) {
  let lo = 0, hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
