// @ts-check
// An esbuild plugin that patches cosmos.gl as vendor/cosmos.min.js is built (#431).
//
// cosmos.gl starts watching its canvas's size once luma.gl's canvas context is
// initialized, and luma.gl marks it so from inside its own ResizeObserver
// callback. The new observation, made while the browser is delivering resize
// notifications, is at the same depth as the one being delivered, so WebKit
// skips it and reports "ResizeObserver loop completed with undelivered
// notifications" as an uncaught error. Starting the watch on the next animation
// frame makes it outside that delivery; its first notification (every new
// observation gets one) still syncs the size, so nothing is lost.
const fs = require('fs');

const FILE = /[\\/]@cosmos\.gl[\\/]graph[\\/]dist[\\/]index\.js$/;
const FROM = 'this.resizeObserver.observe(this.canvas));';
const TO = 'requestAnimationFrame(() => { if (!this._isDestroyed && this.resizeObserver) this.resizeObserver.observe(this.canvas); }));';

// The patched source, failing the build if cosmos.gl has changed so that the
// patch no longer applies (it is then to be checked again, or dropped)
function patchCosmos(source) {
  const at = source.indexOf(FROM);
  if (at < 0 || source.indexOf(FROM, at + 1) >= 0) {
    throw new Error('scripts/patch-cosmos.js: cosmos.gl\'s canvas ResizeObserver is not where the patch expects it (#431)');
  }
  return source.replace(FROM, TO);
}

const cosmosPlugin = {
  name: 'patch-cosmos',
  setup(build) {
    build.onLoad({ filter: FILE }, args => ({ contents: patchCosmos(fs.readFileSync(args.path, 'utf8')), loader: 'js' }));
  }
};

module.exports = { patchCosmos, cosmosPlugin };
