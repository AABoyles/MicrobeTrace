// @ts-check
// The Files view, loaded as an ES module by src/views.js (#339). MT, the session and temp come
// from the ctx that mount is given (called `app` here, because the load code below has its own
// `ctx`); library globals (XLSX) stay globals; the format, aligner and storage modules are imported. The
// xlsx bundle is not a static `libraries` export: whether it is needed depends on the session's
// files, so VIEW_LIBRARIES.files in views.js stays a function (#339).

import { MTBind } from '../src/binder.js';
import * as intl from '../src/format.js';
import { zipProblem } from '../src/zip-limits.js';
import { readGzipSession } from '../src/session-file.js';
import { db } from '../src/db.js';
import { MTAlignerScoring } from '../src/aligner.js';
import { formatByName as formatDescriptor, detectFormat, guessByName, delimiterNames, loadRank, isComposite } from '../src/formats/index.js';
import { gunzipText } from '../src/formats/vcf.js';
import { html } from '../src/trusted.js';
import { textProblem, isSheet, sheetChoices, pickSheet, previewRows, loadModule, firstLines } from '../src/formats/shared.js';
import { asFasta, asMatrixCsv } from '../src/formats/phylip.js';
import { isBytes } from '../src/file-bytes.js';
import { keepSource, sourceFor, readText, headOf, restoreTexts, SLICE_BYTES } from '../src/file-source.js';
import { linkCountText, countAtMost, suggestThreshold } from '../src/link-limit.js';
import { ID_NAMES as PROFILE_ID_NAMES } from '../src/formats/profile-file.js';
// The format modules' shapes differ (some load a reader, some convert to text), so a format is
// treated as dynamic here (#433).
/** @param {string} name @returns {any} */
const formatByName = name => formatDescriptor(name);

