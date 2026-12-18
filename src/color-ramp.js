// @ts-check
// Continuous color ramps for numeric values (#571): a scheme (viridis and its kin, or three
// colors of the user's own, low, medium and high, as the Heatmap has) laid over the values'
// range, linearly, by rank (quantile) or on a log scale. The node colors use it when the field
// colored by is numeric (src/colors.js), and so can a view that needs a ramp of its own without
// touching the user's color settings: colorRamp({ domain: [0, 5] }) is a function from a value
// to a color, with what a legend needs on it.
//
// The interpolators and ticks come from the d3 global, which the primary bundle provides
// (d3-scale-chromatic, d3-interpolate, d3-scale).

/** The schemes, by setting value: the d3 interpolator each uses, and its name in menus */
export const RAMP_SCHEMES = {
  viridis: { interpolator: 'interpolateViridis', label: 'Viridis' },
  cividis: { interpolator: 'interpolateCividis', label: 'Cividis' },
  plasma: { interpolator: 'interpolatePlasma', label: 'Plasma' },
  inferno: { interpolator: 'interpolateInferno', label: 'Inferno' },
  stops: { interpolator: null, label: 'Low, medium and high colors' }
};

/** The ways a value's place on the ramp is found */
export const RAMP_SCALES = ['linear', 'quantile', 'log'];

// Viridis is the default: it is ordered in lightness and readable under the common color-vision
// deficiencies (#183). The stops are the Heatmap's defaults, and a missing value is a neutral grey.
export const RAMP_DEFAULTS = {
  scheme: 'viridis',
  scale: 'linear',
  missing: '#bdbdbd',
  stops: ['#313695', '#ffffbf', '#a50026']
};

/**
 * A value as a number, or NaN when it is missing or not a number. Values come as the data has
 * them (numbers) and as the color tables list them (text), so both are read.
 * @param {unknown} value
 * @returns {number}
 */
export function rampNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    return Number.isFinite(n) ? n : NaN;
  }
  return NaN;
}

/**
 * The interpolator of a scheme: from t in [0, 1] to a color as #rrggbb.
 * @param {string} scheme
 * @param {string[]} [stops] low, medium and high, for the "stops" scheme
 * @returns {(t: number) => string}
 */
export function rampInterpolator(scheme, stops = RAMP_DEFAULTS.stops) {
  const hex = c => { const parsed = d3.color(c); return parsed ? parsed.formatHex() : RAMP_DEFAULTS.missing; };
  const known = RAMP_SCHEMES[scheme] && RAMP_SCHEMES[scheme].interpolator;
  if (known && typeof d3[known] === 'function') return t => hex(d3[known](t));
  const [low, medium, high] = stops.length >= 3 ? stops : RAMP_DEFAULTS.stops;
  const first = d3.interpolateRgb(low, medium), second = d3.interpolateRgb(medium, high);
  return t => hex(t <= 0.5 ? first(t * 2) : second(t * 2 - 1));
}

/**
 * A ramp: a function from a value to its color, missing values (and anything not a number)
 * getting the missing color. Give the values (from which the range comes, and which a quantile
 * ramp needs), or just a domain [min, max]; with both, the domain wins for the range.
 *
 * The function carries, for a legend: domain ([min, max], or null with no numbers),
 * position(value) (its place on the ramp, 0 to 1), ticks() (values to label, each with its
 * position), gradient() (a CSS linear-gradient of the ramp), and scheme, scale and missing.
 *
 * @param {{ values?: unknown[], domain?: number[], scheme?: string, scale?: string, missing?: string, stops?: string[] }} [options]
 */
