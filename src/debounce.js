// @ts-check
// Runs a function once for a run of calls close together: at the first call of
// the run, and again at its end if there were more. The threshold's arrow keys
// and spinner change it a step at a time, and each change recomputed the
// visible links and redrew the network, for seconds at 10,000 nodes (#416).

/**
 * @param {() => void} fn
 * @param {number} wait milliseconds without a call that end a run
 * @returns {(() => void) & { cancel: () => void }}
 */
export function debounce(fn, wait) {
  /** @type {ReturnType<typeof setTimeout> | null} */
  let timer = null;
  let pending = false;
  const end = () => {
    timer = null;
    if (!pending) return;
    pending = false;
    // (Running it starts another run, so a call just after it waits too)
    timer = setTimeout(end, wait);
    fn();
  };
  const call = () => {
    if (timer) {
      pending = true;
      clearTimeout(timer);
      timer = setTimeout(end, wait);
      return;
    }
    timer = setTimeout(end, wait);
    fn();
  };
  call.cancel = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    pending = false;
  };
  return call;
}
