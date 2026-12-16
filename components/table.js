// @ts-check
// The table view, loaded as an ES module by src/views.js (#339). Library globals (XLSX) stay
// globals; MT, the session and temp come from ctx.
import { createTable } from '../src/table.js';

export function mount(root, ctx) {
  const { MT, settings, events } = ctx;

  const $ = selector => root.querySelector(selector);
  const grid = $('.table-grid');
  const columnsSelect = $('.table-columns');
  // Bookkeeping fields that aren't worth a column
  const hidden = ['selected', 'visible', 'nn'];
  let dataset = 'nodes', columnsMenu;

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
  // Black or white text, whichever stands out more from the row's color (WCAG's contrast ratio,
  // which always leaves one of them at 4.5:1 or more)
  const textOn = color => {
    const { r, g, b } = color.rgb();
    const linear = c => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    const lightness = 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
    return (lightness + 0.05) / 0.05 >= 1.05 / (lightness + 0.05) ? '#000000' : '#ffffff';
  };
  const paint = (tr, item) => {
    const color = colorOf(item), parsed = color ? d3.color(color) : null;
    tr.style.backgroundColor = parsed ? parsed.formatHex() : '';
    tr.style.color = parsed ? textOn(parsed) : '';
    // A selected row is outlined in the selected color (#553)
    tr.classList.toggle('mt-table-outlined', !!item.selected);
    if (item.selected) tr.style.setProperty('--mt-table-outline', settings.get('selected-color'));
    else tr.style.removeProperty('--mt-table-outline');
  };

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
      events.emit('node-selected', 'table');
    }
  });

  function showColumns() {
    const fields = ctx.session.data[dataset.slice(0, -1) + 'Fields'].filter(f => !hidden.includes(f));
    if (columnsMenu) columnsMenu.destroy();
    // The first five, less the internal counter (still there to choose), and
    // for links, the field they're filtered on after their ends
    let order = fields.filter(f => f !== 'index');
    const filtered = settings.get('link-sort-variable');
    if (dataset === 'links' && order.includes(filtered)) {
      const rest = order.filter(f => f !== filtered);
      order = [...rest.slice(0, 2), filtered, ...rest.slice(2)];
    }
    const shown = order.slice(0, 5);
    MT.fillSelect(columnsSelect, fields, { selected: shown });
    columnsMenu = MT.multiSelect(columnsSelect);
    columnsMenu.on('change', showData);
  }

  const shownColumns = () => columnsMenu.getValue();

  // Every node and cluster, but only the links that are visible: the full
  // set includes every computed distance (n² of them). Nodes the node filters
  // hide are left out, as in every view; the timeline and the minimum cluster
  // size leave the table whole, as they always have (#456).
  const items = () => dataset === 'links' ? MT.getVisibleLinks()
    : dataset === 'nodes' ? ctx.session.data.nodes.filter(MT.keptByNodeFilters) : ctx.session.data[dataset];

  // (Lists, like a node's files, are shown joined with commas)
  function showData() {
    // In the order they were chosen
    const columns = shownColumns();
    table.setColumns(columns.map(c => ({ title: MT.titleize(c), field: c })), items());
  }

  // Selections and colors changed elsewhere
  const restyle = () => table.refresh();

  root.querySelectorAll('input[type="radio"]').forEach(input => input.addEventListener('change', () => {
    if (!input.checked) return;
    dataset = input.value;
    showColumns();
    showData();
  }));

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

  // The toolbar grows when the chosen columns wrap onto more lines: keep the
  // table below it
  const controls = $('.view-controls');
  const belowControls = new ResizeObserver(() => {
    const top = controls.offsetTop + controls.offsetHeight + 8;
    if (grid.style.paddingTop === top + 'px') return;
    grid.style.paddingTop = top + 'px';
  });
  belowControls.observe(controls);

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
    events.on('link-visibility', showData),
    events.on('node-values-change', () => { if (dataset === 'nodes') showData(); }),
    events.on('node-selected', view => { if (view !== 'table') restyle(); }),
    events.on('selected-color-change', restyle),
    // (The color maps are made again before these are told)
    events.on('node-color-change', restyle),
    events.on('link-color-change', restyle)
  ];
  showColumns();
  showData();

  return {
    // (The table fits itself to its room as that changes)
    destroy() {
      stop.forEach(fn => fn());
      clearTimeout(dataTimer);
      belowControls.disconnect();
      if (columnsMenu) columnsMenu.destroy();
      table.destroy();
    }
  };
}
