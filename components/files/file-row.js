// @ts-check
// A file's row in the Files view, per kind of file (#614), moved out of components/files.js.

import { delimiterNames, formatByName, isComposite } from '../../src/formats/index.js';
import { html } from '../../src/trusted.js';
import { textProblem, isSheet, previewRows } from '../../src/formats/shared.js';
import { isBytes } from '../../src/file-bytes.js';
import { headOf } from '../../src/file-source.js';
import { ID_NAMES as PROFILE_ID_NAMES } from '../../src/formats/profile-file.js';

const kinds = [['link', 'Link'], ['node', 'Node'], ['matrix', 'Matrix'], ['fasta', 'FASTA'], ['mega', 'MEGA'], ['newick', 'Newick'], ['profile', 'Allele Profile']];

// A file row's markup, with the kind buttons in the radio group named group.
// Nothing loaded goes in it: the file's name is set as text afterwards.
export function fileRowMarkup(kind, group) {
  // A composite format (one file, several kinds of data) has its own button, shown on the
  // rows of its files (see src/formats/index.js)
  const format = /** @type {any} */ (formatByName(kind));
  let rowKinds = isComposite(kind) ? kinds.concat([[kind, format.button || format.label]]) : kinds;
  // A Newick file may be a GrapeTree MSTree, which its contents cannot tell (#312)
  if (kind === 'newick') rowKinds = kinds.concat([['mstree', /** @type {any} */ (formatByName('mstree')).button]]);
  const markup = html`
    <div class="row w-100">
      <div class="file-name col">
        <span class="bi bi-grip-vertical file-grip" title="Drag to reorder"></span>
        <button type="button" class="btn btn-light btn-sm file-move-up" title="Move this file up" aria-label="Move this file up"><span class="bi bi-arrow-up" aria-hidden="true"></span></button>
        <button type="button" class="btn btn-light btn-sm file-move-down" title="Move this file down" aria-label="Move this file down"><span class="bi bi-arrow-down" aria-hidden="true"></span></button>
        <span class="file-title p-1"></span>
        <div class="btn-group btn-group-toggle btn-group-sm">
          ${rowKinds.map(([value, label]) => html`<label class="btn btn-light">
            <input type="radio" name="${group}" value="${value}" autocomplete="off">${label}
          </label>`)}
        </div>
        <a href="#" class="icon-action bi bi-download p-1 ms-2" title="Resave this file" aria-label="Resave this file"></a>
        <a href="#" class="icon-action icon-remove bi bi-x-circle p-1" title="Remove this file" aria-label="Remove this file"></a>
      </div>
    </div>
    <p class="file-detected small text-body-secondary mb-0 mt-1" hidden></p>
    <p class="file-problem small text-danger mb-0 mt-1" hidden></p>
    <div class="row w-100">
      ${[1, 2, 3].map(n => html`<div class="col-4 file-field">
        <label for="${group}-field${n}"></label>
        <select id="${group}-field${n}" class="form-select form-select-sm"></select>
      </div>`)}
    </div>
    <div class="file-sheet mt-1" hidden></div>
    <p class="file-sheet-note small text-body-secondary mb-0 mt-1" hidden></p>
    <div class="file-tree mt-1" hidden></div>
    <details class="file-preview mt-1">
      <summary class="small">Preview the first rows</summary>
      <div class="file-preview-body overflow-auto" tabindex="0" role="region"></div>
    </details>`;
  /** @type {NodeListOf<HTMLInputElement>} */ (markup.querySelectorAll('input[type="radio"]')).forEach(input => { input.checked = input.value === kind; });
  return markup;
}

// A workbook's sheets on its row (#307): a menu of those that are shown and hold something,
// when there are two or more, and a note naming the sheet read and the sheets skipped.
// Choosing another sheet reads the file again from that sheet, as though it had just been

// The file's first rows, shown when its preview is opened (#292), so that the kind, the
// delimiter and the columns can be checked before Launch. A table is shown as a table (the
// first row as its header), anything else as its first lines; cells are text, never markup.
// A table shows up to a hundred rows and columns in a box of fixed size that scrolls both ways
// under a header that stays put, striped, sorted by clicking a column's heading and filtered
// by what its rows hold (#552).
const PREVIEW_ROWS = 100;
const PREVIEW_COLUMNS = 100;
let previews = 0;