export function mount(root, app) {
  const { MT, settings } = app;


  // How long the loading dialog may take to open before the load is given up,
  // and when a long read says it is still working
  const MODAL_WAIT_MS = 5000, STILL_WORKING_MS = 20000;

  /** @returns {any} */
  const $ = selector => root.querySelector(selector);
  const $$ = selector => Array.from(root.querySelectorAll(selector));
  const get = key => settings.get(key);
  const pane = $('.left-pane');
  const panel = $('.file-panel');
  const table = $('#file-table');
  const launchButton = $('#launch');
  const number = selector => parseFloat($(selector).value);
  /** @type {Record<string, string>} */
  const alignerInputs = { match: '.aligner-match', mismatch: '.aligner-mismatch', gapOpen: '.aligner-gap-open', gapExtend: '.aligner-gap-extend', band: '.aligner-band' };
  const alignerCosts = () => Object.fromEntries(Object.keys(alignerInputs).map(k => [k, number(alignerInputs[k])]));
  // The aligner's {match, gap} scores; the preview and the launch both use these
  const alignerScoring = () => MTAlignerScoring(/** @type {any} */ (alignerCosts()));
  const show = (elements, visible) => [].concat(elements).forEach(el => { el.hidden = !visible; });

  const dropZone = $('.drop-zone-group');
  $('.demo-button').addEventListener('click', () => MT.loadDemo());
  MT.updateDemoButtons();

  // The files' order, which ranks them where they disagree, follows their
  // rows, which can be dragged by their grips
  const fileOf = new WeakMap();
  const rowOf = new WeakMap(); // a file's row, and the columns it has
  const headersOf = new WeakMap();
  const showOrderHint = () => { $('.file-order-hint').hidden = $$('.file-table-row').length < 2; };
  MT.sortable(table, { items: '.file-table-row', handle: '.file-grip', forcePlaceholderSize: true });
  const saveOrder = () => {
    const order = $$('.file-table-row').map(row => fileOf.get(row));
    app.session.files.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  };
  table.addEventListener('sortupdate', saveOrder);
  // Moving a file up or down without dragging (#185): each row's buttons, or
  // Alt+Up and Alt+Down on the row. The first can't go up and the last can't
  // go down.
  function refreshMoves() {
    const rows = $$('.file-table-row');
    rows.forEach((row, i) => {
      row.querySelector('.file-move-up').disabled = i === 0;
      row.querySelector('.file-move-down').disabled = i === rows.length - 1;
    });
  }
  const moveRow = (row, by) => {
    const rows = $$('.file-table-row'), i = rows.indexOf(row), j = i + by;
    if (j < 0 || j >= rows.length) return false;
    if (by < 0) rows[j].before(row); else rows[j].after(row);
    saveOrder();
    refreshMoves();
    $('.file-order-live').textContent = `${row.querySelector('.file-title').textContent} moved to position ${j + 1} of ${rows.length}.`;
    return true;
  };
  const rowWatcher = new MutationObserver(refreshMoves);
  rowWatcher.observe(table, { childList: true });
  table.addEventListener('click', e => {
    const button = e.target.closest('.file-move-up, .file-move-down');
    if (!button) return;
    const by = button.classList.contains('file-move-up') ? -1 : 1, row = button.closest('.file-table-row');
    moveRow(row, by);
    // A button that can't go further hands the focus to the other
    (button.disabled ? row.querySelector(by < 0 ? '.file-move-down' : '.file-move-up') : button).focus();
  });
  table.addEventListener('keydown', e => {
    if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    const row = e.target.closest('.file-table-row');
    if (!row) return;
    e.preventDefault();
    moveRow(row, e.key === 'ArrowUp' ? -1 : 1);
    // (A button that can't go further hands the focus to the other)
    (e.target.disabled ? row.querySelector(e.target.classList.contains('file-move-up') ? '.file-move-down' : '.file-move-up') : e.target).focus();
  });

  const ready = () => {
    dropZone.hidden = true;
    checkLaunch();
  };

  // Launch waits until every file can be read as what it's marked: each row
  // that can't says why
  const problems = new WeakMap();
  function checkLaunch() {
    const rows = $$('.file-table-row');
    let blocked = !rows.length;
    rows.forEach(row => {
      const problem = problems.has(row) ? problems.get(row)() : '';
      const note = row.querySelector('.file-problem');
      note.textContent = problem;
      note.hidden = !problem;
      if (problem) blocked = true;
    });
    launchButton.disabled = blocked;
    launchButton.title = !rows.length ? 'Add a network file (a link list, matrix, FASTA or Newick tree) to launch'
      : blocked ? 'Fix the files marked above to launch' : 'Launch MicrobeTrace Classic with these files';
  }

  // Adding files ---------------------------------------------------------------

  $('#data-files').addEventListener('change', e => {
    processFiles(e.target.files);
    e.target.value = ''; // so adding the same file again (after removing it) is a change
  });
  panel.addEventListener('dragover', e => {
    e.stopPropagation();
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    panel.classList.add('dragging');
  });
  panel.addEventListener('dragleave', e => {
    if (!panel.contains(e.relatedTarget)) panel.classList.remove('dragging');
  });
  panel.addEventListener('drop', e => {
    e.stopPropagation();
    e.preventDefault();
    panel.classList.remove('dragging');
    processFiles(e.dataTransfer.files);
  });

  // Session files (and zips, which hold them) replace the current session
  // (A compressed session is name.microbetrace.gz, #483)
  const isGzipSession = file => /\.(microbetrace|hivtrace)\.gz$/i.test(file.name);
  const isSession = file => ['zip', 'microbetrace', 'hivtrace'].includes(file.name.split('.').pop().toLowerCase()) || isGzipSession(file);

  function processFiles(files) {
    files = Array.from(files);
    if (files.some(isSession)) {
      MT.confirmReplace(() => addFiles(files));
    } else {
      addFiles(files);
    }
  }

  function addFiles(files) {
    ready();
    files.forEach(processFile);
    launchButton.focus();
  }

  // Reads a spreadsheet as bytes. A read that fails never settles, as it never
  // did (the reader's onload was all that was set).
  const readBytes = rawfile => new Promise(resolve => {
    const reader = new FileReader();
    reader.onload = e => resolve(e.target.result);
    reader.readAsArrayBuffer(rawfile);
  });

  // Files larger than this are told apart in a worker (#482): below it, a file is one slice
  // (see readText), and reading its text whole takes the page a few milliseconds
  const DETECT_IN_WORKER_BYTES = SLICE_BYTES;
  // What the worker found a file to be, { kind, delimiter }, kept until its row is drawn
  const guesses = new WeakMap();
  // What a file is from its contents (see detectFormat), found in a worker for a large file
  // (A file whose text was let go after a launch is told apart by its start, #502)
  const guessOf = (file, options) => guesses.get(file) || detectFormat(typeof file.contents === 'string' ? file.contents : headOf(file), file.name, options);

  async function processFile(rawfile) {
    const extension = rawfile.name.split('.').pop().toLowerCase();
    if (isGzipSession(rawfile)) {
      try {
        const { text, extension: inner } = await readGzipSession(rawfile);
        MT.processJSON(text, inner);
      } catch (error) {
        MT.toast.error(error.message);
      }
      return;
    }
    // The spreadsheet reader is fetched the first time one is added (#324)
    if (extension === 'xlsx' || extension === 'xls') {
      try {
        await MT.loadLibrary('xlsx');
      } catch {
        MT.toast.error('"' + rawfile.name + '" could not be read, because the spreadsheet library could not be loaded. Check your connection and try again.');
        return;
      }
    }
    if (extension === 'zip') {
      // Zips are read with the browser's own deflate, not the spreadsheet bundle (#564)
      const cannot = error => MT.toast.error('"' + rawfile.name + '" could not be opened: ' + (error && error.forUser ? error.message : 'it is not a readable zip file') + '.');
      let entries;
      try {
        const { readZip } = await import('../src/zip.js');
        entries = (await readZip(rawfile)).entries.filter(entry => !entry.dir);
      } catch (error) {
        console.warn(error);
        cannot(error);
        return;
      }
      // Refuse a zip that would inflate to far too much, before reading any of it (#404)
      const tooBig = zipProblem(rawfile.name, entries);
      if (tooBig) { MT.toast.error(tooBig); return; }
      // Each entry is read on its own, not one after another
      entries.forEach(entry => entry.text().then(text => MT.processJSON(text, entry.name.split('.').pop()), error => {
        console.warn(error);
        cannot(error);
      }));
      return;
    }
    if (extension === 'microbetrace' || extension === 'hivtrace') {
      MT.processJSON(await rawfile.text(), extension);
      return;
    }
    if (extension === 'svg') {
      MT.processSVG(await rawfile.text());
      return;
    }
    // A gzipped VCF is unzipped here and then read as the VCF it holds (#306)
    const gzipped = /\.vcf\.b?gz$/i.test(rawfile.name);
    const file = { name: gzipped ? rawfile.name.replace(/\.b?gz$/i, '') : rawfile.name, lastModified: rawfile.lastModified, extension: extension, contents: null };
    file.rawName = file.name; // for the loading log, which shows text
    file.name = MT.escape(file.name);
    file.extension = file.name.split('.').pop().toLowerCase();
    // A file's text is read a few megabytes at a time, and what a large one is is found in a
    // worker from the File, so that no task of the page's reads the whole text: it is kept for
    // the session, and the parse workers are sent the File (#482)
    const text = !gzipped && !isSheet(extension);
    const inWorker = text && rawfile.size > DETECT_IN_WORKER_BYTES;
    try {
      const [contents, guess] = await Promise.all([
        gzipped ? gunzipText(rawfile) : text ? readText(rawfile) : readBytes(rawfile),
        inWorker ? MT.runWorker('workers/detect-format.js', { file: rawfile, name: file.name }, { name: 'The file reader' }).catch(() => null) : null
      ]);
      if (text) {
        file.contents = contents.text;
        keepSource(file, rawfile, contents.head);
      } else file.contents = contents;
      if (guess) guesses.set(file, guess);
    } catch (error) {
      MT.toast.error('"' + rawfile.name + '" could not be read: ' + (error && error.message || error));
      return;
    }
    app.session.files.push(file);
    await readyTrees(file);
    addToTable(file);
  }

  // What a file is is decided by the format modules (src/formats): from what it
  // holds rather than what it is called (#267), and by its name only where the
  // contents say nothing. The kind is a guess: the buttons in the file's row
  // change it.

  // A file's row: its name, what kind of file it is, and the fields to read. `replacing` is
  // the file's row to put the new one in place of (when another sheet is chosen).
  function addToTable(file, replacing) {
    const extension = file.extension ? file.extension : MT.escape(file.name).split('.').pop().toLowerCase();
    // A workbook's sheet is chosen before anything is read from it (#307): the one the file
    // (or its saved session) names, or else the first that is shown and holds something
    let workbook = null, sheets = null;
    if (isSheet(extension) && isBytes(file.contents)) {
      try {
        workbook = XLSX.read(file.contents, { type: 'array' });
        sheets = sheetChoices(workbook);
        if (typeof file.sheet !== 'string' || !workbook.SheetNames.includes(file.sheet)) {
          file.sheet = sheets.usable.length ? sheets.usable[0] : workbook.SheetNames[0];
        }
      } catch (error) {
        console.error(error);
        workbook = null;
      }
    }
    //#291 restore to previous filetype selection if available
    const guess = guessOf(file, { sheet: file.sheet });
    if (!file.delimiter) file.delimiter = guess.delimiter;
    const kind = file.format || guess.kind || guessByName(file.name, extension);
    const detected = !file.format && guess.kind ? `Read as ${formatByName(guess.kind).label} from its contents` : '';
    // A file of more than one tree offers a menu to choose which is read (#316, #310). The
    // format lists them; the choice is file.tree (from 0), kept with the session.
    const trees = treesOf(file, kind, extension);
    if (isSheet(extension) && !workbook) {
      // A session saved before spreadsheets' bytes were kept has {} here: the
      // row says so (see fileProblem) rather than the page throwing
      addRow(file, kind, [], detected, { replacing, trees });
    } else if (isSheet(extension)) {
      const sheet = pickSheet(workbook, file.sheet);
      const data = sheet ? XLSX.utils.sheet_to_json(sheet, { raw: false, dateNF: 'yyyy-mm-dd' }) : [];
      const headers = [];
      data.forEach(row => Object.keys(row).forEach(key => {
        if (!headers.includes(key)) headers.push(key);
      }));
      addRow(file, kind, headers, detected, { replacing, sheets, trees });
    } else {
      // A table's rows have as many columns as its header: prose (notes, say)
      // doesn't, however its commas fall
      // (Read from the file's first lines: Papa Parse splits the whole of what it is given (#482))
      const sample = Papa.parse(firstLines(headOf(file), 80), { delimiter: file.delimiter, preview: 20, skipEmptyLines: true }).data;
      // A file cut off mid-row ends in a short row, which doesn't make it prose
      // (in a short file, that one row would otherwise be most of the sample)
      const rows = sample.slice(1);
      const body = rows.length > 1 && rows[rows.length - 1].length !== sample[0].length ? rows.slice(0, -1) : rows;
      const tabular = sample.length > 1 && body.filter(r => r.length === sample[0].length).length >= 0.8 * body.length;
      Papa.parse(firstLines(headOf(file), 20), {
        delimiter: file.delimiter,
        header: true,
        preview: 1,
        complete: output => addRow(file, kind, tabular ? output.meta.fields : [], detected, { replacing, trees })
      });
    }
  }

  const kinds = [['link', 'Link'], ['node', 'Node'], ['matrix', 'Matrix'], ['fasta', 'FASTA'], ['mega', 'MEGA'], ['newick', 'Newick'], ['profile', 'Allele Profile']];
  let rowCount = 0, sheetCount = 0, treeCount = 0;
  const treesFor = new WeakMap();

  // A file row's markup, with the kind buttons in the radio group named group.
  // Nothing loaded goes in it: the file's name is set as text afterwards.
  function fileRowMarkup(kind, group) {
    // A composite format (one file, several kinds of data) has its own button, shown on the
    // rows of its files (see src/formats/index.js)
    const format = formatByName(kind);
    let rowKinds = isComposite(kind) ? kinds.concat([[kind, format.button || format.label]]) : kinds;
    // A Newick file may be a GrapeTree MSTree, which its contents cannot tell (#312)
    if (kind === 'newick') rowKinds = kinds.concat([['mstree', formatByName('mstree').button]]);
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
        ${[1, 2, 3].map(() => html`<div class="col-4 file-field">
          <label></label>
          <select class="form-select form-select-sm"></select>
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
  // added: its kind, columns and preview are the new sheet's.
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
        addToTable(file, row);
        const fresh = rowOf.get(file);
        if (fresh) fresh.querySelector('.file-sheet-select').focus();
      });
    }
    const quoted = names => names.map(n => '“' + n + '”').join(', ');
    const parts = [];
    if (sheets.hidden.length) parts.push(`${sheets.hidden.length} hidden (${quoted(sheets.hidden)})`);
    if (sheets.empty.length) parts.push(`${sheets.empty.length} empty (${quoted(sheets.empty)})`);
    if (!parts.length && sheets.usable.length < 2) return;
    note.textContent = `Reading the sheet ${quoted([file.sheet])}.` + (parts.length ? ` Skipped ${parts.join(' and ')} sheet${sheets.hidden.length + sheets.empty.length === 1 ? '' : 's'}.` : '');
    note.hidden = false;
  }

  // The trees a file holds, when its format lists them (listTrees, see src/formats/index.js) and
  // there are two or more: { count, shown: [{ index, name }] }. A saved choice that no longer
  // fits the file is dropped, so the first tree is read.
  function treesOf(file, kind, extension) {
    const format = /** @type {any} */ (formatByName(kind));
    if (!format || isSheet(extension) || typeof file.contents !== 'string') return null;
    // (A format's own listTrees, or that of its reader once it has loaded: #476)
    const reader = typeof format.listTrees === 'function' ? format : treeReaders.get(kind);
    if (!reader || typeof reader.listTrees !== 'function') return null;
    let trees;
    try { trees = reader.listTrees(file.contents); } catch { return null; }
    return fitTrees(file, trees);
  }

  // The trees as listed, or null when there are fewer than two; a saved choice the file no
  // longer has is dropped, so the first tree is read
  function fitTrees(file, trees) {
    if (!trees || trees.count < 2) { delete file.tree; return null; }
    if (!Number.isInteger(file.tree) || file.tree < 0 || file.tree >= trees.count) delete file.tree;
    return trees;
  }

  // A format whose reader loads when it is first needed (Nexus, Microreact: #476) says it can
  // list trees (listsTrees) but lists them with its reader. The readers loaded are kept here, so
  // a row drawn again (choosing a tree) lists its trees at once.
  const treeReaders = new Map();
  const loadTreeReader = kind => {
    const format = /** @type {any} */ (formatByName(kind));
    if (!format || !format.listsTrees || typeof format.load !== 'function') return Promise.resolve(null);
    if (treeReaders.has(kind)) return Promise.resolve(treeReaders.get(kind));
    return format.load().then(reader => { treeReaders.set(kind, reader); return reader; });
  };
  // A file added from disk loads its kind's reader first, so its row has its Tree menu when drawn
  const readyTrees = file => {
    if (typeof file.contents !== 'string') return Promise.resolve(null);
    const kind = file.format || guessOf(file).kind;
    return kind ? loadTreeReader(kind).catch(() => null) : Promise.resolve(null);
  };
  // Otherwise (a session's files, reopened) the menu is added once the reader is here
  function listTreesLater(file, kind) {
    const format = /** @type {any} */ (formatByName(kind));
    if (!format || !format.listsTrees || treeReaders.has(kind) || isSheet(file.name.split('.').pop().toLowerCase())) return;
    loadTreeReader(kind).then(() => {
      const row = rowOf.get(file);
      if (!row || !row.isConnected || treesFor.get(file)) return;
      const trees = treesOf(file, kind, file.name.split('.').pop().toLowerCase());
      if (!trees) return;
      treesFor.set(file, trees);
      showTrees(row, file, trees);
    }).catch(() => { /* reading the file says what is wrong */ });
  }

  // A file's trees on its row (#316, #310): a menu of the first and last few (a posterior may hold
  // thousands, which is no menu), and for a long list a number to choose any other by. Choosing
  // one reads the file again, as the sheet menu does.
  function showTrees(row, file, trees) {
    if (!trees) return;
    const box = row.querySelector('.file-tree');
    const current = Number.isInteger(file.tree) ? file.tree : 0;
    const line = document.createElement('div'), label = document.createElement('label'), select = document.createElement('select');
    line.className = 'd-flex align-items-center flex-wrap gap-2';
    label.className = 'small mb-0';
    label.textContent = 'Tree';
    label.htmlFor = select.id = 'file-tree-' + (treeCount++);
    select.className = 'form-select form-select-sm file-tree-select w-auto mw-100';
    line.append(label, select);
    const entries = trees.shown.slice();
    if (!entries.some(t => t.index === current)) entries.push({ index: current, name: '' });
    entries.sort((a, b) => a.index - b.index);
    entries.forEach(t => select.append(new Option(`${intl.count((t.index + 1))}${t.name ? '. ' + t.name : ''}`, String(t.index))));
    select.value = String(current);
    const choose = (index, from) => {
      if (index === current) return;
      file.tree = index;
      addToTable(file, row);
      const fresh = rowOf.get(file);
      if (fresh) fresh.querySelector(from).focus();
    };
    select.addEventListener('change', () => choose(Number(select.value), '.file-tree-select'));
    if (trees.shown.length < trees.count) {
      const number = document.createElement('input'), numberLabel = document.createElement('label');
      numberLabel.className = 'small mb-0';
      numberLabel.textContent = `or tree number (1 to ${intl.count(trees.count)})`;
      numberLabel.htmlFor = number.id = 'file-tree-' + (treeCount++);
      number.type = 'number';
      number.min = '1';
      number.max = String(trees.count);
      number.step = '1';
      number.className = 'form-control form-control-sm file-tree-number';
      number.style.width = '7rem';
      number.value = String(current + 1);
      number.addEventListener('change', () => {
        const n = Math.round(Number(number.value));
        if (!Number.isFinite(n) || n < 1 || n > trees.count) { number.value = String(current + 1); return; }
        choose(n - 1, '.file-tree-number');
      });
      line.append(numberLabel, number);
    }
    box.append(line);
    box.hidden = false;
  }

  // The file's first rows, shown when its preview is opened (#292), so that the kind, the
  // delimiter and the columns can be checked before Launch. A table is shown as a table (the
  // first row as its header), anything else as its first lines; cells are text, never markup.
  function fillPreview(row, file, kind, headers) {
    const body = row.querySelector('.file-preview-body');
    body.replaceChildren();
    body.setAttribute('aria-label', 'The first rows of ' + (file.rawName ?? file.name));
    let shown;
    try {
      const sheet = isSheet(file.extension);
      if (sheet && !isBytes(file.contents)) shown = { rows: [] };
      else {
        const table = sheet || (!['fasta', 'newick'].includes(kind) && !isComposite(kind) && headers.length > 0);
        shown = previewRows(headOf(file), { delimiter: file.delimiter, table, sheet: file.sheet });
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
      const preview = document.createElement('table');
      preview.className = 'table table-sm table-bordered small mb-1';
      const width = Math.max(...shown.rows.map(r => r.length));
      shown.rows.forEach((cells, i) => {
        const tr = preview.insertRow();
        for (let c = 0; c < width; c++) {
          // (A blank heading, such as a matrix's corner, is a plain cell: a header names something)
          const header = i === 0 && String(cells[c] ?? '').trim() !== '';
          const cell = document.createElement(header ? 'th' : 'td');
          if (header) cell.scope = 'col';
          cell.textContent = cells[c] ?? '';
          tr.append(cell);
        }
      });
      body.append(preview);
    }
    if (!body.childNodes.length) {
      const empty = document.createElement('p');
      empty.className = 'small text-body-secondary mb-1';
      empty.textContent = 'Nothing to preview.';
      body.append(empty);
    }
  }

  // Says how the kind was chosen, so it can be checked (and changed with the buttons)
  function showDetected(row, file, kind, detected) {
    if (!detected) return;
    const note = row.querySelector('.file-detected');
    const d = delimiterNames[file.delimiter];
    note.textContent = detected + (d && d !== 'comma' && !['fasta', 'mega', 'newick'].includes(kind) ? ` (${d}-separated)` : '') + '. Change it with the buttons if that is wrong.';
    note.hidden = false;
  }

  // The row's Remove and Resave buttons
  function bindFileActions(row, file) {
    row.querySelector('a[title="Remove this file"]').addEventListener('click', e => {
      e.preventDefault();
      const i = app.session.files.indexOf(file);
      if (i > -1) app.session.files.splice(i, 1);
      row.remove();
      showOrderHint();
      if (!table.querySelector('.file-table-row')) dropZone.hidden = false;
      checkLaunch();
    });
    row.querySelector('a[title="Resave this file"]').addEventListener('click', e => {
      e.preventDefault();
      const source = sourceFor(file);
      MT.saveAs(source instanceof Blob ? source : new Blob([file.contents], { type: file.type || 'text' }), file.name);
    });
  }

  // Chooses the fields named for what they hold, or the next column, in the
  // file's selects for a file of the given type. The last name of a list that the file has
  // wins. A node table MicrobeTrace exported names its IDs _id, after its index column (#180)
  function matchHeaders(file, selects, headers, type) {
    if (file.field1) {
      //#291 restore to previous variable selection if available
      selects.forEach((s, i) => { s.value = file['field' + (i + 1)]; });
      return;
    }
    const names = [
      type === 'profile' ? PROFILE_ID_NAMES.slice().reverse() : type === 'node' ? ['_id', 'ID', 'Id', 'id'] : ['SOURCE', 'Source', 'source'],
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
  function fileProblem(file, headers, type, first, second) {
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

  function addRow(file, kind, headers, detected, { replacing = null, sheets = null, trees = null } = {}) {
    const row = document.createElement('div');
    row.className = 'file-table-row';
    const group = 'file-kind-' + (rowCount++);
    row.replaceChildren(fileRowMarkup(kind, group));
    row.querySelector('.file-title').textContent = file.name;
    showDetected(row, file, kind, detected);
    showSheets(row, file, sheets);
    treesFor.set(file, trees);
    showTrees(row, file, trees);
    if (!trees) listTreesLater(file, kind);
    const previewBox = /** @type {HTMLDetailsElement} */ (row.querySelector('.file-preview'));
    // (Filled when opened, and again when it is reopened, after the kind may have changed)
    previewBox.addEventListener('toggle', () => { if (previewBox.open) fillPreview(row, file, kindOf(), headers); });
    rowOf.set(file, row);
    headersOf.set(file, headers);
    const fields = Array.from(row.querySelectorAll('.file-field'));
    const selects = fields.map(f => f.querySelector('select'));
    selects.forEach(select => MT.fillSelect(select, headers, { none: true }));
    const kindOf = () => /** @type {HTMLInputElement} */ (row.querySelector(`input[name="${group}"]:checked`)).value;
    bindFileActions(row, file);

    function update() {
      file.format = kindOf();
      selects.forEach((s, i) => { file['field' + (i + 1)] = s.value; });
    }

    function refit(rematch) {
      const type = kindOf();
      const labels = type === 'node' || type === 'profile' ? ['ID', 'Sequence', 'Distance'] : ['Source', 'Target', 'Distance'];
      fields.forEach((f, i) => { f.querySelector('label').textContent = labels[i]; });
      // A profile table's other columns are its loci (and any metadata), so only its ID is chosen
      show(fields[0], type === 'node' || type === 'link' || type === 'profile');
      show(fields[1], type === 'node' || type === 'link');
      show(fields[2], type === 'link');
      // Profiles are compared by an allele metric, so choosing them chooses one (#305)
      if (type === 'profile' && MT.metricSource(get('default-distance-metric')) !== 'profiles') settings.set('default-distance-metric', MT.metricsFrom('profiles')[0]);
      // and sequences with no profiles beside them, a sequence metric (the allele one is remembered
      // from an earlier load)
      if ((type === 'fasta' || type === 'mega') && MT.metricSource(get('default-distance-metric')) === 'profiles' &&
        !app.session.files.some(f => f.format === 'profile')) settings.set('default-distance-metric', MT.defaultWidgets['default-distance-metric']);
      if (rematch && (type === 'node' || type === 'link' || type === 'profile')) {
        delete file.field1;
        matchHeaders(file, selects, headers, type);
      }
      update();
    }

    // What keeps this file from being read as what it's marked, if anything
    problems.set(row, () => fileProblem(file, headers, kindOf(), selects[0].value, selects[1].value));
    if (replacing && replacing.isConnected) replacing.replaceWith(row); else table.append(row);
    fileOf.set(row, file);
    MT.sortable(table, 'reload');
    showOrderHint();
    matchHeaders(file, selects, headers, kind);
    refit(false);
    checkLaunch();
    row.querySelectorAll(`input[name="${group}"]`).forEach(input => input.addEventListener('change', () => {
      refit(true);
      checkLaunch();
    }));
    selects.forEach(s => s.addEventListener('change', () => {
      update();
      checkLaunch();
    }));
  }

  if (app.session.files.length > 0) {
    dropZone.hidden = true;
    app.session.files.forEach(file => addToTable(file));
  }

  // The sequence controls ---------------------------------------------------

  const modal = $('#sequence-controls-modal');
  const preview = $('.alignment-preview');
  const referenceSelect = $('.reference-sequence');

  async function readFastas() {
    let data = [];
    await restoreTexts(app.session.files); // (#502)
    // (A PHYLIP alignment is read as FASTA too (#304))
    for (const fasta of app.session.files.filter(f => f.extension.includes('fas') || f.format === 'fasta')) {
      data = data.concat(await MT.parseFASTA(typeof fasta.contents === 'string' ? sourceFor(fasta, asFasta(fasta.contents)) : fasta.contents));
    }
    return data;
  }

  function previewFailed(error) {
    console.error(error);
    preview.replaceChildren();
    MT.toast.error(`The sequences could not be previewed: ${(error && error.message) || '' + error}.`);
  }

  // The reference the preview aligns to. A consensus is kept for the same
  // sequences and scores, so reopening the preview doesn't rebuild it; the
  // load builds its own, from every sequence (not only the FASTA files').
  let previewConsensus = { key: null, reference: '' };
  async function previewReference(data) {
    const source = referenceSource();
    if (source === 'first') return data.length ? data[0].seq : '';
    if (source === 'file') return app.session.data.reference;
    const scoring = alignerScoring();
    const key = JSON.stringify(scoring) + '|' + data.map(d => d.id + ':' + d.seq.length).join(',');
    if (previewConsensus.key !== key) {
      previewConsensus = { key, reference: await MT.consensusReference(data, scoring) };
    }
    return previewConsensus.reference;
  }

  async function updatePreview(data) {
    preview.replaceChildren(html`<div class="spinner-border" role="status"><span class="visually-hidden">Loading...</span></div>`);
    if (get('align-sw')) {
      const reference = await previewReference(data);
      if (!reference) {
        preview.textContent = referenceSource() === 'file' ? 'Load a reference from a FASTA file to preview the alignment.' : 'No reference could be made from these sequences.';
        return;
      }
      data = await MT.align({
        nodes: data,
        reference,
        ...alignerScoring()
      });
    }
    await MT.loadLibrary('alignment');
    // Drawn on the page: the library's own worker comes from a blob: URL, which the CSP forbids
    const canvas = await alignmentViewer(data, { worker: false });
    preview.replaceChildren(canvas);
  }

  const referenceSource = () => ['file', 'first', 'consensus'].find(s => get('reference-source-' + s)) || 'consensus';
  function showAlignmentRows() {
    show($$('.align-config-row'), get('align-sw'));
    show($('.reference-file-row'), get('align-sw') && referenceSource() === 'file');
  }

  // The reference source is three settings, one per choice
  $$('input[name="reference-source"]').forEach(input => {
    input.checked = input.value === referenceSource();
    input.closest('.btn').classList.toggle('active', input.checked);
    input.addEventListener('change', () => {
      if (!input.checked) return;
      ['file', 'first', 'consensus'].forEach(s => settings.set('reference-source-' + s, s === input.value));
      // (Even when no file is loaded: a reference left from another source
      // must not be used as though it had been loaded)
      if (input.value === 'file') MT.session.setReference(referenceSelect.value);
      showAlignmentRows();
    });
  });

  $('.reference-file').addEventListener('change', e => {
    const file = e.target.files[0];
    if (!file) return;
    // (The worker reads the File itself (#482))
    MT.parseFASTA(file).then(nodes => {
      if (!nodes.length) return MT.toast.error(`${file.name} holds no sequences, so it can't be the reference.`);
      referenceSelect.replaceChildren(...nodes.map(d => html`<option value="${d.seq}">${d.id}</option>`));
      referenceSelect.selectedIndex = 0;
      referenceSelect.dispatchEvent(new Event('change'));
    }).catch(error => MT.toast.error(`Could not read ${file.name} as FASTA: ${(error && error.message) || '' + error}.`));
    $('.reference-file-name').textContent = file.name;
  });

  referenceSelect.addEventListener('change', () => { MT.session.setReference(referenceSelect.value); });

  // Opening the controls (or clicking the preview) previews the sequences
  const showPreview = () => readFastas().then(updatePreview).catch(previewFailed);
  $('.sequence-controls-button').addEventListener('click', showPreview);
  preview.addEventListener('click', showPreview);

  // The audit: sequences that look wrong, each of which can be excluded
  const audited = $('.audited-sequences');
  function logAudit(id, type) {
    const row = document.createElement('div');
    row.className = 'alert alert-warning w-100 d-flex justify-content-between';
    row.setAttribute('role', 'alert');
    row.append(html`<span></span><button type="button" class="btn btn-warning btn-sm audit-exclude">Exclude</button>`);
    row.querySelector('span').textContent = `${id} appears to be ${type}.`;
    const button = row.querySelector('button');
    button.addEventListener('click', () => {
      if (button.textContent === 'Exclude') {
        MT.session.excludeNodes(id);
        button.classList.replace('btn-warning', 'btn-success');
        button.textContent = 'Include';
      } else {
        MT.session.includeNodes(id);
        button.classList.replace('btn-success', 'btn-warning');
        button.textContent = 'Exclude';
      }
    });
    audited.append(row);
  }

  // What looks wrong with each sequence, as [{id, type}]: check(name) says
  // whether to look for each of the Audit tab's problems (empty, gaps, RNA,
  // amino-acids, CIGAR, malformed)
  function auditSequences(data, check) {
    const isGaps = /^-+$/;
    const isRNA = /^[ACGURYMKWSBDHVN-]+$/;
    const isAA = /^[ARNDCQEGHILKMFPSTWYVBZN]+$/;
    const isDNA = /^[ACGTRYMKWSBDHVN-]+$/;
    const isCIGAR = /^[0-9MIDNSHP=X]+$/;
    const isMalformed = /[^ACGTURYMKWSBDHVNQEILFPZX0-9-]+/;
    const found = [];
    const log = (id, type) => found.push({ id, type });
    // The length of most sequences, to find ones far from it
    const lengths = data.map(d => d.seq.replace(/-/g, '').length).sort((a, b) => a - b);
    const median = lengths[Math.floor(lengths.length / 2)];
    data.forEach(({ seq, id }) => {
      if (check('empty') && seq === '') log(id, 'empty');
      if (check('gaps') && isGaps.test(seq)) log(id, 'all gaps');
      if (check('RNA') && isRNA.test(seq) && !isGaps.test(seq) && /U/.test(seq)) log(id, 'RNA');
      if (check('amino-acids') && isAA.test(seq) && !isDNA.test(seq)) log(id, 'amino acids');
      if (check('CIGAR') && isCIGAR.test(seq)) log(id, 'a CIGAR');
      if (check('malformed') && isMalformed.test(seq)) log(id, 'malformed');
      if (check('length') && data.length >= 10 && seq && !isGaps.test(seq) && Math.abs(seq.replace(/-/g, '').length - median) > median * 0.2) log(id, 'an outlier in length (median ' + intl.count(median) + ')');
    });
    return found;
  }

  $('.audit-launcher').addEventListener('click', () => readFastas().then(data => {
    const start = Date.now();
    const check = name => modal.querySelector(`[name="audit-${name}"]`).checked;
    audited.replaceChildren();
    auditSequences(data, check).forEach(({ id, type }) => logAudit(id, type));
    MT.time('Sequence Auditing', start);
  }));

  $('.audit-toggle-all').addEventListener('click', () => $$('.audit-exclude').forEach(b => b.click()));

  // The loading settings ----------------------------------------------------

  // A distance metric brings its own link threshold
  const thresholdInput = $('[data-setting="link-threshold"]');
  function applyMetric(resetThreshold) {
    // Own properties only, as above (#386)
    const metric = get('default-distance-metric'), m = Object.hasOwn(MT.distanceMetrics, metric) ? MT.distanceMetrics[metric] : null;
    if (!m) return;
    const step = MT.thresholdStep(m);
    [thresholdInput, document.getElementById('link-threshold')].forEach(input => {
      if (!input) return;
      input.step = step;
      if (resetThreshold) input.value = m.threshold;
    });
    if (resetThreshold) settings.set('link-threshold', m.threshold);
  }
  const showAmbiguityRows = () => show($('.ambiguity-threshold-row'), get('ambiguity-resolution-strategy') === 'HIVTRACE-G');

  // The saved layout may not include this view yet (golden-layout saves it
  // shortly after each change)
  const setDefaultView = view => {
    const first = app.session.layout.content && app.session.layout.content[0];
    if (first) first.type = view;
  };

  // Generated sequences go in node files of up to about 200 million characters
  // each: one CSV of hundreds of thousands of sequences is longer than the
  // longest string a browser can hold (#301)
  // (Both the Generate button and the generate_sequences tool.) A count that
  // isn't a whole number from 1 to MT.maxGeneratedSequences is refused
  const generateCountError = count => Number.isInteger(count) && count >= 1 && count <= MT.maxGeneratedSequences ? null :
    `Generate makes from 1 to ${intl.count(MT.maxGeneratedSequences)} sequences. Enter a whole number in that range.`;
  const isGenerated = name => /^generated(Nodes(-\d+)?|Data)\.csv$/.test(name);
  // What Generate makes up to go with the sequences, as its checkboxes say (#513)
  const generatedData = () => ({ demographics: !!get('generate-demographics'), places: !!get('generate-places'), dates: !!get('generate-dates') });
  // Resolves [{name, blob}]: the generated sequences, a node file of CSV each.
  // They are made in a worker (#473), and the Generate button shows how far it
  // has got and can't be pressed again until they are done.
  const generateButton = $('.generate-sequences');
  const generatedFiles = async (count, data = generatedData()) => {
    generateButton.disabled = true;
    generateButton.setAttribute('aria-busy', 'true');
    const progress = fraction => { generateButton.textContent = `Generating (${Math.round(100 * fraction)}%)`; };
    progress(0);
    try {
      return await MT.generateSeqs('gen-' + app.session.meta.readyTime + '-', count, { onProgress: progress, data });
    } finally {
      generateButton.disabled = false;
      generateButton.removeAttribute('aria-busy');
      generateButton.textContent = 'Sequences';
    }
  };

  $('.generate-number').max = MT.maxGeneratedSequences;
  generateButton.addEventListener('click', async () => {
    const count = number('.generate-number'), error = generateCountError(count);
    if (error) {
      MT.toast.error(error);
      $('.generate-number').focus();
      return;
    }
    ready();
    let files;
    try {
      files = await generatedFiles(count);
    } catch (error) {
      MT.toast.error('The sequences could not be generated: ' + (error && error.message || error));
      return;
    }
    files.forEach(f => processFile(new File([f.blob], f.name, { type: 'text/csv' })));
    launchButton.focus();
  });

  // Autostashing is kept by the browser
  $$('input[name="stash-auto"]').forEach(input => input.addEventListener('change', () => {
    if (input.checked) MT.setAutostash(input.value === 'true');
  }));
  db.getItem('stash-auto').then(autostash => {
    if (autostash === 'true') $('input[name="stash-auto"][value="true"]').click();
  });

  // Launching -----------------------------------------------------------------

  // The name as the user gave it: files from sessions saved before rawName existed only have the escaped name
  const shownName = file => file.rawName ?? file.name;

  // Log lines are plain text (file names included), so they are never parsed as HTML
  function message(msg) {
    app.session.messages.push(msg);
    // A line that starts a step (not a detail of one) is the dialog's progress text
    if (!msg.startsWith(' - ')) MT.progress(msg.replace(/\.+$/, ''));
    const information = document.getElementById('loading-information');
    information.replaceChildren();
    app.session.messages.forEach((text, i) => {
      if (i) information.appendChild(document.createElement('br'));
      information.appendChild(document.createTextNode(text));
    });
  }

  // Sequence length problems go in the log and in a warning
  function reportLengths(warnings) {
    warnings.forEach(w => { message(' - Warning: ' + w); MT.toast.warning(w, 20); });
  }

  // The loading dialog, opened before the load starts so that the progress has
  // somewhere to show. Resolves when it is shown, rejects if it is not within
  // MODAL_WAIT_MS.
  const openLoadingDialog = (loading, information) => new Promise((resolve, reject) => {
    loading.addEventListener('dialog-shown', () => {
      app.session.messages = [];
      information.replaceChildren();
      resolve('done');
    }, { once: true });
    MT.dialog(loading, { keyboard: false }).show();
    setTimeout(() => reject(new Error('Problem loading information modal!')), MODAL_WAIT_MS);
  });

  launchButton.addEventListener('click', async () => {
    app.session.meta.startTime = Date.now();
    launchButton.disabled = true;
    MT.startWork();
    document.getElementById('loading-progress').hidden = true;
    const information = document.getElementById('loading-information');
    information.replaceChildren(html`<p>Processing file(s)...</p>`);
    const loading = document.getElementById('loading-information-modal');
    const n = app.session.files.length;
    document.getElementById('loading-title').textContent = `Loading ${n} file${n === 1 ? '' : 's'}`;
    try {
      await openLoadingDialog(loading, information);
    } catch (error) { // the information dialog didn't open
      console.error(error);
      MT.toast.error('The information window did not open, so the files are loading anyway. If anything looks wrong, reload the page and try again.');
    }
    launch();
  });

  // What the load is doing, for the message when it fails (#222)
  let step = 'reading the files';

  // Whatever goes wrong in the load stops it with a message: the dialog is
  // closed and the user told what failed, not left to close it by hand.
  // (fail, below, is for one file; this is for anything else, such as a
  // worker that throws.)
  const loadFailed = error => {
    MT.progressDone();
    if (error && error.cancelled) return; // the user cancelled; the cancel said so
    const reason = (error && error.message) || error;
    console.error(error);
    const text = `The load failed while ${step}: ${'' + reason}.`;
    message(text);
    MT.toast.error(text, 20);
    clearTimeout(app.temp.messageTimeout);
    MT.hideModal('loading-information-modal');
    checkLaunch();
    MT.events.emit('session-load-failed', text);
  };

  // Whatever the load throws ends in loadFailed (a file that cannot be read has already said so, in fail)
  async function launch() {
    try {
      await load();
    } catch (error) {
      loadFailed(error);
    }
  }

  // Cancel stops the work (the workers are terminated), drops what the load
  // had read so far and goes back to the files, which stay listed. The dialog
  // has no Close: the work never goes on without it.
  document.getElementById('loading-cancel').addEventListener('click', () => {
    MT.cancelWork();
    clearTimeout(app.temp.messageTimeout);
    MT.session.discardData();
    app.temp.tree = null;
    app.session.messages = [];
    MT.progressDone();
    MT.hideModal('loading-information-modal');
    checkLaunch();
    MT.toast.info('Loading was cancelled. Your files are still listed.', 8);
  });

  // The load, in the order it happens (#240): load() starts every file's parser
  // at once and waits for all of them, then reports what merged and processes
  // the sequences. Each kind of file has its own parser below. A parser returns
  // true when it is done and false when it has failed, having said so (in fail),
  // which stops the load without an error.

  // Says (in the log and a warning) how many links a file gave without a usable distance (#220)
  function reportDistances(file, noColumn, missing, bad, example) {
    const name = shownName(file);
    if (noColumn) {
      const text = `${name}: no distance column was chosen, so its ${intl.count(noColumn)} link${noColumn === 1 ? ' has' : 's have'} no distance and ${noColumn === 1 ? 'is' : 'are'} shown at any link threshold.`;
      message(' - ' + text);
      // A note beside the link threshold keeps this, which a toast did not (#426)
      MT.settings.set('unmeasured-note-dismissed', false);
    }
    const parts = [];
    if (missing) parts.push(`${intl.count(missing)} link${missing === 1 ? ' has' : 's have'} an empty distance`);
    if (bad) parts.push(`${intl.count(bad)} distance${bad === 1 ? ' is' : 's are'} not numbers (for example "${example}")`);
    if (!parts.length) return;
    message(` - ${name}: ${parts.join('; ')}. Such links are kept without a distance and are not shown by the link threshold.`);
    MT.toast.warning(`${name}: ${parts.join('; ')}. Such links are not shown by the link threshold; fix the values and load the file again.`);
  }

  // A file that cannot be read stops the load, with the reason (the dialog is not left up)
  function fail(file, kind, error) {
    if (error && error.cancelled) return; // the user cancelled; the cancel said so
    const reason = (error && error.message) || error;
    console.error(error);
    const text = `Could not read ${shownName(file)} as ${kind}: ${'' + reason}.`;
    message(text);
    MT.toast.error(text);
    clearTimeout(app.temp.messageTimeout);
    MT.progressDone();
    MT.hideModal('loading-information-modal');
    checkLaunch();
  }

  // Files are read in the order their kinds need (LOAD_ORDER in src/formats/index.js: newick,
  // matrix, link, node, fasta, then MEGA files), but where they disagree about a node, the
  // values of the file nearest the top of the list win

  // ctx is what the files of one load share: whether to check for repeats, what
  // was merged, dropped or overwritten without a word (#219), the IDs from node
  // and sequence files (taken) and from files of links (linked), and idOf.
  async function parseFile(file, ctx) {
    const start = Date.now();
    const origin = [file.name];
    const source = MT.session.addSource(file.name, app.session.files.indexOf(file));

    // An empty file is said to be, not loaded as nothing (#222)
    const contents = file.contents;
    if (contents == null || (typeof contents === 'string' ? contents.trim() === '' : contents.byteLength === 0)) {
      fail(file, (formatByName(file.format) || {}).label || 'a network file', 'the file is empty');
      return false;
    }

    if (file.format === 'mega') {
      // A MEGA file holds sequences or a distance matrix, which the FASTA and matrix paths
      // read once it is turned into their text (#303)
      // (The reader loads now, not with the page (Refs #421))
      let mega, parsed;
      try {
        mega = await formatByName('mega').load();
        parsed = mega.parse(contents);
      } catch (error) {
        fail(file, formatByName('mega').label, error);
        return false;
      }
      if (parsed.problem) {
        fail(file, mega.label, parsed.problem);
        return false;
      }
      if (parsed.kind === 'matrix') return parseMatrixFile(Object.assign({}, file, { contents: parsed.csv, format: 'matrix', extension: 'csv', delimiter: ',' }), ctx, origin, source);
      return parseFastaFile(Object.assign({}, file, { contents: mega.toFasta(parsed.sequences), format: 'fasta' }), ctx, origin, source, start);
    }
    if (file.format === 'fasta') return parseFastaFile(file, ctx, origin, source, start);
    if (file.format === 'link') return parseLinkFile(file, ctx, origin, source, start);
    if (file.format === 'node') return parseNodeFile(file, ctx, origin, source, start);
    if (file.format === 'matrix') return parseMatrixFile(file, ctx, origin, source);
    if (file.format === 'profile') return parseProfileFile(file, ctx, origin, source, start);
    if (isComposite(file.format)) return parseCompositeFile(file, ctx, origin, source, start);
    return parseNewickFile(file, ctx, origin, source, start);
  }

  // A file of a composite format holds several kinds of data (see src/formats/index.js): its
  // format reads it into parts, and each part is merged as a file of its kind would be, in the
  // load order. Every part is merged under the file's own source, so the file's place in the
  // list ranks all the values it gives (#308, #309, #310, #316).
  async function parseCompositeFile(file, ctx, origin, source, start) {
    const format = formatByName(file.format);
    message(`Parsing ${shownName(file)} as ${format.label}...`);
    let parts;
    try {
      const metric = get('default-distance-metric');
      // `run` lets a format do its parsing in a worker (VCF does, #306)
      // (A worker is sent the File the text was read from, while it is still the whole text (#482))
      const run = (script, text) => MT.runWorker(script, sourceFor(file, text), { name: 'The ' + format.label + ' parser' });
      // (readParts and the format's reader load now, not with the page (Refs #421))
      const { readParts } = await loadModule(import('../src/formats/composite.js'));
      parts = readParts(await format.parse(file.contents, { origin, metric, fileName: shownName(file), run, tree: file.tree }));
      // A format can suggest the distance metric that suits what it gives, if the user has not chosen one
      if (format.suggestedMetric && metric === 'tn93' && parts.sequences) {
        settings.set('default-distance-metric', format.suggestedMetric);
        message(` - ${shownName(file)}: distance metric set to ${format.suggestedMetric.toUpperCase()}, which suits ${format.label} files; change it in the settings if you prefer another.`);
      }
    } catch (error) {
      fail(file, format.label, error);
      return false;
    }
    parts.warnings.forEach(text => {
      message(` - ${shownName(file)}: ${text}`);
      MT.toast.warning(`${shownName(file)}: ${text}`);
    });
    // (The sequences are aligned and compared after the load, as a FASTA file's are)
    if (parts.sequences && parts.sequences.length || parts.nodes && parts.nodes.seq) app.session.meta.anySequences = true;
    // The parts as files of their kinds: text for the tree and matrix, rows for the others
    const as = changes => Object.assign({}, file, { extension: 'csv', delimiter: ',' }, changes);
    for (const kind of parts.kinds) {
      let done;
      if (kind === 'newick') done = await parseNewickFile(as({ contents: parts.tree, format: 'newick' }), ctx, origin, source, start);
      else if (kind === 'matrix') done = await parseMatrixFile(as({ contents: parts.matrix, format: 'matrix' }), ctx, origin, source);
      else if (kind === 'link') {
        done = await parseLinkFile(as({ format: 'link', field1: 'source', field2: 'target', field3: parts.links.distance ? 'distance' : 'None' }), ctx, origin, source, start, parts.links.rows);
      } else if (kind === 'node') {
        done = await parseNodeFile(as({ format: 'node', field1: '_id', field2: parts.nodes.seq ? 'seq' : 'None' }), ctx, origin, source, start, parts.nodes.rows);
      } else if (kind === 'profile') {
        done = mergeProfiles(file, ctx, origin, source, start, { loci: parts.profiles.loci, profiles: parts.profiles.rows });
      } else done = await parseFastaFile(file, ctx, origin, source, start, parts.sequences);
      if (!done) return false;
    }
    return true;
  }

  // An allele profile table (#305): read in a worker (a spreadsheet on the page), each row a
  // node, and its calls kept for the distances, computed once every file is read
  async function parseProfileFile(file, ctx, origin, source, start) {
    message(`Parsing ${shownName(file)} as Allele Profiles...`);
    const profileFormat = formatByName('profile');
    let parsed;
    try {
      parsed = isSheet(file.extension) ?
        await profileFormat.parse(file.contents, { field1: file.field1, origin, sheet: true, sheetName: file.sheet }) :
        await MT.runWorker('workers/parse-profiles.js', { text: sourceFor(file), delimiter: file.delimiter, idColumn: file.field1 }, { name: 'The allele profile parser' });
    } catch (error) {
      fail(file, profileFormat.label, error);
      return false;
    }
    if (!parsed.loci.length) {
      fail(file, profileFormat.label, 'no column holds allele calls');
      return false;
    }
    return mergeProfiles(file, ctx, origin, source, start, parsed);
  }

  // Merges allele profiles, { loci, profiles: [{ id, calls }], nodes?, fields? }, as nodes (with
  // their metadata, or else bare) and keeps the calls for the distances (#305). A composite
  // format's profiles part comes here too (see src/formats/index.js).
  function mergeProfiles(file, ctx, origin, source, start, parsed) {
    let nodes = parsed.nodes, fields = parsed.fields;
    if (!nodes) {
      // (idOf counts the blank and repeated IDs)
      const seen = new Set();
      nodes = [];
      parsed.profiles.forEach(p => {
        const id = ctx.idOf(p.id, seen);
        if (id !== null) nodes.push({ _id: id, origin });
      });
      fields = [];
      seen.forEach(id => ctx.taken.add(id));
    } else {
      nodes.forEach(node => { node.origin = origin; });
      tallyIds(ctx, parsed);
    }
    MT.addNodeField(...fields);
    const added = MT.session.addNodes(nodes, source);
    ctx.profiles.push({ loci: parsed.loci, profiles: parsed.profiles });
    MT.time('Allele Profile Parse', start);
    message(` - Parsed ${added} New, ${nodes.length} Total Nodes from ${intl.count(parsed.profiles.length)} allele profiles over ${intl.count(parsed.loci.length)} loci.`);
    return true;
  }

  // The links between the loaded allele profiles (#305). Several files' profiles are compared
  // over every locus any of them names; where two give the same isolate, the first read wins.
  async function computeProfiles(ctx) {
    if (!ctx.profiles.length) return;
    const loci = [], at = new Map();
    ctx.profiles.forEach(p => p.loci.forEach(name => { if (!at.has(name)) { at.set(name, loci.length); loci.push(name); } }));
    const rows = [], seen = new Set();
    ctx.profiles.forEach(p => {
      const columns = p.loci.map(name => at.get(name));
      p.profiles.forEach(({ id, calls }) => {
        const key = MT.cleanID(id);
        if (key === '' || seen.has(key)) return;
        seen.add(key);
        const aligned = new Array(loci.length).fill('');
        columns.forEach((c, k) => { aligned[c] = calls[k]; });
        rows.push({ id: key, calls: aligned });
      });
    });
    message('Comparing Allele Profiles...');
    step = 'comparing the allele profiles';
    const { encodeProfiles } = await loadModule(import('../src/alleles.js'));
    const profile = encodeProfiles(rows, loci.length);
    const ids = rows.map(r => r.id);
    const k = await MT.computeProfileLinks(ids, profile);
    const metric = MT.metricsFrom('profiles')[0], threshold = parseFloat(get('link-threshold'));
    let within = 0;
    if (metric === get('link-sort-variable')) app.session.data.graph.forEachValue(metric, v => { if (v <= threshold) within++; });
    message(` - Compared ${intl.count(rows.length)} allele profiles over ${intl.count(loci.length)} loci: ${intl.count(k)} distances` +
      (metric === get('link-sort-variable') ? `; ${intl.count(within)} links are within the link threshold (${threshold}).` : '.'));
  }

  // The parsers below read a file with its format module (src/formats), which gives
  // plain data, and merge what it gives into the session: the side effects, and the
  // messages, are here (#337).

  // A file's repeated and blank IDs are counted for the report, and the IDs it gave
  // are those the links are checked against (#219)
  function tallyIds(ctx, parsed) {
    ctx.report.duplicates += parsed.duplicates;
    ctx.report.blanks += parsed.blanks;
    parsed.ids.forEach(id => ctx.taken.add(id));
  }

  // `records` are the sequences when a composite file's format has read them already
  async function parseFastaFile(file, ctx, origin, source, start, records) {
    if (!records) message(`Parsing ${shownName(file)} as FASTA...`);
    let newNodes = 0;
    try {
      // The sequences are read in a worker; what to make of them is the format's
      // (A PHYLIP alignment is turned into FASTA text first (#304))
      const text = typeof file.contents === 'string' ? asFasta(file.contents) : file.contents;
      // (The worker reads the File the text came from, unless it was PHYLIP (#482))
      const sequences = records || await MT.parseFASTA(sourceFor(file, text));
      const parsed = formatByName('fasta').parse(text, { sequences, origin });
      if (parsed.problem) {
        fail(file, 'FASTA', parsed.problem);
        return false;
      }
      MT.addNodeField(...parsed.fields);
      newNodes += MT.session.addNodes(parsed.nodes, source);
      tallyIds(ctx, parsed);
      MT.time('FASTA Merge', start);
      message(` - Parsed ${newNodes} New, ${parsed.total} Total Nodes from ${records ? 'its sequences' : 'FASTA'}.`);
      return true;
    } catch (error) {
      fail(file, 'FASTA', error);
      return false;
    }
  }

  // `rows` are the links when a composite file's format has read them already
  async function parseLinkFile(file, ctx, origin, source, start, rows) {
    if (!rows) message(`Parsing ${shownName(file)} as Link List...`);
    const metric = get('default-distance-metric');
    MT.session.addLinkField(metric);
    const sheet = file.extension === 'xls' || file.extension === 'xlsx';
    const options = { field1: file.field1, field2: file.field2, field3: file.field3, metric, origin, delimiter: file.delimiter, sheet, sheetName: file.sheet };
    const linkFormat = formatByName('link');

    const mergeLinks = parsed => {
      let l = 0;
      MT.session.addLinkField(...parsed.fields);
      ctx.report.blanks += parsed.blanks;
      parsed.links.forEach(link => {
        const { source, target } = link;
        const added = MT.addLink(link, ctx.check);
        l += added;
        if (!added) ctx.report[source === target ? 'selfLinks' : 'repeatedLinks']++;
        ctx.linked.add(source).add(target);
      });
      return l;
    };
    const mergeNodes = parsed => MT.session.addNodes(parsed.nodes, source);

    if (sheet || rows) {
      const parsed = linkFormat.parse(file.contents, rows ? Object.assign(options, { rows }) : options);
      const what = rows ? 'its links' : 'Link Excel Table';
      const l = mergeLinks(parsed);
      message(` - Parsed ${l} New, ${parsed.total} Total Links from ${what}.`);
      reportDistances(file, parsed.noColumn, parsed.missing, parsed.bad, parsed.badExample);
      const n = mergeNodes(parsed);
      MT.time(rows ? 'Link Parse' : 'Link Excel Parse', start);
      message(` - Parsed ${n} New, ${parsed.nodes.length} Total Nodes from ${what}.`);
      return true;
    }

    try {
      // The text is parsed in a worker, so a large list does not freeze the page
      // (It is sent the File the text was read from, which costs the page nothing (#482))
      const results = await MT.runWorker('workers/parse-links.js', { text: sourceFor(file), delimiter: file.delimiter, field1: file.field1, field2: file.field2 }, { name: 'The link list parser' });
      const parsed = linkFormat.parse(file.contents, Object.assign(options, { rows: results.rows, fields: results.fields }));
      const l = mergeLinks(parsed);
      message(` - Parsed ${l} New, ${parsed.total} Total Links from Link CSV.`);
      reportDistances(file, parsed.noColumn, parsed.missing, parsed.bad, parsed.badExample);
      const newNodes = mergeNodes(parsed);
      MT.time('Link CSV Parse', start);
      message(` - Parsed ${newNodes} New, ${parsed.nodes.length} Total Nodes from Link CSV.`);
      return true;
    } catch (error) {
      fail(file, 'a link list', error);
      return false;
    }
  }

  // `rows` are the nodes when a composite file's format has read them already
  async function parseNodeFile(file, ctx, origin, source, start, rows) {
    if (!rows) message(`Parsing ${shownName(file)} as Node List...`);
    const sheet = file.extension === 'xls' || file.extension === 'xlsx';
    const parsed = formatByName('node').parse(file.contents, { field1: file.field1, field2: file.field2, delimiter: file.delimiter, origin, sheet, sheetName: file.sheet, rows });
    // A CSV used to be read through a promise, so the other files' parsers got to
    // start before this one went on; their messages stay in the order of the list
    if (!sheet && !rows) await null;
    let m = 0;
    // (The columns chosen as the ID and sequence are not among the fields)
    MT.addNodeField(...parsed.fields);
    m += MT.session.addNodes(parsed.nodes, source);
    tallyIds(ctx, parsed);
    MT.time(sheet ? 'Node Excel Parse' : 'Node CSV Parse', start);
    message(` - Parsed ${m} New, ${parsed.total} Total Nodes from ${rows ? 'its nodes' : 'Node ' + (sheet ? 'Excel Table' : 'CSV')}.`);
    return true;
  }

  async function parseMatrixFile(file, ctx, origin, source) {
    message(`Parsing ${shownName(file)} as Distance Matrix...`);

    // Excel sheets are read as CSV text by the same parser as CSV files, which
    // finds the shape (square, or either triangle) from the first row
    let matrixFile = file, nodeOrigin;
    if (file.extension === 'xls' || file.extension === 'xlsx') {
      try {
        matrixFile = Object.assign({}, file, { contents: formatByName('matrix').toText(file.contents, file.sheet) });
        nodeOrigin = origin;
      } catch (error) {
        fail(file, 'a distance matrix', error);
        return false;
      }
    }
    // A PHYLIP matrix is turned into the CSV text the parser reads (#304)
    if (typeof file.contents === 'string') {
      try {
        const csv = asMatrixCsv(file.contents);
        if (csv !== file.contents) matrixFile = Object.assign({}, file, { contents: csv });
      } catch (error) {
        fail(file, 'a PHYLIP distance matrix', error);
        return false;
      }
    }
    let o;
    try {
      o = await MT.parseCSVMatrix(matrixFile, source, nodeOrigin);
    } catch (error) { // (only the parse is caught: a throw below fails the whole load)
      fail(file, 'a distance matrix', error);
      return false;
    }
    o.ids.forEach(id => ctx.linked.add(MT.cleanID(id)));
    message(` - Parsed ${o.nn} New, ${o.tn} Total Nodes from Distance Matrix.`);
    message(` - Parsed ${o.nl} New, ${o.tl} Total Links from Distance Matrix.`);
    if (o.unparseable) {
      const text = `${shownName(file)}: ${intl.count(o.unparseable)} matrix cell${o.unparseable === 1 ? ' is' : 's are'} not numbers (for example "${o.example}") and ${o.unparseable === 1 ? 'was' : 'were'} skipped.`;
      message(' - ' + text);
      MT.toast.warning(text);
    }
    if (o.asymmetric) {
      const x = o.asymmetricExample;
      const text = `${shownName(file)}: ${intl.count(o.asymmetric)} pair${o.asymmetric === 1 ? ' is' : 's are'} given two different distances, one for each direction (for example "${x.source}" and "${x.target}": ${x.first} and ${x.second}). The smaller distance was used.`;
      message(' - ' + text);
      MT.toast.warning(text);
    }
    return true;
  }

  // (A tree is parsed in place, so this is async only to match the others)
  async function parseNewickFile(file, ctx, origin, source, start) {
    const metric = get('default-distance-metric');
    MT.session.addLinkField(metric);
    let newLinks = 0;
    let newNodes = 0;
    await MT.loadLibrary('tree'); // patristic, which parsing a Newick tree needs, comes with it (#324)
    let parsed;
    try {
      parsed = formatByName('newick').parse(file.contents, { origin, metric });
    } catch (error) {
      fail(file, 'a Newick tree', error);
      return false;
    }
    parsed.warnings.forEach(text => {
      message(` - ${shownName(file)}: ${text}`);
      MT.toast.warning(`${shownName(file)}: ${text}`);
    });
    app.temp.tree = parsed.tree;
    // Each node is added before its links, as the pairs are met
    parsed.nodes.forEach((node, i) => {
      // The node's provenance is the tree file, not its label: a label there made
      // a tree loaded with a FASTA fail on their shared IDs
      newNodes += MT.addNode(node, ctx.check, source);
      for (const link of parsed.linksOf(i)) newLinks += MT.addLink(link, ctx.check);
    });
    MT.time('Newick Tree Parse', start);
    message(` - Parsed ${newNodes} New, ${parsed.labels.length} Total Nodes from Newick Tree.`);
    message(` - Parsed ${newLinks} New, ${parsed.linkCount} Total Links from Newick Tree.`);
    parsed.labels.forEach(id => ctx.linked.add(MT.cleanID(id)));
    return true;
  }

  async function load() {
    step = 'reading the files';
    MT.progress('Reading the files');
    app.temp.messageTimeout = setTimeout(() => {
      MT.toast.info('Still working. Large sets of sequences can take several minutes to align and compare. Cancel in the loading dialog stops the work and keeps your files listed.', 15);
    }, STILL_WORKING_MS);

    // A large file's text, let go after the last launch, is read again from its File (#502)
    await restoreTexts(app.session.files);
    const files = app.session.files.slice().sort((a, b) => loadRank(a.format) - loadRank(b.format));
    MT.session.resetSources();

    app.session.meta.anySequences = app.session.files.some(file => (file.format === "fasta") || (file.format === "mega" && !/datatype\s*=\s*distance/i.test(file.contents)) || (file.format === "node" && file.field2 !== "None"));

    const report = { duplicates: 0, blanks: 0, selfLinks: 0, repeatedLinks: 0 };
    const ctx = {
      check: app.session.files.length > 1,
      // Allele profiles read, compared once every file is (#305)
      profiles: [],
      report,
      taken: new Set(), linked: new Set(),
      // A node's ID as it is kept; a repeat within its file is counted, and a blank one is not a node
      idOf: (value, seen) => {
        const id = MT.cleanID(value);
        if (id === '') { report.blanks++; return null; }
        if (seen.has(id)) report.duplicates++;
        seen.add(id);
        return id;
      }
    };

    // Parsers finish in any order (FASTA and matrix parsing is asynchronous), so
    // processing waits for every file, not for the last one in the list (#212).
    // Each parser runs up to its first wait before the next one starts, which
    // keeps the files' messages in the order of the list. A parser that throws
    // fails the load only once the others have settled, so none of them is still
    // merging into the session after the user is told the load failed (#240).
    const settled = await Promise.allSettled(files.map(file => parseFile(file, ctx)));
    const thrown = settled.find(result => result.status === 'rejected');
    if (thrown) throw thrown.reason;
    if (settled.some(result => result.status === 'fulfilled' && result.value === false)) return; // a file failed and said so
    if (MT.workCancelled()) throw Object.assign(new Error('it was cancelled'), { cancelled: true });
    reportMerges(ctx);
    return processSequences(ctx);
  }

  // Merged, dropped and overwritten rows are said, not silent (#219)
  function reportMerges({ report, taken, linked }) {
    const unmatched = taken.size ? Array.from(linked).filter(id => !taken.has(id)).length : 0;
    const plural = (n, one, many) => intl.count(n) + ' ' + (n === 1 ? one : many);
    const notes = [];
    if (report.duplicates) notes.push(`${plural(report.duplicates, 'repeated ID was', 'repeated IDs were')} merged into the node with the same ID (the first row's values are kept, and later rows fill in its blanks)`);
    if (report.blanks) notes.push(`${plural(report.blanks, 'row with a blank ID was', 'rows with a blank ID were')} skipped`);
    if (report.selfLinks) notes.push(`${plural(report.selfLinks, 'link from a node to itself was', 'links from a node to itself were')} dropped`);
    if (report.repeatedLinks) notes.push(`${plural(report.repeatedLinks, 'link repeated', 'links repeated')} a pair of nodes already linked (in either direction), so overwrote its values`);
    if (unmatched) notes.push(`${plural(unmatched, 'node in the links is', 'nodes in the links are')} not in the node or sequence files`);
    notes.forEach(note => message(' - ' + note[0].toUpperCase() + note.slice(1) + '.'));
    if (notes.length) MT.toast.warning(notes.map(note => note[0].toUpperCase() + note.slice(1)).join('. ') + '. See the loading log for details.', 15);
  }

  // Sets the reference the sequences are aligned to, from the chosen source
  async function chooseReference(subset) {
    const source = referenceSource();
    if (source === 'consensus') {
      message('Building a consensus reference from the sequences...');
      step = 'building the consensus reference';
      MT.progress('Building a consensus reference');
      MT.session.setReference(await MT.consensusReference(subset, alignerScoring()));
    } else if (source === 'first') {
      MT.session.setReference(subset.length ? subset[0].seq : '');
    }
    if (!app.session.data.reference) {
      throw new Error(source === 'file' ?
        'no reference sequence was loaded: load one from a FASTA file, or use the consensus or the first sequence as the reference' :
        'no reference sequence could be made from the sequences');
    }
  }

  async function processSequences(ctx) {
    if (!app.session.data.nodes.length) throw new Error('no nodes were found in the files (are they empty, or the wrong kind of file?)');
    if (!ctx.profiles.length && app.session.meta.anySequences && MT.metricSource(get('default-distance-metric')) === 'profiles') {
      throw new Error('the distance metric is computed from allele profiles, and no allele profile table was loaded: choose a sequence metric in the Files settings, or add the profiles');
    }
    // Where files disagree about nodes, say so (the top file's values are used)
    const differ = Array.from(MT.nodeConflicts().values()).reduce((n, ids) => n + ids.length, 0);
    if (differ) message(` - ${intl.count(differ)} node value${differ === 1 ? '' : 's'} differ between files; the top file's are used.`);
    if (!app.session.meta.anySequences) {
      await computeProfiles(ctx);
      await checkLinkCount();
      return MT.runHamsters();
    }
    MT.addNodeField('seq');
    const nodes = app.session.data.nodes;
    // A sequence of nothing but gaps is no sequence: it is what a node without one is given below,
    // so a node table exported with those gaps reads back as it went out, rather than as a node
    // whose every distance is unknown (#180)
    for (const d of nodes) if (d.seq && !/[^-]/.test(d.seq)) d.seq = '';
    const subset = nodes.filter(d => d.seq);
    const align = get('align-sw');
    if (align) await chooseReference(subset);
    // Nodes without a sequence get only gaps, as long as the aligned
    // sequences (the reference) or, unaligned, the longest sequence
    let width = 0;
    if (align) width = app.session.data.reference.length;
    else for (const d of subset) if (d.seq.length > width) width = d.seq.length;
    const gapString = '-'.repeat(width);
    for (const d of nodes) if (!d.seq) d.seq = gapString;
    if (align){
      message('Aligning Sequences...');
      step = 'aligning the sequences';
      const fit = await MT.alignSequences(subset, app.session.data.reference, alignerScoring());
      reportLengths(MT.lengthWarnings(fit));
    } else {
      reportLengths(MT.lengthWarnings(null, subset.map(d => d.seq.length)));
    }
    // Nodes without a sequence hold only gaps; they are left out of the consensus
    step = 'computing the consensus sequence';
    MT.progress('Computing the consensus sequence');
    MT.session.setConsensus(await MT.computeConsensus(subset));
    await MT.computeConsensusDistances();
    subset.sort((a, b) => a['_diff'] - b['_diff']);
    if(get('ambiguity-resolution-strategy')){
      await MT.computeAmbiguityCounts();
    }
    const blank = MT.uninformativeSequences(subset, get('ambiguity-resolution-strategy'));
    if (blank.length) {
      const text = `${intl.count(blank.length)} sequence${blank.length === 1 ? ' has' : 's have'} fewer than ${MT.minUnambiguousFraction * 100}% unambiguous sites (for example "${blank[0]}"). With resolve ambiguity, ${blank.length === 1 ? 'it is' : 'they are'} close to every sequence and may join every cluster. Remove ${blank.length === 1 ? 'it' : 'them'} or choose another ambiguity strategy.`;
      message(' - ' + text);
      MT.toast.warning(text, 15);
    }
    message('Computing Links based on Genomic Proximity...');
    step = 'computing the links';
    MT.progress('Computing distances');
    const k = await MT.computeLinks(subset);
    // Every pair has a distance; the network shows those within the threshold
    const threshold = parseFloat(get('link-threshold'));
    let within = 0;
    app.session.data.graph.forEachValue(get('default-distance-metric'), v => { if (v <= threshold) within++; });
    message(` - Computed ${intl.count(k)} distances between sequences; ${intl.count(within)} links are within the link threshold (${threshold}).`);
    const also = MT.computedMetrics().slice(1);
    if (also.length) message(` - Also computed ${also.map(m => MT.distanceMetrics[m].label).join(', ')}, to filter links on in Settings.`);
    // (After the sequences', so that profiles of other nodes are kept as links beside them)
    await computeProfiles(ctx);
    await checkLinkCount();
    step = 'drawing the network';
    MT.progress('Drawing the network');
    return MT.runHamsters();
  }

  // Too many links to draw quickly: drawing a million froze the page for
  // 18 seconds with no way out (#423). The distances are known by now, so the
  // links within the threshold are counted before anything is drawn, and above
  // the limit (link-draw-limit) the loading dialog asks whether to lower the
  // threshold (to one it suggests, which draws no more than the limit) or to
  // draw them all. Its Cancel stops the load as at any other step.
  async function checkLinkCount() {
    const limit = get('link-draw-limit');
    // Pruned links (nearest neighbours, a spanning tree) are few whatever the threshold
    if (!(limit > 0) || get('link-prune') !== 'none') return;
    const g = app.session.data.graph, field = get('link-sort-variable');
    const threshold = parseFloat(get('link-threshold'));
    // As the network will count them (finishUp recomputes this list)
    const shown = g.computeVisible(field, threshold, false, () => true).length;
    if (shown <= limit) return;
    // The distances within the threshold, sorted, to suggest a threshold and to
    // count the links at another. Dense storage holds Float32 distances and
    // compares them with the threshold rounded to Float32, so these do too.
    const rounding = g.denseValues(field) ? Math.fround : x => x;
    const t = rounding(threshold);
    let values = new Float64Array(shown), k = 0;
    g.forEachValue(field, v => {
      if (typeof v !== 'number') v = parseFloat(v); // XLSX link files give strings
      if (v <= t && k < values.length) values[k++] = v;
    });
    values = values.subarray(0, k).sort();
    // Links from files with no distance column show at any threshold
    const always = shown - k;
    const suggested = suggestThreshold(values, limit, always);
    const linksAt = x => always + countAtMost(values, rounding(x));
    message(` - ${intl.count(shown)} links are within the link threshold, more than the ${intl.count(limit)} that draw quickly.`);

    /** @returns {any} */
    const byId = id => document.getElementById(id);
    const box = byId('too-many-links'), input = byId('too-many-links-threshold'), count = byId('too-many-links-count');
    const lower = byId('too-many-links-lower'), all = byId('too-many-links-all'), cancel = byId('loading-cancel');
    byId('too-many-links-text').textContent = `${linkCountText(shown)} links are within the link threshold (${threshold}). ` +
      'Drawing that many can freeze the page for a while. Lower the threshold, or draw them all anyway?';
    input.value = String(suggested ?? threshold);
    const showCount = () => {
      const x = parseFloat(input.value);
      lower.disabled = !(x >= 0);
      count.textContent = !(x >= 0) ? 'Enter a threshold of 0 or more.' :
        x > threshold ? `More than ${linkCountText(shown)} links at this threshold.` :
          `${linkCountText(linksAt(x))} links at this threshold.`;
    };
    showCount();
    const progress = byId('loading-progress');
    progress.hidden = true;
    [box, lower, all].forEach(el => { el.hidden = false; });
    lower.focus();

    // (Cancel's own handler, set up above, has dropped the load by the time this hears it)
    const listening = new AbortController(), signal = listening.signal;
    const choice = await new Promise(resolve => {
      lower.addEventListener('click', () => resolve('lower'), { signal });
      all.addEventListener('click', () => resolve('all'), { signal });
      cancel.addEventListener('click', () => resolve('cancel'), { signal });
      input.addEventListener('input', showCount, { signal });
      input.addEventListener('keydown', event => { if (event.key === 'Enter' && !lower.disabled) resolve('lower'); }, { signal });
    });
    listening.abort();
    [box, lower, all].forEach(el => { el.hidden = true; });
    if (choice === 'cancel' || MT.workCancelled()) throw Object.assign(new Error('it was cancelled'), { cancelled: true });
    if (choice === 'all') {
      message(` - Drawing all ${intl.count(shown)} links, as asked.`);
      return;
    }
    const chosen = parseFloat(input.value);
    settings.set('link-threshold', chosen);
    message(` - Lowered the link threshold to ${chosen}, which shows ${intl.count(linksAt(chosen))} links.`);
    // The new threshold is applied a frame later (MT.updateNetwork); that is let
    // happen before the network is put together, rather than during it
    await new Promise(resolve => setTimeout(resolve, 150));
  }

  // Other metrics to compute too: any but the distance metric
  const alsoMenu = MT.multiSelect($('#distance-metrics-also'));
  const showAlso = () => {
    const metric = get('default-distance-metric');
    const chosen = (get('distance-metrics-also') || []).filter(m => m !== metric && Object.hasOwn(MT.distanceMetrics, m));
    alsoMenu.clear(true);
    alsoMenu.clearOptions();
    alsoMenu.addOptions(Array.from($('#default-distance-metric').options)
      .filter(o => o.value !== metric)
      .map(o => ({ value: o.value, text: o.text })));
    alsoMenu.setValue(chosen, true);
    // (Rebuilding a focused menu opens it)
    alsoMenu.close();
  };
  alsoMenu.on('change', () => {
    const chosen = alsoMenu.getValue();
    settings.set('distance-metrics-also', chosen);
    db.setItem('distance-metrics-also', chosen);
  });

  // The metric menu shows short names; its tooltip, the chosen one's full name
  const metricMenu = $('#default-distance-metric');
  const showMetricName = () => {
    const option = metricMenu.selectedOptions[0];
    metricMenu.title = option ? option.title || option.text : '';
    // Visible help, not only the tooltip (#272)
    // Own properties only: a session can name any metric, and "constructor" is not one (#386)
    const metricName = get('default-distance-metric');
    const help = Object.hasOwn(MT.metricHelp, metricName) ? MT.metricHelp[metricName] : null;
    $('#distance-metric-help').textContent = help ? help[0] : '';
    $('#default-distance-threshold-unit').textContent = help ? 'In ' + help[1] + '. Same setting as Link Threshold in Settings.' : '';
  };
  const AMBIGUITY_HELP = {
    AVERAGE: 'Ambiguous bases (N, R, Y...) count as the average over every base they could be.',
    RESOLVE: 'Ambiguous bases are taken as whichever base they could be that matches the other sequence.',
    SKIP: 'Sites with an ambiguous base are left out of the comparison.',
    GAPMM: 'Like Average, but a gap facing a base counts as an N, so mostly as a mismatch (the original MicrobeTrace way).',
    'HIVTRACE-G': 'As HIV-TRACE does: resolve ambiguities, unless too many sites in a pair are ambiguous (see Ambiguity Threshold), then average.'
  };
  const showAmbiguityHelp = () => { $('#ambiguity-help').textContent = AMBIGUITY_HELP[get('ambiguity-resolution-strategy')] || ''; };

  MT.paneToggle($('.settings-toggle'), pane, false, { push: [$('.file-panel'), $('.file-footer')] });
  const stop = [
    MTBind(pane, settings),
    MTBind(modal, settings),
    settings.subscribe('default-distance-metric', metric => {
      db.setItem('default-distance-metric', metric);
      // Links are filtered on the distance metric's values
      settings.set('link-sort-variable', metric);
      applyMetric(true);
      showMetricName();
      showAlso();
    }),
    settings.subscribe('ambiguity-resolution-strategy', () => {
      showAmbiguityHelp();
      showAmbiguityRows();
    }),
    settings.subscribe('default-view', view => {
      db.setItem('default-view', view);
      setDefaultView(view);
    }),
    settings.subscribe('align-sw', () => {
      settings.set('align-none', !get('align-sw'));
      showAlignmentRows();
      preview.replaceChildren();
    })
  ];
  applyMetric(false);
  showMetricName();
  showAmbiguityHelp();
  showAlso();
  showAmbiguityRows();
  showAlignmentRows();
  db.getItem('default-distance-metric').then(cached => {
    if (cached && Object.hasOwn(MT.distanceMetrics, cached)) settings.set('default-distance-metric', cached);
  });
  db.getItem('distance-metrics-also').then(cached => {
    if (!Array.isArray(cached)) return;
    settings.set('distance-metrics-also', cached.filter(m => Object.hasOwn(MT.distanceMetrics, m)));
    showAlso();
  });
  db.getItem('default-view').then(cached => {
    const view = MT.viewName(cached || get('default-view'));
    settings.set('default-view', view);
    setDefaultView(view);
  });

  // Closing the view lets go of its observer (#418). The "still working" note
  // belongs to a load, which ends before Files closes; one left set would
  // otherwise pop up after the view is gone.
  stop.push(() => MT.sortable(table, 'destroy'), () => alsoMenu.destroy(), () => rowWatcher.disconnect(),
    () => clearTimeout(app.temp.messageTimeout));

  // A programmatic way to do what the view does, for scripts and agents (see
  // src/webmcp/session/). It goes with the view.
  const named = name => app.session.files.find(f => f.name === name);
  const describe = file => {
    const row = rowOf.get(file);
    const problem = row && problems.has(row) ? problems.get(row)() : '';
    return {
      name: file.name,
      extension: file.extension,
      format: file.format,
      field1: file.field1, field2: file.field2, field3: file.field3,
      headers: (headersOf.get(file) || []).slice(),
      // A workbook's sheet, and the sheets it can be changed to (#307)
      sheet: file.sheet,
      sheets: row ? Array.from(row.querySelectorAll('.file-sheet-select option'), o => o.value) : [],
      // A file of several trees: how many, the one read (numbered from 1) and the first and last
      // few by number and name (#316, #310)
      ...(treesFor.get(file) ? {
        treeCount: treesFor.get(file).count,
        tree: (Number.isInteger(file.tree) ? file.tree : 0) + 1,
        trees: treesFor.get(file).shown.map(t => ({ number: t.index + 1, name: t.name }))
      } : {}),
      problem: problem || null
    };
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
      row.querySelector('a[title="Remove this file"]').click();
      return true;
    },
    // Changes how a pending file is read: {sheet, format, field1, field2, field3}. A new
    // sheet is chosen first, since it reads the file again (#307).
    update(name, changes) {
      const file = named(name);
      let row = file && rowOf.get(file);
      if (!row) return null;
      const sheetSelect = row.querySelector('.file-sheet-select');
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
          radio.checked = true;
          radio.dispatchEvent(new Event('change', { bubbles: true }));
        }
      }
      const selects = row.querySelectorAll('.file-field select');
      [changes.field1, changes.field2, changes.field3].forEach((value, i) => {
        if (value === undefined) return;
        selects[i].value = value;
        selects[i].dispatchEvent(new Event('change', { bubbles: true }));
      });
      return describe(file);
    },
    // Puts the named files first, in this order (the others follow, as they were)
    reorder(names) {
      const listed = names.map(named).filter(Boolean);
      const order = listed.concat(app.session.files.filter(f => !listed.includes(f)));
      order.forEach(f => { const row = rowOf.get(f); if (row) table.append(row); });
      MT.sortable(table, 'reload');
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
    // files if there are many), replacing those generated before; throws a
    // count the button refuses. data ({ demographics, places, dates }) is what to
    // make up with them, as the button's checkboxes say when not given (#513).
    // Resolves the files' descriptions.
    async generate(count, data) {
      const error = generateCountError(count);
      if (error) throw new Error(error);
      const files = await generatedFiles(count, data ? { ...generatedData(), ...data } : generatedData());
      const contents = await Promise.all(files.map(f => f.blob.text()));
      app.session.files.filter(f => isGenerated(f.rawName || f.name)).forEach(f => api.remove(f.name));
      return files.map((f, i) => api.add({ name: f.name, extension: 'csv', contents: contents[i] }));
    },
    // The audit's findings for [{id, seq}], given {empty, gaps, RNA, 'amino-acids', CIGAR, malformed} (each on unless false)
    auditSequences: (data, checks) => auditSequences(data, name => checks[name] !== false),
    readFastas,
    // The alignment scores {match, mismatch, gapOpen, gapExtend, band}, after setting any given (band null: no band)
    aligner(values) {
      Object.keys(alignerInputs).forEach(k => { if (values && values[k] !== undefined) $(alignerInputs[k]).value = values[k]; });
      // A blank band is NaN, which JSON (the agent's answer) would turn into null anyway
      const costs = alignerCosts();
      if (!Number.isFinite(costs.band)) costs.band = null;
      return costs;
    },
    // Redraws the controls that follow other settings, after those were set
    refresh() {
      showMetricName();
      showAmbiguityHelp();
      showAlso();
      showAmbiguityRows();
      showAlignmentRows();
      $$('input[name="reference-source"]').forEach(input => {
        input.checked = input.value === referenceSource();
        input.closest('.btn').classList.toggle('active', input.checked);
      });
    }
  };
  MT.filesView = api;
  return {
    destroy: () => {
      if (MT.filesView === api) MT.filesView = undefined;
      stop.forEach(fn => fn());
    }
  };
}
