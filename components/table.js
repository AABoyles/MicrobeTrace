// @ts-check
// The table view, loaded as an ES module by src/views.js (#339). Library globals (XLSX) stay
// globals; MT, the session and temp come from ctx.
import { createTable, textOn } from '../src/table.js';
import { MTBind } from '../src/binder.js';
import { onSearchMatch } from '../src/view-search.js';

// Each copy keeps its own settings (#365), saved with the session (#553)
export const settingsPrefix = 'table-';
const DATASETS = ['nodes', 'links', 'clusters'];

export function mount(root, ctx) {
  const { MT, settings, events } = ctx;

  const $ = selector => root.querySelector(selector);
  const grid = $('.table-grid');
  const columnsList = $('.table-columns');
  // Bookkeeping fields that aren't worth a column
  const hidden = ['selected', 'visible', 'nn'];
  const datasetSetting = () => DATASETS.includes(settings.get('table-dataset')) ? settings.get('table-dataset') : 'nodes';
  let dataset = datasetSetting();
  // Settings holding a list of fields for each dataset: the columns checked (table-columns), so
  // going back to a dataset shows what it showed, and the order of its checkboxes once a column
  // has been moved (table-order), which the columns shown follow, so a column dragged in the
  // table moves its checkbox too. Both are saved with the session, so they're read as loaded
  // data: only a dataset's own list, and only the names in it, are taken.
  const listsOf = key => {
    const value = settings.get(key);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  };
  const listOf = key => {
    const lists = listsOf(key), list = Object.hasOwn(lists, dataset) ? lists[dataset] : null;
    return Array.isArray(list) ? list.filter(field => typeof field === 'string') : null;
  };
  const setList = (key, list) => settings.set(key, { ...listsOf(key), [dataset]: list });
  const boxes = () => /** @type {HTMLInputElement[]} */ (Array.from(columnsList.querySelectorAll('input')));

  // A row's color: its node's or link's, as the other views color it by the chosen variable
  // (a cluster's, when nodes are colored by their cluster), with its text in the contrast
  // color. Rows are left plain when there's no variable to color by (#553).
  const colorOf = item => {
    const style = ctx.temp.style;
    if (dataset === 'links') {
      const variable = settings.get('link-color-variable');
      return variable === 'None' || !style.linkColorMap ? null : style.linkColorMap(MT.linkColorValue(item, variable));
    }
    const variable = settings.get('node-color-variable');
    if (variable === 'None' || !style.nodeColorMap) return null;
    if (dataset === 'clusters') return variable === 'cluster' ? style.nodeColorMap(item.id) : null;
    return style.nodeColorMap(item[variable]);
  };
  const paint = (tr, item) => {
    const color = colorOf(item), parsed = color ? d3.color(color) : null;
    tr.style.backgroundColor = parsed ? parsed.formatHex() : '';
    // (Black or white text, whichever stands out more)
    tr.style.color = parsed ? textOn(parsed.rgb()) : '';
    // A selected row is outlined in the selected color (#553)
    tr.classList.toggle('mt-table-outlined', !!item.selected);
    if (item.selected) tr.style.setProperty('--mt-table-outline', settings.get('selected-color'));
    else tr.style.removeProperty('--mt-table-outline');
    // The node the search has moved to is marked (#654)
    tr.classList.toggle('mt-table-current', isMatch(item));
  };
  // The search's current match (#654): its row is scrolled into sight and marked, while it is
  // still selected. Only the nodes have one; a hidden view scrolls to it once it is shown.
  let matchId = null, revealPending = false;
  const isMatch = item => matchId !== null && dataset === 'nodes' && !!item.selected && String(item._id) === matchId;
  function reveal() {
    revealPending = false;
    if (matchId === null || dataset !== 'nodes') return;
    if (!grid.clientHeight) return void (revealPending = true);
    const item = table.rows.find(isMatch);
    if (item) table.reveal(item);
  }
  function showMatch(id) {
    matchId = id;
    table.refresh();
    reveal();
  }

  // Columns as wide as their contents, the last taking what's left. Clicking a row selects it
  // (or deselects it); selected rows are kept on top, outlined.
  const table = createTable(grid, {
    maxHeight: '100%',
    pinned: item => !!item.selected,
    isSelected: item => !!item.selected,
    decorate: paint,
    onRowClick: (e, item) => {
      item.selected = !item.selected;
      table.refresh();
      events.emit('node-selection-change', 'table');
    },
    // A column dragged to a new place takes its checkbox with it: the columns shown take the
    // places in the list the shown ones had, in their new order
    onColumnsMove: fields => {
      const moved = fields.slice();
      setList('table-order', boxes().map(box => fields.includes(box.value) ? moved.shift() : box.value));
    }
  });

  // A checkbox for each field, in the order the table shows them: the first five (less the
  // internal counter, listed last) are checked to start with, and for links, the field they're
  // filtered on comes after their ends (#553)
  function showColumns() {
    const fields = ctx.session.data[dataset.slice(0, -1) + 'Fields'].filter(f => !hidden.includes(f));
    let order = fields.filter(f => f !== 'index');
    const filtered = settings.get('link-sort-variable');
    if (dataset === 'links' && order.includes(filtered)) {
      const rest = order.filter(f => f !== filtered);
      order = [...rest.slice(0, 2), filtered, ...rest.slice(2)];
    }
    if (fields.includes('index')) order.push('index');
    // (As the user arranged them, with any field new since at the end)
    const arranged = listOf('table-order');
    if (arranged) {
      const before = arranged.filter(f => order.includes(f));
      order = before.concat(order.filter(f => !before.includes(f)));
    }
    // (Built as elements: field names are loaded data. Each checkbox is named for its field, so
    // a WebMCP agent can find it among the view's other controls.)
    columnsList.replaceChildren(...order.map(field => {
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.className = 'form-check-input';
      box.name = 'table-column-' + field;
      box.value = field;
      box.addEventListener('change', checkColumns);
      const label = document.createElement('label');
      label.className = 'form-check-label';
      label.append(box, MT.titleize(field));
      const row = document.createElement('div');
      row.className = 'form-check';
      row.append(label);
      return row;
    }));
    showChecked();
    filterColumns();
  }

  // The checkboxes show the columns checked: the setting's, or to start with the first five (as
  // when none of those checked are fields now, in other data; none checked shows none)
  function showChecked() {
    const fields = boxes().map(box => box.value), listed = listOf('table-columns');
    const usable = listed && (listed.length === 0 || listed.some(field => fields.includes(field)));
    const checked = new Set(usable ? listed : fields.slice(0, 5));
    boxes().forEach(box => { box.checked = checked.has(box.value); });
  }
  // and set them, in the order listed (a dataset's fields can change: the list keeps any
  // checked that aren't there now, for when they're back)
  function checkColumns() {
    const listed = new Set(boxes().map(box => box.value));
    const gone = (listOf('table-columns') || []).filter(field => !listed.has(field));
    setList('table-columns', shownColumns().concat(gone));
  }

  // The list can be narrowed to the columns whose names have some text in them, and those
  // listed checked or unchecked at once (#553)
  const filter = /** @type {HTMLInputElement} */ ($('.table-column-filter'));
  function filterColumns() {
    const text = filter.value.trim().toLowerCase();
    boxes().forEach(box => {
      const row = /** @type {HTMLElement} */ (box.closest('.form-check'));
      row.hidden = !!text && !box.value.toLowerCase().includes(text) && !MT.titleize(box.value).toLowerCase().includes(text);
    });
  }
  filter.addEventListener('input', filterColumns);
  const checkListed = on => {
    boxes().forEach(box => { if (!/** @type {HTMLElement} */ (box.closest('.form-check')).hidden) box.checked = on; });
    checkColumns();
  };
  $('.table-columns-all').addEventListener('click', () => checkListed(true));
  $('.table-columns-none').addEventListener('click', () => checkListed(false));

  const shownColumns = () => Array.from(columnsList.querySelectorAll('input:checked'), box => /** @type {HTMLInputElement} */ (box).value);

  // Every node and cluster, but only the links that are visible: the full
  // set includes every computed distance (n² of them). Nodes the node filters
  // hide are left out, as in every view; the timeline and the minimum cluster
  // size leave the table whole, as they always have (#456).
  const items = () => dataset === 'links' ? MT.getVisibleLinks()
    : dataset === 'nodes' ? ctx.session.data.nodes.filter(MT.keptByNodeFilters) : ctx.session.data[dataset];

  // (Lists, like a node's files, are shown joined with commas)
  function showData() {
    const columns = shownColumns();
    table.setColumns(columns.map(c => ({ title: MT.titleize(c), field: c })), items());
  }

  // Selections and colors changed elsewhere
  const restyle = () => table.refresh();

  // The pane's controls show their settings and set them (MTBind), and the table follows the
  // settings, whoever changes them (a person, a WebMCP agent, a session loaded)
  const unbind = MTBind($('.left-pane'), settings);
  const unsubscribe = [
    settings.subscribe('table-dataset', () => {
      dataset = datasetSetting();
      showColumns();
      showData();
    }),
    // (Checking a column redraws the table, but leaves the checkboxes, and the one in focus, be)
    settings.subscribe('table-columns', () => { showChecked(); showData(); }),
    // (A column dragged in the table is in its new place already: the table is drawn again only
    // when it isn't, so a header moved with the keys keeps the focus)
    settings.subscribe('table-order', () => {
      showColumns();
      if (shownColumns().join('\n') !== table.columns.map(c => c.field).join('\n')) showData();
    })
  ];

  // An export holds either the table as shown (the columns chosen, in their order, and the rows
  // in the order shown) or every field of every row (#553)
  const columnsChoice = /** @type {HTMLSelectElement} */ (root.querySelector('[name="export-columns"]'));
  const exported = () => columnsChoice.value === 'all'
    ? { fields: ctx.session.data[dataset.slice(0, -1) + 'Fields'], rows: items() }
    : { fields: shownColumns(), rows: table.rows };
  // Each row with only the fields exported, lists joined as a spreadsheet cell holds them
  const records = ({ fields, rows }, join) => rows.map(item => {
    const row = {};
    fields.forEach(field => {
      if (field in item) row[field] = join && Array.isArray(item[field]) ? item[field].join('; ') : item[field];
    });
    return row;
  });
  MT.tableExport(root, {
    csv: name => {
      const { fields, rows } = exported();
      // (All columns writes each row as it is, as it always has)
      const csv = columnsChoice.value === 'all' ? MT.toCSV(rows) : MT.toCSV(records({ fields, rows }), { columns: fields });
      MT.exportBlob(csv, 'text/csv', name + '.csv');
    },
    xlsx: async name => {
      await MT.loadLibrary('xlsx');
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(records(exported(), true)), MT.titleize(dataset));
      XLSX.writeFile(workbook, name + '.xlsx');
    },
    json: name => {
      const chosen = exported();
      MT.exportBlob(JSON.stringify(columnsChoice.value === 'all' ? chosen.rows : records(chosen)), 'application/json', name + '.json');
    }
  });

  MT.paneToggle($('.settings-toggle'), $('.left-pane'), false, { beside: grid });

  // Data written outside a load (a WebMCP edit, an exclusion) changes the rows, and a new field
  // changes the columns on offer. Writes come in bunches, so redraw once (#435).
  let dataTimer;
  const onDataChange = what => {
    clearTimeout(dataTimer);
    dataTimer = setTimeout(() => {
      if (Array.isArray(what) && (what.includes('fields') || what.includes('reset'))) showColumns();
      showData();
    }, 0);
  };

  const stop = [
    events.on('session-data-change', onDataChange),
    events.on('link-visibility-change', showData),
    events.on('node-values-change', () => { if (dataset === 'nodes') showData(); }),
    events.on('node-selection-change', view => { if (view !== 'table') restyle(); }),
    events.on('selected-color-change', restyle),
    // (The color maps are made again before these are told)
    events.on('node-color-change', restyle),
    events.on('link-color-change', restyle),
    onSearchMatch(events, showMatch)
  ];
  showColumns();
  showData();

  return {
    // (The table fits itself to its room as that changes, and a match found while the view was
    // hidden is scrolled to once it is shown)
    resize() { if (revealPending) reveal(); },
    destroy() {
      stop.forEach(fn => fn());
      unsubscribe.forEach(fn => fn());
      unbind();
      clearTimeout(dataTimer);
      table.destroy();
    }
  };
}
