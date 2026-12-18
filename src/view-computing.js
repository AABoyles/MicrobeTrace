// @ts-check
// A view's own computation, with its progress, Cancel and Retry (MT.viewComputing, #293), split
// from common.js (#667).
//
// An ES module (#323) that adds to MT: installViewComputing(MT, _env), which createMT in
// common.js calls (#341). It uses these MT names from the other files at run time, through MT:
//   work.js: workScope
// document it reads as a global. The body of the installer is not indented, as createMT's isn't.
import { html } from './trusted.js';

export function installViewComputing(MT, _env) {

// A view's own computation (#293), shown in the view: "Computing the tree..."
// with its progress where the worker reports it, and a Cancel that stops the
// workers this computation started (its scope), not Launch's or another
// view's. Cancelled or failed, the view says so and offers Retry, which runs
// the same work again. The text is a live region, as the loading dialog's is.
// MT.viewComputing(root, what) returns { run, stop, destroy }: run(work, done)
// calls work(scope, onProgress), which returns the result or a promise of it,
// and then done(result), unless the run was cancelled, superseded (by a later
// run or stop) or the view closed. stop() ends the current run without a message.
MT.viewComputing = (root, what) => {
  const box = document.createElement("div");
  box.className = "view-computing";
  box.append(html`<p class="visually-hidden" role="status" aria-live="polite"></p>
    <div class="view-computing-card" hidden>
      <p class="view-computing-text" aria-hidden="true"></p>
      <div class="progress view-computing-progress">
        <div class="progress-bar progress-bar-striped progress-bar-animated" role="progressbar" aria-label="Progress" aria-valuemin="0" aria-valuemax="100"></div>
      </div>
      <div class="view-computing-actions">
        <button type="button" class="btn btn-secondary btn-sm view-computing-cancel">Cancel</button>
        <button type="button" class="btn btn-primary btn-sm view-computing-retry" hidden>Retry</button>
      </div>
    </div>`);
  root.append(box);
  const status = box.querySelector('[role="status"]');
  const card = /** @type {HTMLElement} */ (box.querySelector(".view-computing-card"));
  const text = box.querySelector(".view-computing-text");
  const bar = /** @type {HTMLElement} */ (box.querySelector(".progress-bar"));
  // (Set here, not in a style attribute, which the CSP's style-src refuses, #488)
  bar.style.width = "100%";
  const cancelButton = /** @type {HTMLElement} */ (box.querySelector(".view-computing-cancel"));
  const retryButton = /** @type {HTMLElement} */ (box.querySelector(".view-computing-retry"));
  let current = null, last = null, destroyed = false, announced = -1;

  // mode: "busy" (Cancel), "stopped" (Retry) or "idle" (nothing shown)
  const setState = (message, mode) => {
    const focused = /** @type {HTMLElement | null} */ (box.contains(document.activeElement) ? document.activeElement : null);
    card.hidden = mode === "idle";
    cancelButton.hidden = mode !== "busy";
    retryButton.hidden = mode !== "stopped";
    bar.parentElement.hidden = mode !== "busy";
    text.textContent = message;
    status.textContent = message;
    // Focus can't stay on a control that's gone: move it to the one that replaces it
    if (focused && (card.hidden || focused.hidden)) {
      const next = mode === "stopped" ? retryButton : mode === "busy" ? cancelButton : root.querySelector(".view-controls button");
      if (next) next.focus();
    }
  };
  // The live region is told each tenth of the way, not at every step
  const progressTo = fraction => {
    const percent = Math.max(0, Math.min(100, Math.round(100 * fraction)));
    bar.classList.remove("progress-bar-striped", "progress-bar-animated");
    bar.style.width = percent + "%";
    bar.setAttribute("aria-valuenow", String(percent));
    text.textContent = `Computing ${what} (${percent}%)...`;
    if (Math.floor(percent / 10) !== announced) {
      announced = Math.floor(percent / 10);
      status.textContent = `Computing ${what} (${percent}%)...`;
    }
  };

  const stop = () => {
    const was = current;
    current = null;
    if (was) was.cancel();
    setState("", "idle");
  };
  const run = (work, done = /** @type {(result?: any) => void} */ (() => {})) => {
    if (destroyed) return Promise.resolve();
    if (current) {
      const superseded = current;
      current = null;
      superseded.cancel();
    }
    const scope = current = MT.workScope();
    last = { work, done };
    const computing = `Computing ${what}`;
    announced = -1;
    setState(computing + "...", "busy");
    // Until the worker reports a fraction, the bar says only that work is going on
    bar.classList.add("progress-bar-striped", "progress-bar-animated");
    bar.style.width = "100%";
    bar.removeAttribute("aria-valuenow");
    return Promise.resolve()
      .then(() => work(scope, fraction => { if (scope === current) progressTo(fraction); }))
      .then(result => {
        if (scope !== current) return;
        done(result);
        current = null;
        setState("", "idle");
      })
      .catch(error => {
        if (scope !== current) return;
        current = null;
        if (scope.cancelled || (error && error.cancelled)) return setState(`${computing} was cancelled.`, "stopped");
        console.error(error);
        const reason = ((error && error.message) || "" + error).replace(/\.$/, "");
        setState(`Couldn't compute ${what}: ${reason}.`, "stopped");
      });
  };
  cancelButton.addEventListener("click", () => { if (current) current.cancel(); });
  retryButton.addEventListener("click", () => { if (last) run(last.work, last.done); });

  return {
    run,
    stop,
    destroy() {
      destroyed = true;
      stop();
      box.remove();
    }
  };
};
}
