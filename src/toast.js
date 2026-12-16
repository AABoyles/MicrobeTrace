// @ts-check
// The life of one toast, in place of Bootstrap's Toast (#565): shown with `.show` (which
// Bootstrap's CSS needs to display it), hidden by a timer that stops while the pointer
// or the keyboard focus is in it, and gone for good when it is hidden.

/**
 * @param {HTMLElement} el the toast, already in the page
 * @param {number} delay milliseconds before it hides itself; 0 keeps it until it is dismissed
 * @param {() => void} onHidden told each time it hides
 * @returns {{ show: () => void, hide: () => void }}
 */
export function toastLifecycle(el, delay, onHidden) {
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  let held = false;
  const clear = () => { clearTimeout(timer); timer = undefined; };
  const arm = () => {
    clear();
    if (delay > 0 && !held) timer = setTimeout(hide, delay);
  };
  function hide() {
    clear();
    if (!el.classList.contains('show')) return;
    el.classList.remove('show');
    onHidden();
  }
  // Leaving restarts the whole delay, as it did with Bootstrap, so a toast read in full
  // is not cut off a moment after the pointer moves away
  const hold = (/** @type {boolean} */ on) => () => {
    held = on;
    if (on) clear(); else arm();
  };
  el.addEventListener('mouseenter', hold(true));
  el.addEventListener('mouseleave', hold(false));
  el.addEventListener('focusin', hold(true));
  el.addEventListener('focusout', hold(false));
  return {
    show() {
      el.classList.add('show');
      arm();
    },
    hide
  };
}
