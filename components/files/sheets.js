// @ts-check
// A workbook's sheets on its row in the Files view (#307), and the columns a file offers, moved
// out of components/files.js (#667, after #614). The Sheet menu reads the file again, as the
// view's `redraw` does; the note says which sheet is read and which were skipped. Papa (the
// CSV reader) and XLSX are the bundles' globals.

import { pickSheet, firstLines, textProblem } from '../../src/formats/shared.js';
import { headOf } from '../../src/file-source.js';

/**
 * What the row says about a workbook's sheets: the one read and those skipped, or '' when there
 * is nothing to say (one usable sheet, none skipped).
 * @param {{ usable: string[], hidden: string[], empty: string[] }} sheets
 * @param {string} sheet the one read
 */
export function sheetNote(sheets, sheet) {
  const quoted = names => names.map(n => '“' + n + '”').join(', ');
  const parts = [];
  if (sheets.hidden.length) parts.push(`${sheets.hidden.length} hidden (${quoted(sheets.hidden)})`);
  if (sheets.empty.length) parts.push(`${sheets.empty.length} empty (${quoted(sheets.empty)})`);
  if (!parts.length && sheets.usable.length < 2) return '';
  return `Reading the sheet ${quoted([sheet])}.` + (parts.length ? ` Skipped ${parts.join(' and ')} sheet${sheets.hidden.length + sheets.empty.length === 1 ? '' : 's'}.` : '');
}

/**
 * A sheet's columns: every key of its rows, in the order they are first seen.
 * @param {Record<string, unknown>[]} data
 */
export function sheetColumns(data) {
  const headers = [];
  data.forEach(row => Object.keys(row).forEach(key => {
    if (!headers.includes(key)) headers.push(key);
  }));
  return headers;
}

/**
 * Whether a text file's first rows (as Papa Parse splits them) are a table: its rows have as
 * many columns as its header, which prose (notes, say) doesn't, however its commas fall.
 * @param {string[][]} sample the header row, then the rows after it
 */
export function isTabular(sample) {
  // A file cut off mid-row ends in a short row, which doesn't make it prose
  // (in a short file, that one row would otherwise be most of the sample)
  const rows = sample.slice(1);
  const body = rows.length > 1 && rows[rows.length - 1].length !== sample[0].length ? rows.slice(0, -1) : rows;
  return sample.length > 1 && body.filter(r => r.length === sample[0].length).length >= 0.8 * body.length;
}

// The columns of a workbook's chosen sheet
export function workbookColumns(workbook, sheetName) {
  const sheet = pickSheet(workbook, sheetName);
  return sheetColumns(sheet ? XLSX.utils.sheet_to_json(sheet, { raw: false, dateNF: 'yyyy-mm-dd' }) : []);
}

// The columns of a text file, from its header, given to done (none if it is not a table)
export function textColumns(file, done) {
  // (Read from the file's first lines: Papa Parse splits the whole of what it is given (#482))
  const sample = Papa.parse(firstLines(headOf(file), 80), { delimiter: file.delimiter, preview: 20, skipEmptyLines: true }).data;
  // A binary file's first line is no header (#605): its text is a problem, and its columns are none
  const unreadable = textProblem(headOf(file));
  const tabular = !unreadable && isTabular(sample);
  Papa.parse(firstLines(headOf(file), 20), {
    delimiter: file.delimiter,
    header: true,
    preview: 1,
    complete: output => done(tabular ? output.meta.fields : [])
  });
}

/**
 * @param {object} env
 * @param {any} env.MT
 * @param {WeakMap<object, HTMLElement>} env.rowOf a file's row
 * @param {(file: any, row: HTMLElement) => void} env.redraw draws the file's row again, in place of row
 */
export function createSheets({ MT, rowOf, redraw }) {
  let sheetCount = 0;

  // A workbook's sheets on its row: a menu when it has more than one worth reading, and a note.
  // Choosing another reads the file again: its kind, columns and preview are the new sheet's.
  function showSheets(row, file, sheets) {
    if (!sheets) return;
    const box = row.querySelector('.file-sheet'), note = row.querySelector('.file-sheet-note');
    if (sheets.usable.length > 1) {
      // (Made only for a workbook, so a text file's row has just its three columns' menus)
      const line = document.createElement('div'), label = document.createElement('label'), select = document.createElement('select');
      line.className = 'd-flex align-items-center gap-2';
      label.className = 'small mb-0';
      label.textContent = 'Sheet';
      label.htmlFor = select.id = 'file-sheet-' + (sheetCount++);
      select.className = 'form-select form-select-sm file-sheet-select w-auto';
      line.append(label, select);
      box.append(line);
      MT.fillSelect(select, sheets.usable);
      select.value = file.sheet;
      box.hidden = false;
      select.addEventListener('change', () => {
        file.sheet = select.value;
        // What was chosen for the old sheet says nothing about this one
        ['format', 'field1', 'field2', 'field3', 'delimiter'].forEach(key => { delete file[key]; });
        redraw(file, row);
        const fresh = rowOf.get(file);
        if (fresh) /** @type {HTMLElement} */ (fresh.querySelector('.file-sheet-select')).focus();
      });
    }
    const text = sheetNote(sheets, file.sheet);
    if (!text) return;
    note.textContent = text;
    note.hidden = false;
  }

  return { showSheets };
}
