// @ts-check
// A programmatic way to do what the Files view does, for scripts and agents (see
// src/webmcp/session/), moved out of components/files.js (#667, after #614). It goes with the
// view: the view sets it as MT.filesView while it is open. The view passes in what its rows know
// of each file and the actions the API drives.

import { auditSequences } from './audit.js';
import { orderFirst } from './order.js';

/**
 * A file as the API describes it: how it is read, its columns, and what keeps it from launching.
 * @param {any} file
 * @param {object} known what the view knows of it
 * @param {string} known.problem
 * @param {string[] | undefined} known.headers
 * @param {string[]} known.sheets the sheets its row offers
 * @param {{ count: number, shown: { index: number, name: string }[] } | null | undefined} known.trees
 */
export function describeFile(file, { problem, headers, sheets, trees }) {
  return {
    name: file.name,
    extension: file.extension,
    format: file.format,
    field1: file.field1, field2: file.field2, field3: file.field3,
    headers: (headers || []).slice(),
    // A workbook's sheet, and the sheets it can be changed to (#307)
    sheet: file.sheet,
    sheets,
    // A file of several trees: how many, the one read (numbered from 1) and the first and last
    // few by number and name (#316, #310)
    ...(trees ? {
      treeCount: trees.count,
      tree: (Number.isInteger(file.tree) ? file.tree : 0) + 1,
      trees: trees.shown.map(t => ({ number: t.index + 1, name: t.name }))
    } : {}),
    problem: problem || null
  };
}

/**
 * @param {object} env
 * @param {any} env.app the view's ctx
 * @param {any} env.MT
 * @param {HTMLElement} env.table the rows' table
 * @param {HTMLButtonElement} env.launchButton
 * @param {WeakMap<object, HTMLElement>} env.rowOf a file's row
 * @param {WeakMap<object, string[]>} env.headersOf a file's columns
 * @param {WeakMap<object, any>} env.treesFor the trees a file's row offers
 * @param {WeakMap<object, () => string>} env.problems what keeps a row's file from launching
 * @param {(files: any) => void} env.processFiles adds Files as dropping them does
 * @param {() => void} env.ready hides the drop zone
 * @param {(file: any, replacing?: HTMLElement) => void} env.addToTable draws a file's row
 * @param {() => void} env.checkLaunch
 * @param {any} env.generator see generate.js
 * @param {() => Promise<any>} env.dataCheck the data check, loaded (see data-check.js)
 * @param {() => Promise<any[]>} env.readFastas
 * @param {(values: any) => any} env.aligner
 * @param {() => void} env.refresh redraws the controls that follow other settings
 */
