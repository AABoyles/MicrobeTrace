// @ts-check
// Field kinds: which of the data's fields are categories, numbers or dates, for choosing a view's
// variables, and the note a load gives about its date columns. categoricalFields and
// numericFields are plain functions, so the unit tests run them in Node (#667).
//
// installFieldKinds(MT, _env) adds categoricalFields, numericFields, isDate, dateColumn,
// dateFields and reportDateColumns to MT; installLoading (src/loading.js) calls it. It uses
// MT.parseDate and MT.toast at run time.
import { MTDates } from './dates.js';
import * as intl from './format.js';

// Choosing a view's variables from the data. Fields that MicrobeTrace keeps
// for itself, or that identify items, are left out.
const ownFields = ['index', '_id', 'id', 'selected', 'visible', 'origin', 'seq', 'source', 'target', 'nn', 'directed'];
/** @param {string[]} fields */
const choosable = fields => fields.filter(field => !ownFields.includes(field) && field[0] !== '_');
/**
 * @param {any[]} items
 * @param {string} field
 */
const valuesOf = (items, field) => items.map(d => d[field]).filter(v => v != null && v !== '');

/**
 * Fields that sort items into a few groups: text with 2 to 20 values
 * @param {any[]} items
 * @param {string[]} fields
 */
export const categoricalFields = (items, fields) => choosable(fields).filter(field => {
  const values = valuesOf(items, field);
  if (!values.length || values.some(v => typeof v !== 'string')) return false;
  const distinct = new Set(values).size;
  return distinct >= 2 && distinct <= 20;
});

/**
 * Fields of measurements: numbers with at least 3 values (cluster IDs aren't)
 * @param {any[]} items
 * @param {string[]} fields
 */
export const numericFields = (items, fields) => choosable(fields).filter(field => {
  if (field === 'cluster') return false;
  const values = valuesOf(items, field);
  return values.length > 0 && values.every(v => typeof v === 'number' && isFinite(v)) && new Set(values).size >= 3;
});

/**
 * @param {any} MT
 * @param {any} _env
 */
export function installFieldKinds(MT, _env) {
  MT.categoricalFields = categoricalFields;
  MT.numericFields = numericFields;

  // Whether a value is a date: a Date, text that reads as one (in the given
  // order, see MTDates.dateOrderOf), or a day written yyyymmdd as a number or as
  // text (20200314, #407). Other numbers aren't, nor text that's just a number
  // (as spreadsheets give), though MT.parseDate reads them: a column of years is
  // also a column of numbers, so it's drawn as numbers, and the timeline and the
  // Gantt chart still read it as years.
  MT.isDate = (value, order) => value instanceof Date ? !isNaN(/** @type {any} */ (value)) : MTDates.isDayNumber(value) ||
    typeof value === 'string' && isNaN(/** @type {any} */ (value)) && !!MT.parseDate(value, order);

  // A column's values read as dates: how many are present, how many read, and
  // how many distinct dates they are, all in the column's order
  MT.dateColumn = values => {
    const present = values.filter(v => v != null && v !== '');
    const { order, status } = MTDates.dateOrderOf(present);
    const dates = present.filter(v => MT.isDate(v, order));
    return { order, status, present: present.length, readable: dates.length, distinct: new Set(dates).size };
  };

  // Fields of dates: at least half the values are dates, with at least 2
  // distinct. The rest are undated (see MT.reportDateColumns). Those named for
  // dates come first.
  MT.dateFields = (items, fields) => choosable(fields).filter(field => {
    const { present, readable, distinct } = MT.dateColumn(valuesOf(items, field));
    return readable > 0 && readable * 2 >= present && distinct >= 2;
  }).sort((a, b) => Number(/date|time|day/i.test(b)) - Number(/date|time|day/i.test(a)));

  // Says, when a file is read, how each date field was read: values that
  // couldn't be (so are undated), and columns whose day-first and month-first
  // dates are mixed or can't be told apart
  MT.reportDateColumns = (items, fields) => {
    // Built from elements, the field name as text, so no loaded value becomes
    // HTML (#495)
    const lines = document.createDocumentFragment();
    MT.dateFields(items, fields).forEach(field => {
      const { status, present, readable } = MT.dateColumn(valuesOf(items, field));
      const notes = [];
      if (status === 'inconsistent') notes.push('mixes day-first and month-first dates, so it is read month-first');
      if (status === 'ambiguous') notes.push('has dates that could be day-first or month-first (such as 03/04/2020), so it is read month-first');
      const unreadable = present - readable;
      if (unreadable) notes.push(`${intl.count(unreadable)} value${unreadable === 1 ? ' could' : 's could'} not be read as ${unreadable === 1 ? 'a date' : 'dates'} and ${unreadable === 1 ? 'is' : 'are'} undated`);
      if (!notes.length) return;
      if (lines.childNodes.length) lines.appendChild(document.createElement('br'));
      lines.appendChild(document.createElement('strong')).textContent = field;
      lines.appendChild(document.createTextNode(`: ${notes.join('; ')}.`));
    });
    if (lines.childNodes.length) MT.toast.warning(lines, 15);
  };
}
