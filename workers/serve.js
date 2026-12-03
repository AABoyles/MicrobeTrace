// @ts-check
// What every worker shares (#334). Workers are ES modules, so each one imports this and
// the libraries it needs, and exports its logic as plain functions that the tests import
// without starting a worker.
//
// A worker exports `handle(message, post)`: it does the whole job and calls post(reply,
// transfer) with each reply (a worker may report progress before its last one). It may
// return a promise. `serve(handle)` makes that the worker's onmessage, closing the
// worker when the job is done. Outside a worker (a test, or the page importing a worker
// for its helpers) serve does nothing, so importing a worker never has side effects.

// Timings show only when debugging is on: runWorker names the worker "debug" then (see MT.debugging in src/common.js)
// (The worker's name is on its global scope; the page's lib types don't have WorkerGlobalScope, so it is read off globalThis (#433).)
export const debugTime = (label, start) => { if (/** @type {any} */ (globalThis).name === 'debug') console.log(label + ' time: ', (Date.now() - start).toLocaleString(), 'ms'); };

const inWorker = typeof (/** @type {any} */ (globalThis).WorkerGlobalScope) !== 'undefined' && self instanceof /** @type {any} */ (globalThis).WorkerGlobalScope;

export function serve(handle) {
  if (!inWorker) return;
  self.onmessage = e => {
    const post = (message, transfer) => self.postMessage(message, transfer);
    // A sync error is thrown from onmessage, and an async one rethrown from a task, so
    // either way the page's Worker gets an error event and the job fails (not hangs)
    const result = handle(e.data, post);
    if (result && typeof result.then === 'function') {
      return result.then(() => self.close(), error => { setTimeout(() => { throw error; }); });
    }
    self.close();
  };
}

// What a parse worker is sent as a file is its text, or the File (or Blob) it was read from,
// which costs the page nothing to send (#482): this resolves to the text either way. A File's
// text is read as the page reads it (UTF-8, its byte order mark dropped).
export const isBlob = data => typeof Blob !== 'undefined' && data instanceof Blob;
export const textOf = async data => isBlob(data) ? data.text() : data;
