// @ts-check
// Animates a quick, synchronous change to the page with a view transition
// (#491): the browser snapshots the page, runs the change, and crossfades to
// the new look. Where the browser has no view transitions, or the user asked
// for less motion (#191), the change just runs at once, so everything that
// depends on it behaves the same either way.
//
// Use it only for a change that is cheap and that nothing measures straight
// after: a transition holds the change back until the browser has taken its
// snapshot (a frame or so), so it must not wrap work that can take long, mount
// a view that draws a canvas, or resize what views measure.

const reduced = () => !!(globalThis.matchMedia && globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches);

// Runs `update`, animated if it can be. An error from `update` is thrown to the
// caller when it ran at once, and otherwise reported to the console, never lost
// with the transition. A transition that is skipped (the page was hidden, or
// another began) still runs `update`.
export function transition(update) {
  const doc = globalThis.document;
  if (!doc || typeof doc.startViewTransition !== 'function' || reduced()) return update();
  const started = doc.startViewTransition(() => update());
  // ready and finished reject when the transition is skipped, which is not an
  // error; updateCallbackDone rejects only when `update` threw
  started.ready.catch(() => {});
  started.finished.catch(() => {});
  started.updateCallbackDone.catch(error => { console.error(error); });
}
