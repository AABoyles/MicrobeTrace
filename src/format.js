// @ts-check
// How numbers, dates, lists and plurals are written on screen (#492). Everything shown
// to a person goes through here, so one place decides the locale and the formatters are
// built once (building an Intl formatter costs far more than using one).
//
// Only what is SHOWN changes with the locale. Files people save (CSV, PHYLIP, Nexus,
// GraphML, sessions), values sent to workers and WebMCP results stay machine-readable
// and never use these functions. Analysis-log text is saved into reports, so it keeps
// en-US too (see analysis-log.js).

// undefined means the browser's own language. One setting, one place: setLocale('de-DE').
/** @type {string | undefined} */
let locale;
/** @type {Map<string, any>} */
const cache = new Map();

/** @param {string} [tag] */
export function setLocale(tag) {
  if (tag) {
    try { Intl.getCanonicalLocales(tag); } catch { return; } // an unknown tag keeps what we had
  }
  locale = tag || undefined;
  cache.clear();
}

export const getLocale = () => locale || (typeof navigator !== 'undefined' && navigator.language) || 'en-US';

/**
 * @param {'NumberFormat' | 'DateTimeFormat' | 'RelativeTimeFormat' | 'ListFormat' | 'PluralRules'} kind
 * @param {any} [options]
 */
function cached(kind, options) {
  const key = kind + JSON.stringify(options || {});
  let f = cache.get(key);
  if (!f) { f = new /** @type {any} */ (Intl)[kind](locale, options); cache.set(key, f); }
  return f;
}

const numeric = v => typeof v === 'number' ? v : Number(v);

// A whole count: 1,234 (or 1.234 in German)
export const count = n => cached('NumberFormat').format(numeric(n));

// Any number with options (maximumFractionDigits and so on). NaN and Infinity come out
// as the locale's words for them rather than throwing.
export const number = (n, options) => cached('NumberFormat', options).format(numeric(n));

// A distance: up to `digits` decimals (default 6), so 0.0123456789 reads 0.012346
export const distance = (n, digits = 6) => cached('NumberFormat', { maximumFractionDigits: digits }).format(numeric(n));

// A fraction as a percentage: 0.256 -> 25.6%
export const percent = (fraction, digits = 1) => cached('NumberFormat', { style: 'percent', maximumFractionDigits: digits }).format(numeric(fraction));

// 12400 -> 12K
export const compact = n => cached('NumberFormat', { notation: 'compact', maximumFractionDigits: 1 }).format(numeric(n));

const asDate = d => d instanceof Date ? d : new Date(d);

// A date, in the locale's own order. style is 'short', 'medium' (default) or 'long'.
export const date = (d, style = 'medium') => cached('DateTimeFormat', { dateStyle: style }).format(asDate(d));

// A date and time
export const dateTime = (d, dateStyle = 'medium', timeStyle = 'short') => cached('DateTimeFormat', { dateStyle, timeStyle }).format(asDate(d));

// "3 minutes ago" or "in 2 days", from a time and now
export function relativeTime(d, now = Date.now()) {
  const seconds = (asDate(d).getTime() - now) / 1000;
  const units = /** @type {const} */ ([['year', 31536000], ['month', 2592000], ['day', 86400], ['hour', 3600], ['minute', 60]]);
  const rtf = cached('RelativeTimeFormat', { numeric: 'auto' });
  for (const [unit, size] of units) if (Math.abs(seconds) >= size) return rtf.format(Math.round(seconds / size), unit);
  return rtf.format(Math.round(seconds), 'second');
}

// "a, b and c"
export const list = items => cached('ListFormat', { style: 'long', type: 'conjunction' }).format(items);

// The plural category for n ('one', 'other', ...) in the locale
export const pluralCategory = n => cached('PluralRules').select(numeric(n));

// "1 node", "3 nodes", with the number formatted. `many` defaults to one + 's'. The
// words are English, so the choice follows English rules (only 1 is singular)
// whatever the number formatting is.
export const plural = (n, one, many = one + 's') => count(n) + ' ' + (numeric(n) === 1 ? one : many);
