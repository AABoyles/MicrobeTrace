// @ts-check
// An esbuild plugin that patches Tabulator as the table bundle is built (#177).
//
// Tabulator watches a table's size with a ResizeObserver and redraws it from inside the
// callback. Redrawing a table laid out to fit its columns can change its size again while the
// browser is still delivering resize notifications, so WebKit skips the new one and reports
// "ResizeObserver loop completed with undelivered notifications" as an uncaught error (seen
// opening File > Recall). Redrawing on the next animation frame does it outside that delivery,
// as patch-cosmos.js does for cosmos.gl (#431); a table destroyed meanwhile is left alone.
const fs = require('fs');

const FILE = /[\\/]tabulator-tables[\\/]dist[\\/]js[\\/]tabulator_esm\.m?js$/;
const FROM = 'this.redrawTable();';
const TO = 'requestAnimationFrame(() => { if (!this.table.destroyed) this.redrawTable(); });';
// Both of ResizeTable's observers (the table's and its container's) redraw so, and nothing else
const COUNT = 2;

// The patched source, failing the build if Tabulator has changed so that the patch no longer
// applies (it is then to be checked again, or dropped)
function patchTabulator(source) {
  if (source.split(FROM).length - 1 !== COUNT) {
    throw new Error('scripts/patch-tabulator.js: Tabulator\'s resize observers are not where the patch expects them (#177)');
  }
  return source.split(FROM).join(TO);
}

const tabulatorPlugin = {
  name: 'patch-tabulator',
  setup(build) {
    build.onLoad({ filter: FILE }, args => ({ contents: patchTabulator(fs.readFileSync(args.path, 'utf8')), loader: 'js' }));
  }
};

module.exports = { patchTabulator, tabulatorPlugin };
