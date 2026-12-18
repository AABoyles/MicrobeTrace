// @ts-check
// The order of the Files view's files (#185, #562), moved out of components/files.js (#667,
// after #614). The files' order, which ranks them where they disagree, follows their rows, which
// can be dragged by their grips, moved by their buttons, or by Alt+Up and Alt+Down.

/**
 * The files with the named ones first, in the order named, and the others after them as they
 * were. Names no file has are passed over.
 * @template T
 * @param {T[]} files
 * @param {string[]} names
 * @param {(name: string) => T | undefined} named
 */
export function orderFirst(files, names, named) {
  const listed = names.map(named).filter(Boolean);
  return listed.concat(files.filter(f => !listed.includes(f)));
}

/**
 * @param {object} env
 * @param {any} env.app the view's ctx
 * @param {any} env.MT
 * @param {HTMLElement} env.table the rows' table
 * @param {(selector: string) => any} env.$ a query in the view
 * @param {(selector: string) => any[]} env.$$
 * @param {WeakMap<object, any>} env.fileOf a row's file
 */
export function createOrder({ app, MT, table, $, $$, fileOf }) {
  const showOrderHint = () => { $('.file-order-hint').hidden = $$('.file-table-row').length < 2; };
  const saveOrder = () => {
    const order = $$('.file-table-row').map(row => fileOf.get(row));
    app.session.files.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  };
  // The first can't go up and the last can't go down: a move button that can't go further
  // hands the focus to the other.
  const sorter = MT.sortable(table, {
    items: '.file-table-row',
    handle: '.file-grip',
    onMove: row => {
      const focused = document.activeElement;
      saveOrder();
      refreshMoves();
      if (focused instanceof HTMLButtonElement && focused.disabled && row.contains(focused)) {
        row.querySelector(focused.classList.contains('file-move-up') ? '.file-move-down' : '.file-move-up').focus();
      }
    },
    label: row => row.querySelector('.file-title').textContent,
    announce: message => { $('.file-order-live').textContent = message; }
  });
  function refreshMoves() {
    const rows = $$('.file-table-row');
    rows.forEach((row, i) => {
      row.querySelector('.file-move-up').disabled = i === 0;
      row.querySelector('.file-move-down').disabled = i === rows.length - 1;
    });
  }
  const rowWatcher = new MutationObserver(refreshMoves);
  rowWatcher.observe(table, { childList: true });
  table.addEventListener('click', e => {
    const button = /** @type {HTMLElement} */ (e.target).closest('.file-move-up, .file-move-down');
    if (!button) return;
    const by = button.classList.contains('file-move-up') ? -1 : 1, row = button.closest('.file-table-row');
    sorter.move(row, by);
  });

  return {
    showOrderHint,
    // Closing the view lets go of its observer (#418)
    destroy: () => { sorter.destroy(); rowWatcher.disconnect(); }
  };
}
