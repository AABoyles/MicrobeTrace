// @ts-check
// The Aggregation view: counts of the items by two variables, or by one with the other None. It
// was the Crosstab, and took the place of the old Aggregation view, which counted by one. Loaded
// as an ES module by src/views.js (#339). Library globals (XLSX) stay globals; MT and the session
// come from ctx.
import { createTable, textOn } from '../src/table.js';
import { tally, rowTotal, footerRow, cellText } from '../src/tally.js';
import { MTBind } from '../src/binder.js';

// Each copy keeps its own settings (#365), saved with the session
export const settingsPrefix = 'aggregation-';
const DATASETS = ['nodes', 'links', 'clusters'];

export function mount(root, ctx) {
  const { MT, events, settings } = ctx;

  const $ = selector => root.querySelector(selector);
  const fieldX = $('.aggregation-x'), fieldY = $('.aggregation-y'), show = $('.aggregation-show');
  // A Total column adds up each row, and a Total row each column (and the whole), when checked
  const totalColumn = /** @type {HTMLInputElement} */ ($('.aggregation-total-column'));
  const totalRow = /** @type {HTMLInputElement} */ ($('.aggregation-total-row'));
  // data: a row per Y value; headers and rows: the same for export
  const datasetSetting = () => DATASETS.includes(settings.get('aggregation-data')) ? settings.get('aggregation-data') : 'nodes';
  let dataset = datasetSetting(), data = [], headers = [], rows = [], chosen = false;
  // Either variable can be None: with one of them, the table counts the items by its values
  // alone, a row (or a column) for each, as the old Aggregation view did
  const NONE = 'None';

  // The X values' columns can be dragged into another order, kept for that X variable (and
  // followed by exports); the row headings stay first. The orders are a setting, so a session
  // keeps them: an object of each variable's values, read as loaded data, so only a list of its
  // own is taken, and only plain values in it (they are only looked up, never shown).
  const orders = () => {
    const value = settings.get('aggregation-order');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  };
  const arranged = {
    get: variable => {
      const list = Object.hasOwn(orders(), variable) ? orders()[variable] : null;
      return Array.isArray(list) ? list.filter(x => x === null || ['string', 'number', 'boolean'].includes(typeof x)) : undefined;
    },
    set: (variable, list) => settings.set('aggregation-order', { ...orders(), [variable]: list })
  };
  let shownX = [];
  // (Each row's color, as update() last worked them out)
  let paintRows = _row => null;
  const table = createTable($('.aggregation-grid'), {
    fit: 'fill',
    decorate: (tr, row) => paintWith(tr, paintRows(row)),
    maxHeight: '100%',
    placeholder: 'Choose a column or a row variable to count by.',
    onColumnsMove: fields => {
      const byField = new Map(shownX.map(x => [x.field, x.value]));
      arranged.set(fieldX.value, fields.filter(f => byField.has(f)).map(f => byField.get(f)));
      update();
    }
  });

  const items = () => MT['getVisible' + dataset[0].toUpperCase() + dataset.slice(1)]();

  // The variable the other views color the dataset's items by (Color Nodes By, or Color Links
  // By; clusters by their ID, when nodes are colored by cluster), if any. When it is one of the
  // table's variables, its rows or columns take the colors of their values, with black or white
  // text, whichever reads better (#553).
  const colorVariable = () => {
    const style = ctx.temp.style;
    if (dataset === 'links') {
      const v = settings.get('link-color-variable');
      return v && v !== NONE && style.linkColorMap ? v : null;
    }
    const v = settings.get('node-color-variable');
    if (!v || v === NONE || !style.nodeColorMap) return null;
    return dataset === 'clusters' ? (v === 'cluster' ? 'id' : null) : v;
  };
  // The color of an item's value of the variable (an item stands for its value)
  const colorOf = (item, variable) => {
    const style = ctx.temp.style;
    const color = dataset === 'links' ? style.linkColorMap(MT.linkColorValue(item, variable)) : style.nodeColorMap(item[variable]);
    const parsed = color ? d3.color(color) : null;
    return parsed ? { background: parsed.formatHex(), text: textOn(parsed.rgb()) } : null;
  };
  const paintWith = (element, colors) => {
    element.style.backgroundColor = colors ? colors.background : '';
    element.style.color = colors ? colors.text : '';
  };

  // The menus offer None and the dataset's fields. A variable not chosen yet (null) starts on the
  // dataset's first two categorical fields (or, with one, counts by it down the rows), chosen
  // afresh as the data changes until one is; without any, the table waits for a choice. A choice
  // the data no longer has is None.
  const KEYS = ['aggregation-column-variable', 'aggregation-row-variable'];
  function showFields() {
    const fields = ctx.session.data[dataset.slice(0, -1) + 'Fields'];
    MT.fillSelect(fieldX, fields, { none: true });
    MT.fillSelect(fieldY, fields, { none: true });
    const [x, y] = MT.categoricalFields(items(), fields);
    const picked = !x ? [NONE, NONE] : y ? [x, y] : [NONE, x];
    const set = KEYS.map(key => settings.get(key));
    [fieldX, fieldY].forEach((select, i) => {
      const value = set[i];
      select.value = value == null ? picked[i] : value === NONE || fields.includes(value) ? value : NONE;
    });
    chosen = !!x || set.some(value => value != null);
  }

  // A cell as the Show menu asks: its count, its share of everything counted (to one decimal),
  // or both, as "12 (3.4%)" or "3.4% (12)". The cells hold the counts, so they sort by count
  // whichever is shown.
  let total = 0;
  const cell = n => cellText(n, total, show.value);

  // One row per value of the row variable (Y), headed by its name, and one column per value of the
  // column variable (X), under a heading naming it, counting the visible items. The columns are v0, v1… (a value, with a
  // dot say, may not be a usable field). Without an X variable there is one column, the count
  // (sorted by, largest first, to start with); without a Y variable, one row, of all the items.
  // A Total column (field total) and a Total row (the table's footer) add them up when asked.
  function update() {
    const xVar = fieldX.value, yVar = fieldY.value;
    const byX = xVar !== NONE, byY = yVar !== NONE;
    // A total of one column, or of one row, adds nothing: its checkbox is hidden (and kept as it
    // was, for when it's back), and the Totals with it when both are
    $('.aggregation-total-column-check').hidden = !byX;
    $('.aggregation-total-row-check').hidden = !byY;
    $('.aggregation-totals').hidden = !byX && !byY;
    const withTotalColumn = byX && totalColumn.checked, withTotalRow = byY && totalRow.checked;
    if (!chosen || (!byX && !byY)) {
      data = headers = rows = shownX = [];
      table.setFooter([]);
      table.setColumns([], []);
      return;
    }
    const visible = items();
    const what = MT.titleize(dataset), count = 'Number of ' + what;
    const counted = tally(visible, xVar, yVar, MT.valueLabel, arranged.get(xVar));
    const { xValues, fields, column, rowItem, firstX } = counted;
    total = counted.total;
    shownX = byX ? xValues.map(value => ({ value, field: /** @type {string} */ (column.get(value)) })) : [];
    // Rows colored when the Y variable is the one items are colored by, or else columns when the
    // X variable is; the totals stay plain
    const colorBy = colorVariable();
    const rowColor = new WeakMap();
    if (byY && colorBy === yVar) counted.rows.forEach(row => rowColor.set(row, colorOf(rowItem.get(row), yVar)));
    const columnColors = byX && colorBy === xVar && !(byY && colorBy === yVar);
    const paintColumn = x => {
      const colors = columnColors ? colorOf(firstX.get(x), xVar) : null;
      return colors ? (cell, row) => { if (!row || rowItem.has(row)) paintWith(cell, colors); } : undefined;
    };
    data = counted.rows;
    if (withTotalColumn) data.forEach(row => { row.total = rowTotal(row, fields); });
    // (Not one of the rows, so it stays last whatever they're sorted by)
    const footer = withTotalRow ? [footerRow(data, fields, total)] : [];
    headers = [byY ? MT.titleize(yVar) : what].concat(byX ? xValues.map(MT.valueLabel) : [count], withTotalColumn ? ['Total'] : []);
    // (Exported as shown, totals and all)
    const exported = row => [row.col].concat(fields.map(f => cell(row[f])), withTotalColumn ? [cell(row.total)] : []);
    rows = data.map(exported).concat(footer.map(exported));
    const format = n => String(cell(n));
    paintRows = row => rowColor.get(row) || null;
    table.setFooter(footer);
    table.setColumns([
      { title: byY ? MT.titleize(yVar) : what, field: 'col', className: 'aggregation-row', movable: false },
      byX
        ? { title: MT.titleize(xVar), columns: xValues.map(x => ({ title: MT.valueLabel(x), field: column.get(x), align: 'right', format, paint: paintColumn(x) })) }
        : { title: count, field: 'n', align: 'right', format, movable: false },
      ...(withTotalColumn ? [{ title: 'Total', field: 'total', align: /** @type {'right'} */ ('right'), format, className: 'aggregation-total', movable: false }] : [])
    ], data);
    if (!byX && !table.sorted) table.sort('n', 'desc');
  }

  // The pane's controls show their settings, and set them (MTBind); the table follows the
  // settings, whoever changes them (a person, a WebMCP agent, a session loaded)
  const unbind = MTBind($('.left-pane'), settings);
  const unsubscribe = [
    // Another dataset has other fields: its variables are chosen from them afresh
    settings.subscribe('aggregation-data', () => {
      dataset = datasetSetting();
      KEYS.forEach(key => settings.set(key, null));
      showFields();
      update();
    }),
    settings.subscribe(KEYS, () => { showFields(); update(); }),
    settings.subscribe(['aggregation-show', 'aggregation-total-column', 'aggregation-total-row', 'aggregation-order'], () => update())
  ];
  $('.aggregation-pivot').addEventListener('click', () => {
    const [x, y] = [fieldX.value, fieldY.value];
    settings.set(KEYS[0], y);
    settings.set(KEYS[1], x);
  });

  showFields();
  // The settings start open when there's nothing to show until a choice
  MT.paneToggle($('.settings-toggle'), $('.left-pane'), !chosen, { beside: $('.aggregation-grid') });

  const title = () => [fieldX.value, fieldY.value].filter(v => v !== NONE).map(MT.titleize).join(' by ') || 'Aggregation';
  MT.tableExport(root, {
    csv: name => MT.exportBlob(MT.toCSV({ fields: headers, data: rows }), 'text/csv', name + '.csv'),
    xlsx: async name => {
      await MT.loadLibrary('xlsx');
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([headers].concat(rows)), title().slice(0, 31));
      XLSX.writeFile(workbook, name + '.xlsx');
    },
    json: name => {
      const objects = rows.map(row => Object.fromEntries(headers.map((h, i) => [h, row[i]])));
      MT.exportBlob(JSON.stringify(objects), 'application/json', name + '.json');
    }
  });

  update();
  // (The colors change with the variable items are colored by, and with the colors chosen)
  const stop = ['link-visibility-change', 'node-visibility-change', 'node-color-change', 'link-color-change'].map(type => events.on(type, update));
  // Data written outside a load changes the counts, and a new field the variables on offer (#435).
  // Writes come in bunches, so redraw once.
  let dataTimer;
  stop.push(events.on('session-data-change', what => {
    clearTimeout(dataTimer);
    dataTimer = setTimeout(() => {
      if (Array.isArray(what) && (what.includes('fields') || what.includes('reset'))) showFields();
      update();
    }, 0);
  }));

  return {
    destroy() {
      stop.forEach(fn => fn());
      unsubscribe.forEach(fn => fn());
      unbind();
      clearTimeout(dataTimer);
      table.destroy();
    }
  };
}
