// @ts-check
// The Files view, loaded as an ES module by src/views.js (#339). MT, the session and temp come
// from the ctx that mount is given (called `app` here, because the load code has its own
// `ctx`); library globals (XLSX, Papa) stay globals. The xlsx bundle is not a static `libraries`
// export: whether it is needed depends on the session's files, so VIEW_LIBRARIES.files in
// views.js stays a function (#339).
//
// Each feature is a module in components/files/ (#614, #667): reading an added file
// (read-file.js), its row (file-row.js, sheets.js, trees.js), the rows' order (order.js), the
// sequence controls (sequence-controls.js, preview.js, audit.js), the loading settings
// (load-settings.js), generating sequences (generate.js), the data check (data-check.js), the
// load (launch.js, load.js, parsers.js, load-log.js) and the scripting API (api.js). What is
// left here is the list of files: its rows, and whether they can be launched.

import { formatByName as formatDescriptor, guessByName } from '../src/formats/index.js';
import { isSheet, sheetChoices, readWorkbook } from '../src/formats/shared.js';
import { isBytes } from '../src/file-bytes.js';
import { sourceFor } from '../src/file-source.js';
import { createGenerator } from './files/generate.js';
import { createLoadLog } from './files/load-log.js';
import { createLoader } from './files/load.js';
import { createParsers } from './files/parsers.js';
import { fileRowMarkup, fillPreview, showDetected, matchHeaders, fileProblem } from './files/file-row.js';
import { createFileReader, isSession } from './files/read-file.js';
import { createTrees } from './files/trees.js';
import { createSheets, workbookColumns, textColumns } from './files/sheets.js';
import { createOrder } from './files/order.js';
import { createSequenceControls } from './files/sequence-controls.js';
import { createLoadSettings } from './files/load-settings.js';
import { bindLaunch } from './files/launch.js';
import { createFilesApi } from './files/api.js';

// The format modules' shapes differ (some load a reader, some convert to text), so a format is
// treated as dynamic here (#433).
/** @param {string} name @returns {any} */
const formatByName = name => formatDescriptor(name);

export function mount(root, app) {
  const { MT, settings } = app;

  /** @returns {any} */
  const $ = selector => root.querySelector(selector);
  const $$ = selector => Array.from(root.querySelectorAll(selector));
  const get = key => settings.get(key);
  const pane = $('.left-pane');
  const panel = $('.file-panel');
  const table = $('#file-table');
  const launchButton = $('#launch');
  const number = selector => parseFloat($(selector).value);
  const show = (elements, visible) => [].concat(elements).forEach(el => { el.hidden = !visible; });

  const dropZone = $('.drop-zone-group');
  $('.demo-button').addEventListener('click', () => MT.loadDemo());
  MT.updateDemoButtons();

  const fileOf = new WeakMap();
  const rowOf = new WeakMap(); // a file's row, and the columns it has
  const headersOf = new WeakMap();
  const treesFor = new WeakMap();
  const order = createOrder({ app, MT, table, $, $$, fileOf });
  const { showOrderHint } = order;

  const ready = () => {
    dropZone.hidden = true;
    checkLaunch();
  };

  // Launch waits until every file can be read as what it's marked: each row
  // that can't says why
  const problems = new WeakMap();
  // What looks wrong in the files, said before Launch but never in its way (#582, #624). Its
  // module (and the readers it uses) loads once there are files to check, so neither the app
  // shell nor a first visit with no files fetches it.
  let launchable = false, closed = false;
  /** @type {any} */
  let dataCheck = null;
  /** @type {Promise<void> | null} */
  let dataCheckReady = null;
  const loadDataCheck = () => dataCheckReady || (dataCheckReady = import('./files/data-check.js').then(({ createDataCheck }) => {
    if (closed) return;
    dataCheck = createDataCheck({ app, MT, settings, section: $('.data-check') });
    dataCheck.schedule(launchable);
  }));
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
    launchable = !blocked;
    if (dataCheck) dataCheck.schedule(launchable);
    else if (launchable) loadDataCheck();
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

  // Session files replace the current session, so adding one asks first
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

  const { processFile, guessOf } = createFileReader({ app, MT, added: async file => {
    await readyTrees(file);
    addToTable(file);
  } });
  const { treesOf, readyTrees, listTreesLater, showTrees } = createTrees({ guessOf, rowOf, treesFor, redraw: addToTable });
  const { showSheets } = createSheets({ MT, rowOf, redraw: addToTable });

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
        workbook = readWorkbook(file.contents, file.rawName || file.name);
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
      addRow(file, kind, workbookColumns(workbook, file.sheet), detected, { replacing, sheets, trees });
    } else {
      textColumns(file, headers => addRow(file, kind, headers, detected, { replacing, trees }));
    }
  }

  let rowCount = 0;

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
        matchHeaders(MT, file, selects, headers, type);
      }
      update();
    }

    // What keeps this file from being read as what it's marked, if anything
    problems.set(row, () => fileProblem(file, headers, kindOf(), selects[0].value, selects[1].value));
    if (replacing && replacing.isConnected) replacing.replaceWith(row); else table.append(row);
    fileOf.set(row, file);
    showOrderHint();
    matchHeaders(MT, file, selects, headers, kind);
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

  // The sequence controls and the loading settings -----------------------------

  const sequences = createSequenceControls({ app, MT, settings, $, $$, show });
  const { referenceSource, alignerScoring } = sequences;

  const generateButton = $('.generate-sequences');
  const generator = createGenerator({ app, MT, settings, generateButton });
  const { generateCountError, generatedFiles } = generator;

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
    files.forEach(f => processFile(new File([f.blob], f.name, { type: f.blob.type })));
    launchButton.focus();
  });

  // Launching -----------------------------------------------------------------

  const log = createLoadLog(app, MT, checkLaunch);
  const parsers = createParsers({ app, MT, settings, log });
  const { load } = createLoader({ app, MT, settings, log, parsers, referenceSource, alignerScoring });
  const launchBinding = bindLaunch({ app, MT, launchButton, load, loadFailed: log.loadFailed, checkLaunch });

  const loadSettings = createLoadSettings({ app, MT, settings, $, $$, show, pane, modal: sequences.modal,
    showAlignmentRows: sequences.showAlignmentRows, alignChanged: sequences.alignChanged });
  const stop = loadSettings.stop;

  // Closing the view lets go of its observer (#418). The "still working" note
  // belongs to a load, which ends before Files closes; one left set would
  // otherwise pop up after the view is gone.
  stop.push(() => order.destroy(), () => launchBinding.destroy(),
    () => clearTimeout(app.temp.messageTimeout), () => { closed = true; if (dataCheck) dataCheck.destroy(); });

  const api = createFilesApi({
    app, MT, table, launchButton, rowOf, headersOf, treesFor, problems, processFiles, ready, addToTable, checkLaunch, generator,
    dataCheck: async () => { await loadDataCheck(); return dataCheck; },
    readFastas: sequences.readFastas,
    aligner: sequences.aligner,
    refresh: () => {
      loadSettings.refresh();
      sequences.showReferenceSource();
    }
  });
  MT.filesView = api;
  return {
    destroy: () => {
      if (MT.filesView === api) MT.filesView = undefined;
      stop.forEach(fn => fn());
    }
  };
}