export function fillPreview(row, file, kind, headers) {
  const body = row.querySelector('.file-preview-body');
  body.replaceChildren();
  row.querySelector('.file-preview-controls')?.remove();
  body.setAttribute('aria-label', 'The first rows of ' + (file.rawName ?? file.name));
  let shown;
  try {
    const sheet = isSheet(file.extension);
    if (sheet && !isBytes(file.contents)) shown = { rows: [] };
    else {
      const table = sheet || (!['fasta', 'newick'].includes(kind) && !isComposite(kind) && headers.length > 0);
      shown = previewRows(headOf(file), { delimiter: file.delimiter, table, sheet: file.sheet, count: PREVIEW_ROWS + 1, columns: PREVIEW_COLUMNS });
    }
  } catch (error) {
    console.error(error);
    shown = { rows: [] };
  }
  if (shown.lines) {
    const pre = document.createElement('pre');
    pre.className = 'small mb-1';
    pre.textContent = shown.lines.join('\n');
    body.append(pre);
  } else if (shown.rows.length) {
    const { controls, table } = previewTable(shown.rows);
    body.before(controls);
    body.append(table);
  }
  if (!body.childNodes.length) {
    const empty = document.createElement('p');
    empty.className = 'small text-body-secondary mb-1';
    empty.textContent = 'Nothing to preview.';
    body.append(empty);
  }
}

// Sorts numbers as numbers and text as text, numbers first and blanks last
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
function compareCells(a, b) {
  if (a === '' || b === '') return Number(a === '') - Number(b === '');
  const x = Number(a), y = Number(b);
  const xn = Number.isFinite(x), yn = Number.isFinite(y);
  if (xn && yn) return x - y;
  if (xn !== yn) return xn ? -1 : 1;
  return collator.compare(a, b);
}

// The preview's table and the filter above it. The rows are kept in file order, and each sort or
// filter puts the matching ones back into the body in the chosen order.
function previewTable(rows) {
  const id = 'file-preview-' + (++previews);
  const width = Math.max(...rows.map(r => r.length));
  const [head, ...data] = rows.map(r => Array.from({ length: width }, (_, c) => String(r[c] ?? '')));

  const table = document.createElement('table');
  table.className = 'table table-sm table-bordered table-striped small mb-0';
  const thead = table.createTHead();
  const headRow = thead.insertRow();
  const tbody = table.createTBody();
  const trs = data.map(cells => {
    const tr = document.createElement('tr');
    for (const value of cells) {
      const td = document.createElement('td');
      td.textContent = value;
      tr.append(td);
    }
    return { tr, cells };
  });

  let sorted = { column: -1, descending: false };
  const headings = head.map((name, c) => {
    // (A blank heading, such as a matrix's corner, is a plain cell: a header names something)
    if (name.trim() === '') {
      const td = document.createElement('td');
      headRow.append(td);
      return null;
    }
    const th = document.createElement('th');
    th.scope = 'col';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'file-preview-sort';
    button.textContent = name;
    button.title = 'Sort by this column';
    button.addEventListener('click', () => {
      sorted = { column: c, descending: sorted.column === c && !sorted.descending };
      show();
    });
    th.append(button);
    headRow.append(th);
    return th;
  });

  const controls = html`
    <div class="file-preview-controls d-flex flex-wrap align-items-center gap-2 small mb-1">
      <label for="${id}-filter">Show rows containing</label>
      <input type="search" id="${id}-filter" class="form-control form-control-sm file-preview-filter" autocomplete="off">
      <label for="${id}-column">in</label>
      <select id="${id}-column" class="form-select form-select-sm file-preview-column">
        <option value="-1">any column</option>
        ${head.map((name, c) => html`<option value="${c}">${name.trim() === '' ? 'column ' + (c + 1) : name}</option>`)}
      </select>
      <span class="file-preview-count text-body-secondary" aria-live="polite"></span>
    </div>`.firstElementChild;
  const filter = /** @type {HTMLInputElement} */ (controls.querySelector('.file-preview-filter'));
  const column = /** @type {HTMLSelectElement} */ (controls.querySelector('.file-preview-column'));
  const count = /** @type {HTMLElement} */ (controls.querySelector('.file-preview-count'));

  function show() {
    const text = filter.value.trim().toLowerCase();
    const c = Number(column.value);
    const matches = cells => !text || (c < 0 ? cells : [cells[c]]).some(value => value.toLowerCase().includes(text));
    const shown = trs.filter(({ cells }) => matches(cells));
    if (sorted.column >= 0) {
      const { column: s, descending } = sorted;
      // (Array.prototype.sort is stable, so equal cells keep the file's order)
      shown.sort((a, b) => descending ? compareCells(b.cells[s], a.cells[s]) : compareCells(a.cells[s], b.cells[s]));
    }
    tbody.replaceChildren(...shown.map(({ tr }) => tr));
    headings.forEach((th, i) => {
      if (!th) return;
      if (i === sorted.column) th.setAttribute('aria-sort', sorted.descending ? 'descending' : 'ascending');
      else th.removeAttribute('aria-sort');
    });
    const all = data.length >= PREVIEW_ROWS ? `The first ${data.length} rows` : `${data.length} ${data.length === 1 ? 'row' : 'rows'}`;
    count.textContent = text ? `${shown.length} of ${data.length} rows match.` : all + '.';
  }
  filter.addEventListener('input', show);
  column.addEventListener('change', show);
  show();
  return { controls, table };
}