export function colorRamp({ values, domain, scheme = RAMP_DEFAULTS.scheme, scale = RAMP_DEFAULTS.scale, missing = RAMP_DEFAULTS.missing, stops = RAMP_DEFAULTS.stops } = {}) {
  const numbers = (values || []).map(rampNumber).filter(n => !Number.isNaN(n)).sort((a, b) => a - b);
  /** @type {number[] | null} */
  let range = null;
  if (domain && domain.length >= 2 && Number.isFinite(domain[0]) && Number.isFinite(domain[1])) {
    range = [Math.min(domain[0], domain[1]), Math.max(domain[0], domain[1])];
  } else if (numbers.length) {
    range = [numbers[0], numbers[numbers.length - 1]];
  }
  // A quantile ramp needs the values; with only a domain it is linear
  const how = RAMP_SCALES.includes(scale) && !(scale === 'quantile' && !numbers.length) ? scale : 'linear';
  const interpolate = rampInterpolator(scheme, stops);
  const clamp = t => Math.max(0, Math.min(1, t));

  /** @param {number} v */
  const place = v => {
    if (!range) return 0.5;
    const [lo, hi] = range;
    if (hi === lo) return 0.5;
    if (how === 'quantile') {
      // The value's mid-rank among the values, so ties share a place
      if (numbers.length < 2) return 0.5;
      const below = bisect(numbers, v, false), upTo = bisect(numbers, v, true);
      return clamp(((below + upTo - 1) / 2) / (numbers.length - 1));
    }
    if (how === 'log') {
      // On a log scale when all the values are above zero; otherwise shifted so the least is
      // zero, log(1 + v - min), which keeps zeros and negatives on the ramp
      if (lo > 0) return v <= 0 ? 0 : clamp(Math.log(v / lo) / Math.log(hi / lo));
      return clamp(Math.log1p(Math.max(0, v - lo)) / Math.log1p(hi - lo));
    }
    return clamp((v - lo) / (hi - lo));
  };

  /** @param {unknown} value */
  const ramp = value => {
    const v = rampNumber(value);
    return Number.isNaN(v) || !range ? missing : interpolate(place(v));
  };
  ramp.domain = range;
  ramp.scheme = RAMP_SCHEMES[scheme] ? scheme : 'stops';
  ramp.scale = how;
  ramp.missing = missing;
  /** @param {unknown} value */
  ramp.position = value => { const v = rampNumber(value); return Number.isNaN(v) ? NaN : place(v); };
  ramp.ticks = () => rampTicks(range, how, numbers, place);
  ramp.gradient = (steps = 16) => 'linear-gradient(to right, ' +
    Array.from({ length: steps + 1 }, (_, i) => `${interpolate(i / steps)} ${Math.round(i / steps * 1000) / 10}%`).join(', ') + ')';
  return ramp;
}

// How many of the sorted numbers are below v (or, with inclusive, at most v)
function bisect(sorted, v, inclusive) {
  let lo = 0, hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (inclusive ? sorted[mid] <= v : sorted[mid] < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// The values a legend labels: the ends, and between them round numbers (powers of ten on a log
// ramp, the quartiles on a quantile one), leaving out any that would crowd another
function rampTicks(range, how, numbers, place) {
  if (!range) return [];
  const [lo, hi] = range;
  if (lo === hi) return [{ value: lo, position: 0.5 }];
  let inner = [];
  if (how === 'quantile') {
    inner = [0.25, 0.5, 0.75].map(q => numbers[Math.round(q * (numbers.length - 1))]);
  } else if (how === 'log' && lo > 0) {
    for (let p = Math.ceil(Math.log10(lo)); p <= Math.floor(Math.log10(hi)); p++) inner.push(Math.pow(10, p));
  } else {
    inner = d3.scaleLinear().domain([lo, hi]).ticks(4);
  }
  const ticks = [{ value: lo, position: 0 }];
  for (const value of inner) {
    const position = place(value);
    if (position > 0.12 && position < 0.88 && ticks.every(t => Math.abs(t.position - position) >= 0.12)) ticks.push({ value, position });
  }
  ticks.push({ value: hi, position: 1 });
  return ticks.sort((a, b) => a.position - b.position);
}
