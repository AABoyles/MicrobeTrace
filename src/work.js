// @ts-check
// The work pipeline, split from common.js (#667): running a job in a worker (runWorker), stopping
// workers (startWork, cancelWork, workCancelled, workScope), the loading dialog's progress
// (progress, progressDone), and the developer messages (debugging, debug, time).
//
// An ES module (#323) that adds to MT: installWork(MT, _env), which createMT in common.js calls
// (#341). It uses no MT names from the other files but its own; Worker, document, location and
// localStorage it reads as globals. The body of the installer is not indented, as createMT's isn't.
import { scriptURL } from './trusted.js';

export function installWork(MT, _env) {

// Runs a worker on one message and resolves with its reply (the message's
// data). It rejects, with an Error, when the worker throws (onerror), when
// its reply cannot be read (onmessageerror), or when it replies with an
// error ({error: "..."} or the string "Error"); it settles once, and the
// worker is terminated either way, so a failing worker can't leave the
// caller waiting (#222). name says what the worker was doing, for the message.
//
// Running workers can be stopped: MT.cancelWork() terminates them all and
// rejects their promises with an Error whose .cancelled is true, and until
// MT.startWork() runs again, no new worker starts (so the step that was
// waiting on one doesn't go on to start the next). A worker may report its
// progress by posting {progress: fraction} (0 to 1); onProgress gets it.
//
// A view's computations run in a scope of their own (MT.workScope), so that
// view's Cancel stops only its workers, and MT.cancelWork (Launch's Cancel)
// doesn't stop them: a scope's workers are in the scope, not in running.
const running = new Set();
let cancelled = false;
const cancelError = () => Object.assign(new Error("it was cancelled"), { cancelled: true });
MT.startWork = () => { cancelled = false; };
MT.cancelWork = () => {
  cancelled = true;
  Array.from(running).forEach(cancel => cancel());
};
MT.workCancelled = () => cancelled;
MT.workScope = () => {
  const stops = new Set();
  const scope = {
    cancelled: false,
    stops,
    cancel() {
      scope.cancelled = true;
      Array.from(stops).forEach(stop => stop());
    }
  };
  return scope;
};

// Timings and other developer messages, printed only when debugging is on:
// add ?debug to the address, or run localStorage.setItem('MT.debug', '1') in
// the console, then reload. (Workers switch on with it too: runWorker starts
// them with the name "debug", which each worker's debugTime reads.)
MT.debugging = (() => {
  try { return /[?&]debug\b/.test(location.search) || localStorage.getItem('MT.debug') === '1'; } catch { return false; }
})();
MT.debug = (...args) => { if (MT.debugging) console.log(...args); };
// start is the Date.now() value from when the work began
MT.time = (label, start) => { if (MT.debugging) console.log(label + ' time: ', (Date.now() - start).toLocaleString(), 'ms'); };

/**
 * Runs one job in a new worker. The message and the answer are typed by the script
 * (workers/messages.js, #612); a script it doesn't list takes and gives any.
 * @template {string} S
 * @param {S} script
 * @param {import('../workers/messages.js').WorkerRequest<S>} message
 * @param {{ transfer?: Transferable[], name?: string, worker?: Worker, onProgress?: (fraction: number) => void, scope?: any }} [options]
 * @returns {Promise<import('../workers/messages.js').WorkerReply<S>>}
 */
MT.runWorker = (script, message, { transfer, name, worker, onProgress, scope } = {}) => {
  return new Promise((resolve, reject) => {
    if (scope ? scope.cancelled : cancelled) return reject(cancelError());
    const computer = worker || new Worker(scriptURL(script), { type: "module", ...(MT.debugging ? { name: "debug" } : {}) });
    const owners = scope ? scope.stops : running;
    let settled = false;
    const settle = (fn, value) => {
      if (settled) return;
      settled = true;
      owners.delete(stop);
      try { computer.terminate(); } catch { /* already gone */ }
      fn(value);
    };
    const what = name || script;
    const fail = reason => settle(reject, reason instanceof Error ? reason : new Error(reason));
    const stop = () => fail(cancelError());
    owners.add(stop);
    computer.onmessage = response => {
      const data = response && response.data;
      if (data === "Error") return fail(what + " failed");
      if (data && typeof data === "object" && data.error) return fail(data.error);
      if (data && typeof data === "object" && Object.keys(data).length === 1 && typeof data.progress === "number") {
        if (onProgress) onProgress(data.progress);
        return;
      }
      settle(resolve, data);
    };
    computer.onerror = event => {
      if (event && event.preventDefault) event.preventDefault();
      fail((event && event.message) || what + " failed");
    };
    computer.onmessageerror = () => fail(what + " sent a reply that could not be read");
    try {
      computer.postMessage(message, transfer);
    } catch (error) {
      fail(error);
    }
  });
};

// The loading dialog's progress: the step being done and, where known, how
// far along it is (done of total). It is announced (the text is a live region).
MT.progress = (text, done, total) => {
  const label = document.getElementById("loading-progress-text");
  const bar = document.getElementById("loading-progress-bar");
  const wrap = document.getElementById("loading-progress");
  if (!label || !bar || !wrap) return;
  const known = typeof total === "number" && total > 0;
  const percent = known ? Math.max(0, Math.min(100, Math.round(100 * done / total))) : null;
  label.textContent = text + (known ? ` (${percent}%)` : "...");
  wrap.hidden = false;
  bar.classList.toggle("progress-bar-striped", !known);
  bar.classList.toggle("progress-bar-animated", !known);
  bar.style.width = known ? percent + "%" : "100%";
  bar.setAttribute("aria-valuenow", String(known ? percent : 0));
  const modal = document.getElementById("loading-information-modal");
  if (modal) modal.setAttribute("aria-busy", "true");
};
MT.progressDone = () => {
  const modal = document.getElementById("loading-information-modal");
  if (modal) modal.setAttribute("aria-busy", "false");
};
}
