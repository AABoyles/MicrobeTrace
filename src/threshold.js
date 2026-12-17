// @ts-check
// "Within the threshold", in one rule for every place that compares a distance with a link
// threshold (#227, #623): a distance is within it when it is at or under the threshold, with both
// rounded to Float32, the precision the graph keeps its distances in. Dense storage holds Float32
// values; the sparse distance workers (compute-links.js, alleles.js) compare doubles, so they use
// these helpers too, and a distance that rounds to the threshold's Float32 value is within it in
// every storage mode. The graph (src/graph.js), the threshold sweep and the counts all use this.
// A leaf module, so a worker can import it (workers/AGENTS.md).

/**
 * The threshold as the comparisons use it: rounded to Float32.
 * @param {number} threshold
 * @returns {number}
 */
export const thresholdCut = threshold => Math.fround(threshold);

/**
 * Whether a distance is within a threshold: v, rounded to Float32, is at or under cut (a
 * threshold from thresholdCut). NaN and null-like values are not within it.
 * @param {number} v
 * @param {number} cut
 * @returns {boolean}
 */
export const withinCut = (v, cut) => Math.fround(v) <= cut;

/**
 * A threshold a little above cut, such that every distance within cut is at or under it as a
 * double. The wasm links() compares doubles, so the sparse worker asks for this wider threshold,
 * then drops the pairs that withinCut rejects. The margin (2^-22 of cut, or of the smallest
 * normal Float32 for cut near zero) is more than half a Float32 step, so nothing within cut is lost.
 * @param {number} cut
 * @returns {number}
 */
export const widenedCut = cut => cut + Math.max(Math.abs(cut), 2 ** -126) * 2 ** -22;
