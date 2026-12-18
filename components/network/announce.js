// @ts-check
// The network view's status region (#181): what the keyboard and the path tools (#589) say to a
// screen reader. Its own module so that both can import it without importing each other.

/**
 * Says text in the view's status region
 * @param {any} view
 * @param {string} text
 */
export function announce(view, text) {
  // (The same words again are still spoken: a no-break space makes them new)
  view.spoken = text === view.spoken.trim() ? text + '\u00a0' : text;
  view.live.textContent = view.spoken;
}
