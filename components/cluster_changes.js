// The Cluster Changes view (#454), loaded as an ES module by src/views.js. It
// compares this session's clusters with an earlier run's: a session file or a
// stash, read beside this session (src/cluster-compare.js), never into it.
// Library globals (Tabulator, XLSX, JSZip) stay globals; MT and the session come from ctx.
import { MTBind } from '../src/binder.js';
import { db } from '../src/db.js';
import { zipProblem } from '../src/zip-limits.js';
import { html } from '../src/trusted.js';
import {
  CHANGE_FIELD, STATUSES, readEarlierSession, exportRows, getEarlier, setEarlier, onEarlier, compareWithEarlier
} from '../src/cluster-compare.js';

export const libraries = ['table'];

// Stashes are kept as stash-<when>-<name> (as File > Recall lists them)
const stashOf = key => {
  const parts = /^stash-(\d+)-([\s\S]*)$/.exec(key);
  return parts && { key, time: +parts[1], name: parts[2] || 'Untitled' };
};
const when = time => new Date(time).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const plural = (n, word) => n.toLocaleString() + ' ' + word + (n === 1 ? '' : 's');

export function mount(root, ctx) {
  const { MT, settings, events } = ctx;
  const $ = selector => root.querySelector(selector);
  // Cells are given as Nodes, the text as text (#486)
  const text = value => document.createTextNode(String(value));
  const fileInput = $('.cluster-changes-file'), stashMenu = $('.cluster-changes-stash'), compareStash = $('.cluster-changes-compare-stash');
  const result = $('.cluster-changes-result'), note = $('.cluster-changes-note');
  let latest = null;

  const ids = list => text(list.join(', '));
  const table = MT.table($('.cluster-changes-grid'), {
    layout: 'fitColumns', maxHeight: '100%', data: [],
    placeholder: 'No clusters to compare yet.',
    columns: [
      { title: 'Change', field: 'status', sorter: (a, b) => STATUSES.indexOf(a) - STATUSES.indexOf(b), formatter: cell => text(cell.getValue()) },
      { title: 'Cluster', field: 'cluster', hozAlign: 'right', sorter: 'number', formatter: cell => cell.getValue() === null ? html`<span class="text-muted">gone</span>` : text(cell.getValue()) },
      { title: 'Earlier Clusters', field: 'earlier', formatter: cell => text(cell.getValue().join(', ')), headerSort: false },
      { title: 'Members', field: 'size', hozAlign: 'right', sorter: 'number' },
      { title: 'Members Before', field: 'earlierSize', hozAlign: 'right', sorter: 'number' },
      { title: 'Joined', field: 'joined', formatter: cell => ids(cell.getValue()), headerSort: false, tooltip: (e, cell) => cell.getValue().join(', ') },
      { title: 'Left', field: 'left', formatter: cell => ids(cell.getValue()), headerSort: false, tooltip: (e, cell) => cell.getValue().join(', ') }
    ]
  });
  const built = new Promise(resolve => table.on('tableBuilt', resolve));

  // The thresholds each side was clustered at, in words
  const at = ({ field, threshold }) => MT.titleize(field) + ' ≤ ' + threshold.toLocaleString(undefined, { maximumFractionDigits: 6 });

  async function show() {
    const chosen = getEarlier();
    result.hidden = !latest;
    note.hidden = !!latest;
    if (!latest || !chosen) {
      await built;
      table.replaceData([]);
      return;
    }
    $('.cluster-changes-label').textContent = 'Compared with ' + chosen.name + (chosen.savedAt ? ', saved ' + when(chosen.savedAt) : '');
    $('.cluster-changes-thresholds').textContent = 'Its clusters at ' + at(latest.before) +
      (latest.use === 'current' ? ' (this session\'s threshold)' : ' (its own saved threshold)') + '; this session\'s at ' + at(latest.after) + '.';
    const now = latest.rows.filter(r => r.cluster !== null).length, before = new Set(latest.rows.flatMap(r => r.earlier)).size;
    const parts = STATUSES.filter(s => latest.counts[s]).map(s => latest.counts[s] + ' ' + s.toLowerCase());
    $('.cluster-changes-summary').textContent = plural(now, 'cluster') + ' now, ' + before.toLocaleString() + ' before' +
      (parts.length ? ': ' + parts.join(', ') : '') + '. ' +
      plural(latest.added.length, 'node') + ' new to the data, ' + latest.removed.length.toLocaleString() + ' no longer in it.';
    await built;
    table.replaceData(latest.rows);
  }

  // Compares again (with another earlier session, threshold or set of clusters)
  function compare() {
    if (!getEarlier()) return;
    try {
      latest = compareWithEarlier(MT, ctx.session, settings.get('cluster-changes-threshold'));
    } catch (error) {
      latest = null;
      MT.toast.error(error.message || 'The sessions could not be compared.');
    }
    show();
  }

  // Reads a parsed session as the earlier one, or says why it can't be
  function choose(saved, name, savedAt) {
    try {
      setEarlier({ earlier: readEarlierSession(saved, MT.defaultWidgets), name, savedAt });
    } catch (error) {
      // (A file that isn't a session is the user's to fix, not the app's error)
      console.warn(error);
      MT.toast.error('"' + name + '" can\'t be compared: ' + (error.message || 'it could not be read.'));
    }
  }

  async function readFile(file) {
    let json = null;
    if (/\.zip$/i.test(file.name)) {
      await MT.loadLibrary('xlsx');
      const zip = await new JSZip().loadAsync(file);
      const entries = [];
      zip.forEach((path, entry) => { if (!entry.dir && /\.(microbetrace|json)$/i.test(entry.name)) entries.push(entry); });
      const problem = zipProblem(file.name, entries);
      if (problem) throw new Error(problem);
      if (!entries.length) throw new Error('it has no MicrobeTrace session in it.');
      json = await entries[0].async('string');
    } else {
      json = await file.text();
    }
    return JSON.parse(json);
  }

  $('.cluster-changes-open').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    const [file] = fileInput.files;
    fileInput.value = '';
    if (!file) return;
    readFile(file).then(saved => choose(saved, file.name, file.lastModified || null), error => {
      console.warn(error);
      MT.toast.error('"' + file.name + '" can\'t be compared: ' + (error instanceof SyntaxError ? 'it is not a MicrobeTrace session.' : error.message));
    });
  });

  // The stashes in this browser, newest first
  function listStashes() {
    return db.keys().then(keys => {
      const stashes = keys.map(String).map(stashOf).filter(Boolean).sort((a, b) => b.time - a.time);
      stashMenu.replaceChildren();
      stashes.forEach(stash => {
        const option = document.createElement('option');
        option.value = stash.key;
        option.textContent = stash.name + ' (' + when(stash.time) + ')';
        stashMenu.appendChild(option);
      });
      if (!stashes.length) {
        const option = document.createElement('option');
        option.textContent = 'No stashes in this browser';
        option.value = '';
        stashMenu.appendChild(option);
      }
      stashMenu.disabled = compareStash.disabled = !stashes.length;
    }).catch(error => {
      console.error(error);
      stashMenu.disabled = compareStash.disabled = true;
    });
  }
  compareStash.addEventListener('click', () => {
    const stash = stashOf(stashMenu.value);
    if (!stash) return;
    db.getItem(stash.key).then(json => choose(JSON.parse(json), stash.name, stash.time)).catch(error => {
      console.error(error);
      MT.toast.error('"' + stash.name + '" can\'t be compared: it could not be read.');
    });
  });
  // Stashes come and go from File > Stash and Recall: list them again as the
  // pointer or focus comes to the choice (a disabled menu takes neither itself)
  const controls = $('.cluster-changes-controls');
  controls.addEventListener('pointerenter', listStashes);
  controls.addEventListener('focusin', listStashes);

  $('.cluster-changes-color').addEventListener('click', () => settings.set('node-color-variable', CHANGE_FIELD));

  MT.tableExport(root, {
    csv: name => MT.exportBlob(MT.toCSV(latest ? exportRows(latest) : []), 'text/csv', name + '.csv'),
    xlsx: async name => {
      await MT.loadLibrary('xlsx');
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(latest ? exportRows(latest) : []), 'Cluster Changes');
      XLSX.writeFile(workbook, name + '.xlsx');
    },
    json: name => {
      const [headers, ...rows] = latest ? exportRows(latest) : [[]];
      MT.exportBlob(JSON.stringify(rows.map(row => Object.fromEntries(headers.map((h, i) => [h, row[i]])))), 'application/json', name + '.json');
    }
  });

  // A frame after a change, once: clusters are tagged again as the threshold moves
  let frame = 0;
  const soon = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(compare);
  };
  const stop = [
    MTBind($('.cluster-changes-at'), settings),
    settings.subscribe('cluster-changes-threshold', compare),
    onEarlier(compare),
    events.on('cluster-visibility', soon),
    events.on('session-data-change', what => { if (what.includes('nodes') || what.includes('reset')) soon(); })
  ];
  listStashes();
  if (getEarlier()) compare();
  else show();

  return {
    resize() {
      table.redraw();
      listStashes();
    },
    destroy() {
      stop.forEach(fn => fn());
      cancelAnimationFrame(frame);
      table.destroy();
    }
  };
}