export function createFilesApi({ app, MT, table, launchButton, rowOf, headersOf, treesFor, problems, processFiles, ready, addToTable, checkLaunch, generator, dataCheck, readFastas, aligner, refresh }) {
  const { generateCountError, isGenerated, generatedData, generatedFiles } = generator;
  const named = name => app.session.files.find(f => f.name === name);
  const describe = file => {
    const row = rowOf.get(file);
    return describeFile(file, {
      problem: row && problems.has(row) ? problems.get(row)() : '',
      headers: headersOf.get(file),
      sheets: row ? Array.from(row.querySelectorAll('.file-sheet-select option'), o => /** @type {HTMLOptionElement} */ (o).value) : [],
      trees: treesFor.get(file)
    });
  };
  const api = {
    // Adds Files as dropping them on the view does (files opened from the desktop, #493)
    addFiles: files => processFiles(files),
    // Adds a file ({name, contents, extension?, format?, field1?, field2?,
    // field3?}) as the view does, returning its description
    add(file) {
      file = Object.assign({}, file);
      file.rawName = file.name; // for the loading log, which shows text
      file.name = MT.escape(file.name);
      file.extension = (file.extension || file.name.split('.').pop()).toLowerCase();
      ready();
      app.session.files.push(file);
      addToTable(file);
      return describe(file);
    },
    remove(name) {
      const file = named(name), row = file && rowOf.get(file);
      if (!row) return false;
      /** @type {HTMLElement} */ (row.querySelector('a[title="Remove this file"]')).click();
      return true;
    },
    // Changes how a pending file is read: {sheet, format, field1, field2, field3}. A new
    // sheet is chosen first, since it reads the file again (#307).
    update(name, changes) {
      const file = named(name);
      let row = file && rowOf.get(file);
      if (!row) return null;
      const sheetSelect = /** @type {HTMLSelectElement} */ (row.querySelector('.file-sheet-select'));
      if (changes.sheet !== undefined && changes.sheet !== file.sheet) {
        if (!sheetSelect || !Array.from(sheetSelect.options).some(o => o.value === changes.sheet)) {
          throw new Error('This file has no sheet named ' + JSON.stringify(changes.sheet) + '. Sheets: ' + JSON.stringify(describe(file).sheets));
        }
        sheetSelect.value = changes.sheet;
        sheetSelect.dispatchEvent(new Event('change', { bubbles: true }));
        row = rowOf.get(file);
      }
      // Another tree: the file is read again, and the row is a new one (#316, #310)
      if (changes.tree !== undefined && changes.tree !== describe(file).tree) {
        const count = describe(file).treeCount;
        if (!count) throw new Error('This file has no choice of trees.');
        if (!Number.isInteger(changes.tree) || changes.tree < 1 || changes.tree > count) throw new Error(`This file has ${count} trees, numbered from 1; there is no tree ${changes.tree}.`);
        file.tree = changes.tree - 1;
        addToTable(file, row);
        row = rowOf.get(file);
      }
      if (changes.format && changes.format !== file.format) {
        const radio = row.querySelector(`input[type="radio"][value="${changes.format}"]`);
        if (radio) {
          /** @type {HTMLInputElement} */ (radio).checked = true;
          radio.dispatchEvent(new Event('change', { bubbles: true }));
        }
      }
      const selects = /** @type {NodeListOf<HTMLSelectElement>} */ (row.querySelectorAll('.file-field select'));
      [changes.field1, changes.field2, changes.field3].forEach((value, i) => {
        if (value === undefined) return;
        selects[i].value = value;
        selects[i].dispatchEvent(new Event('change', { bubbles: true }));
      });
      return describe(file);
    },
    // Puts the named files first, in this order (the others follow, as they were)
    reorder(names) {
      const order = orderFirst(app.session.files, names, named);
      order.forEach(f => { const row = rowOf.get(f); if (row) table.append(row); });
      app.session.files.sort((a, b) => order.indexOf(a) - order.indexOf(b));
      return app.session.files.map(describe);
    },
    list: () => app.session.files.map(describe),
    // What keeps Launch disabled, by file
    problems: () => app.session.files.map(describe).filter(d => d.problem).map(d => ({ name: d.name, problem: d.problem })),
    canLaunch() { checkLaunch(); return !launchButton.disabled; },
    // Same as clicking Launch (the load chooses the reference)
    async launch() {
      checkLaunch();
      if (launchButton.disabled) return false;
      launchButton.click();
      return true;
    },
    // Adds generated random sequences as the Generate button does (in several
    // FASTA files if there are many, and a CSV node list), replacing those generated before; throws a
    // count the button refuses. data ({ demographics, places, dates }) is what to
    // make up with them, as the button's checkboxes say when not given (#513).
    // Resolves the files' descriptions.
    async generate(count, data) {
      const error = generateCountError(count);
      if (error) throw new Error(error);
      const files = await generatedFiles(count, data ? { ...generatedData(), ...data } : generatedData());
      const contents = await Promise.all(files.map(f => f.blob.text()));
      app.session.files.filter(f => isGenerated(f.rawName || f.name)).forEach(f => api.remove(f.name));
      // (FASTA sequences and a CSV node list, #549)
      return files.map((f, i) => api.add({ name: f.name, extension: f.name.slice(f.name.lastIndexOf('.') + 1), contents: contents[i] }));
    },
    // The audit's findings for [{id, seq}], given {empty, gaps, RNA, 'amino-acids', CIGAR, malformed} (each on unless false)
    auditSequences: (data, checks) => auditSequences(data, name => checks[name] !== false),
    readFastas,
    // What the data check found (#582, #624), checking the files now: [{ key, text, count, examples, all }]
    async dataCheck() {
      const check = await dataCheck();
      await check.check(true);
      return check.findings();
    },
    // The alignment scores {match, mismatch, gapOpen, gapExtend, band}, after setting any given (band null: no band)
    aligner,
    // Redraws the controls that follow other settings, after those were set
    refresh
  };
  return api;
}
