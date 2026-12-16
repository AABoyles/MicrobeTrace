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

  // Columns as wide as their contents, the last taking what's left. Clicking a row selects it
  // (or deselects it); selected rows are kept on top, in the selected color.
  const table = createTable(grid, {
    maxHeight: '100%',
    pinned: item => !!item.selected,
    isSelected: item => !!item.selected,
    decorate: (tr, item) => { tr.style.background = item.selected ? settings.get('selected-color') : ''; },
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

  // Every node and cluster, but only the links that are visible: the full
  // set includes every computed distance (n² of them). Nodes the node filters
  // hide are left out, as in every view; the timeline and the minimum cluster
  // size leave the table whole, as they always have (#456).
  const items = () => dataset === 'links' ? MT.getVisibleLinks()
    : dataset === 'nodes' ? ctx.session.data.nodes.filter(MT.keptByNodeFilters) : ctx.session.data[dataset];

  // (Lists, like a node's files, are shown joined with commas)
  function showData() {
    // In the order they were chosen
    const columns = columnsMenu.getValue();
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

  const fontSize = $('.table-font-size');
  // It starts at the size the text is
  fontSize.value = Math.round(parseFloat(getComputedStyle(grid).fontSize)) || fontSize.value;
  fontSize.addEventListener('input', () => {
    grid.style.fontSize = fontSize.value + 'px';
    grid.style.lineHeight = fontSize.value / 10;
    table.redraw(true);
  });


  // Exports every row shown, with all its fields, not just the columns shown
  const rows = () => items();
  MT.tableExport(root, {
    csv: name => MT.exportBlob(MT.toCSV(rows()), 'text/csv', name + '.csv'),
    xlsx: async name => {
      await MT.loadLibrary('xlsx');
      const headers = ctx.session.data[dataset.slice(0, -1) + 'Fields'];
      const data = rows().map(item => {
        const row = {};
        headers.forEach(field => {
          if (field in item) row[field] = Array.isArray(item[field]) ? item[field].join('; ') : item[field];
        });
        return row;
      });
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(data), MT.titleize(dataset));
      XLSX.writeFile(workbook, name + '.xlsx');
    },
    json: name => MT.exportBlob(JSON.stringify(rows()), 'application/json', name + '.json')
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
    events.on('selected-color-change', restyle)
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
