// @ts-check
// The "Share Without Identifiers" dialog (#458): File > Share Without Identifiers makes a copy
// of the session (and, if asked, the node and link lists) with IDs replaced by random
// pseudonyms, some date fields cut to a month or a year and some columns left out, plus a key
// file that maps each pseudonym back. The transform is src/pseudonymise.js, which works on
// copies; this file only reads the live session to make them, and writes files.
//
// One dialog rather than an option in each export dialog: everything made together has to share
// one pseudonym map and one key, which separate exports could not, and the warning that this is
// not anonymisation has one place to be read.
import { createSharer, keyRows } from './pseudonymise.js';
import * as intl from './format.js';
import { whenDialog } from './dialogs.js';

// Fields that always stay, as the data can't be read back without them
const KEPT = new Set(['_id', 'index', 'source', 'target']);

// The text of the files for the options chosen: { files: [{ name, content, type }], key, stats }.
// Resolves to it (the session's text is, #502). content is text; a sheet is made by the caller (see makeFiles), so this stays testable.
async function shareData(MT, options) {
  const saved = JSON.parse(await MT.sessionJSON());
  const nodes = saved.data.nodes;
  const links = MT.getVisibleLinks();
  const sharer = createSharer(options.transform, { nodes, links });
  const out = { sharer, tables: {} };
  // (Made first, so the key has every ID the other files use)
  if (options.session) out.session = JSON.stringify(sharer.session(saved));
  if (options.nodes) out.tables.nodes = nodes.map(sharer.node);
  if (options.links) out.tables.links = links.map(sharer.link);
  return out;
}

export function installShare(MT, env, { byId, on, modal }) {
  // (The page's session is read through env each time: loading one replaces it, #615)
  // (The dialog is fetched the first time it opens, #663, so its parts are looked up when used)
  const fieldsBody = () => byId('share-fields');
  const dateChoices = [['month', 'Keep the month only'], ['year', 'Keep the year only']];

  const fieldNames = () => {
    const data = env.session.data;
    const names = [];
    [data.nodeFields, data.linkFields].forEach(list => (list || []).forEach(f => { if (!KEPT.has(f) && !names.includes(f)) names.push(f); }));
    return names;
  };

  // One row for each field: its name, and what to do with it. Built of elements, as field
  // names come from files.
  const fillFields = () => {
    const data = env.session.data;
    const dates = new Set(MT.dateFields(data.nodes, data.nodeFields));
    const rows = fieldNames().map((field, i) => {
      const id = 'share-field-' + i;
      const row = document.createElement('tr');
      const label = document.createElement('label');
      label.htmlFor = id;
      label.className = 'form-label small mb-0';
      label.textContent = field;
      const cell = document.createElement('td');
      cell.appendChild(label);
      const select = document.createElement('select');
      select.id = id;
      select.className = 'form-select form-select-sm share-field';
      select.dataset.field = field;
      const options = [['keep', 'Keep']].concat(dates.has(field) ? dateChoices : [], [['drop', 'Leave out']]);
      options.forEach(([value, text]) => {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = text;
        select.appendChild(option);
      });
      const choice = document.createElement('td');
      choice.appendChild(select);
      row.append(cell, choice);
      return row;
    });
    fieldsBody().replaceChildren(...rows);
    byId('share-no-fields').hidden = rows.length > 0;
  };

  // What the dialog's choices say, as options for the transform
  const read = () => {
    const dates = {}, drop = [];
    Array.from(fieldsBody().querySelectorAll('.share-field')).forEach(select => {
      const field = select.dataset.field, value = select.value;
      if (value === 'drop') drop.push(field);
      else if (value !== 'keep') dates[field] = value;
    });
    return {
      session: byId('share-session').checked,
      nodes: byId('share-nodes').checked,
      links: byId('share-links').checked,
      sheet: byId('share-format').value === 'xlsx',
      transform: { rename: byId('share-rename').checked, dates, drop }
    };
  };

  // Makes the files and saves them. Several files go in one .zip; the key is always a file
  // of its own, to be kept apart from what is shared.
  MT.shareWithoutIdentifiers = async (name, options = read()) => {
    const clean = MT.cleanFilename(name, ['zip', 'csv', 'xlsx', 'microbetrace']);
    const made = await shareData(MT, options);
    const files = [];
    if (options.session) { MT.syncLayout(); files.push([clean + '.microbetrace', made.session]); }
    for (const kind of ['nodes', 'links']) {
      const rows = made.tables[kind];
      if (!rows) continue;
      if (options.sheet) {
        await MT.loadLibrary('xlsx');
        const book = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(rows.map(r => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Array.isArray(v) ? v.join('; ') : v])))), MT.titleize(kind));
        files.push([clean + '-' + kind + '.xlsx', XLSX.write(book, { type: 'array', bookType: 'xlsx' })]);
      } else {
        files.push([clean + '-' + kind + '.csv', MT.toCSV(rows)]);
      }
    }
    const saved = [];
    if (files.length === 1) {
      const [file, content] = files[0];
      MT.saveAs(new Blob([content], { type: 'application/octet-stream' }), file);
      saved.push(file);
    } else if (files.length > 1) {
      // Zipped with the browser's own deflate, without the spreadsheet bundle (#564)
      const { makeZip } = await import('./zip.js');
      MT.saveAs(await makeZip(files), clean + '.zip');
      saved.push(clean + '.zip');
    }
    const key = made.sharer.key();
    if (options.transform.rename) {
      MT.exportBlob(MT.toCSV(keyRows(key), { columns: ['original_id', 'pseudonym'] }), 'text/csv', clean + '-key.csv');
      saved.push(clean + '-key.csv');
    }
    return { files: saved, ids: key.length, unreadableDates: made.sharer.stats.unreadableDates };
  };

  whenDialog('share-modal', dialog => {
    // The suggested name is wired once, here, as the Save dialog's is (src/index.js): MT.defaultFilename
    // adds its own dialog-show listener, which would miss the event it was added during (#683).
    MT.defaultFilename(byId('share-file-name'));
    dialog.addEventListener('dialog-show', fillFields);
    on('share-data', 'click', shareFromDialog);
    ['share-session', 'share-nodes', 'share-links'].forEach(id => byId(id).addEventListener('change', () => { byId('share-nothing').hidden = true; }));
  });
  function shareFromDialog() {
    const options = read();
    if (!options.session && !options.nodes && !options.links) {
      byId('share-nothing').hidden = false;
      return;
    }
    modal('share-modal').hide();
    MT.shareWithoutIdentifiers(byId('share-file-name').value, options).then(result => {
      MT.toast.success('Saved ' + result.files.join(', ') + (options.transform.rename ? '. Keep the key file apart from what you share.' : '.'));
      if (result.unreadableDates) MT.toast.warning(intl.count(result.unreadableDates) + ' date value' + (result.unreadableDates === 1 ? ' was' : 's were') + ' not readable as dates, so they were left out.');
    }, error => {
      console.error(error);
      MT.toast.error(error && error.tooLarge ? error.message : 'The files couldn\'t be made.');
    });
  }
}
