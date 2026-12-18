// @ts-check
// A file's choice of trees in the Files view (#316, #310), moved out of components/files.js
// (#667, after #614): which trees a file holds, the readers that list them, and the Tree menu on
// its row. The view passes in the guess of a file's kind, its maps of files' rows and trees, and
// `redraw`, which draws a file's row again (as choosing a tree reads the file again).

import * as intl from '../../src/format.js';
import { formatByName as formatDescriptor } from '../../src/formats/index.js';
import { isSheet } from '../../src/formats/shared.js';

// The format modules' shapes differ, so a format is treated as dynamic here (#433)
/** @param {string} name @returns {any} */
const formatByName = name => formatDescriptor(name);

/**
 * The trees as listed, or null when there are fewer than two; a saved choice the file no
 * longer has is dropped, so the first tree is read.
 * @param {{ tree?: any }} file
 * @param {{ count: number, shown: { index: number, name: string }[] } | null | undefined} trees
 */
export function fitTrees(file, trees) {
  if (!trees || trees.count < 2) { delete file.tree; return null; }
  if (!Number.isInteger(file.tree) || file.tree < 0 || file.tree >= trees.count) delete file.tree;
  return trees;
}

/**
 * The Tree menu's options, { text, value }, in order: the trees listed, and the one read
 * (numbered from 0) if it is not among them.
 * @param {{ shown: { index: number, name: string }[] }} trees
 * @param {number} current
 */
export function treeChoices(trees, current) {
  const entries = trees.shown.slice();
  if (!entries.some(t => t.index === current)) entries.push({ index: current, name: '' });
  entries.sort((a, b) => a.index - b.index);
  return entries.map(t => ({ text: `${intl.count((t.index + 1))}${t.name ? '. ' + t.name : ''}`, value: String(t.index) }));
}

/**
 * @param {object} env
 * @param {(file: any) => { kind?: string }} env.guessOf
 * @param {WeakMap<object, HTMLElement>} env.rowOf a file's row
 * @param {WeakMap<object, any>} env.treesFor the trees a file's row offers
 * @param {(file: any, row: HTMLElement) => void} env.redraw draws the file's row again, in place of row
 */
export function createTrees({ guessOf, rowOf, treesFor, redraw }) {
  let treeCount = 0;

  // A format whose reader loads when it is first needed (Nexus, Microreact: #476) says it can
  // list trees (listsTrees) but lists them with its reader. The readers loaded are kept here, so
  // a row drawn again (choosing a tree) lists its trees at once.
  const treeReaders = new Map();
  const loadTreeReader = kind => {
    const format = formatByName(kind);
    if (!format || !format.listsTrees || typeof format.load !== 'function') return Promise.resolve(null);
    if (treeReaders.has(kind)) return Promise.resolve(treeReaders.get(kind));
    return format.load().then(reader => { treeReaders.set(kind, reader); return reader; });
  };

  // The trees a file holds, when its format lists them (listTrees, see src/formats/index.js) and
  // there are two or more: { count, shown: [{ index, name }] }. A saved choice that no longer
  // fits the file is dropped, so the first tree is read.
  function treesOf(file, kind, extension) {
    const format = formatByName(kind);
    if (!format || isSheet(extension) || typeof file.contents !== 'string') return null;
    // (A format's own listTrees, or that of its reader once it has loaded: #476)
    const reader = typeof format.listTrees === 'function' ? format : treeReaders.get(kind);
    if (!reader || typeof reader.listTrees !== 'function') return null;
    let trees;
    try { trees = reader.listTrees(file.contents); } catch { return null; }
    return fitTrees(file, trees);
  }

  // A file added from disk loads its kind's reader first, so its row has its Tree menu when drawn
  const readyTrees = file => {
    if (typeof file.contents !== 'string') return Promise.resolve(null);
    const kind = file.format || guessOf(file).kind;
    return kind ? loadTreeReader(kind).catch(() => null) : Promise.resolve(null);
  };

  // Otherwise (a session's files, reopened) the menu is added once the reader is here
  function listTreesLater(file, kind) {
    const format = formatByName(kind);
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
    treeChoices(trees, current).forEach(({ text, value }) => select.append(new Option(text, value)));
    select.value = String(current);
    const choose = (index, from) => {
      if (index === current) return;
      file.tree = index;
      redraw(file, row);
      const fresh = rowOf.get(file);
      if (fresh) /** @type {HTMLElement} */ (fresh.querySelector(from)).focus();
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

  return { treesOf, readyTrees, listTreesLater, showTrees };
}