// Says how the kind was chosen, so it can be checked (and changed with the buttons)
export function showDetected(row, file, kind, detected) {
  if (!detected) return;
  const note = row.querySelector('.file-detected');
  const d = delimiterNames[file.delimiter];
  note.textContent = detected + (d && d !== 'comma' && !['fasta', 'mega', 'newick'].includes(kind) ? ` (${d}-separated)` : '') + '. Change it with the buttons if that is wrong.';
  note.hidden = false;
}



// Chooses the fields named for what they hold, or the next column, in the
// file's selects for a file of the given type. The last name of a list that the file has
// wins. A node table MicrobeTrace exported names its IDs _id, after its index column (#180),
// and may have an id column too, such as a GML file's own ids, which are not the IDs: so _id
// comes last and wins (#634)
export function matchHeaders(MT, file, selects, headers, type) {
  if (file.field1) {
    //#291 restore to previous variable selection if available
    selects.forEach((s, i) => { s.value = file['field' + (i + 1)]; });
    return;
  }
  const names = [
    type === 'profile' ? PROFILE_ID_NAMES.slice().reverse() : type === 'node' ? ['ID', 'Id', 'id', '_id'] : ['SOURCE', 'Source', 'source'],
    type === 'node' ? ['SEQUENCE', 'SEQ', 'SEQS', 'Sequence', 'Seqs', 'sequence', 'seq', 'seqs'] : ['TARGET', 'Target', 'target'],
    ['length', 'Length', 'distance', 'Distance'].concat(...Object.keys(MT.distanceMetrics).reverse().map(k => [k, MT.distanceMetrics[k].label]))
  ];
  names.forEach((list, i) => {
    selects[i].value = 'None';
    list.forEach(title => { if (headers.includes(title)) selects[i].value = title; });
    // A node's sequence and a link's distance stay None when no field is named for them
    if (selects[i].value === 'None' && !(i === 1 && type === 'node') && !(i === 2 && type === 'link') && headers[i] !== undefined) {
      selects[i].value = headers[i];
    }
  });
}

// What keeps a file from being read as type, with first and second as its
// first two fields, if anything
export function fileProblem(file, headers, type, first, second) {
  if (/\.xlsx?$/i.test(file.name) && !isBytes(file.contents)) {
    return 'This spreadsheet’s contents weren’t saved with the session. Remove it and add the file again.';
  }
  // (Of the start of a large file: 4 MB of spaces is not looked past (#482))
  const unreadable = textProblem(headOf(file)); // (#430)
  if (unreadable) return unreadable;
  if (type === 'link') {
    if (headers.length === 1) return 'This file has one column; a link list needs at least two.';
    if (headers.length < 2) return `No columns were found in this file (read as ${delimiterNames[file.delimiter] || 'comma'}-separated), so it can’t be read as a link list.`;
    if (first === 'None' || second === 'None') return 'Choose the Source and Target columns.';
    if (first === second) return 'Source and Target need to be different columns.';
  }
  if (type === 'node') {
    if (!headers.length) return `No columns were found in this file (read as ${delimiterNames[file.delimiter] || 'comma'}-separated), so it can’t be read as a node list.`;
    if (first === 'None') return 'Choose the ID column.';
  }
  if (type === 'profile') {
    if (headers.length < 2) return `An allele profile table needs an ID column and a column for each locus; ${headers.length ? 'this file has one column' : 'no columns were found in this file'} (read as ${delimiterNames[file.delimiter] || 'comma'}-separated).`;
    if (first === 'None') return 'Choose the ID column.';
  }
  return '';
}
