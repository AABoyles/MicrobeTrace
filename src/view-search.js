// @ts-check
// The search's current match in the views other than the network (#654). The search box
// (src/search.js) says which node it has moved to with its search-match-change event; the network
// centres that node and rings it (components/network/search-halo.js). The tree, the map, the
// table, the bubbles, the scatterplot and the Gantt chart each bring it into view in their own way
// and mark it, and these are the pieces they share: the event read as an ID, and the ring an SVG
// view draws around the node (two circles, dark inside light, so it shows on any colour; its
// pulse is CSS, which reduced motion stills, #191).

const SVG = 'http://www.w3.org/2000/svg';

/**
 * Calls `show` with the ID of the node the search has moved to, or null when it is cleared.
 * Returns what stops listening.
 * @param {{ on: (type: string, fn: (detail: any) => void) => () => void }} events
 * @param {(id: string | null) => void} show
 */
export function onSearchMatch(events, show) {
  return events.on('search-match-change', detail => show(detail && detail.id != null ? String(detail.id) : null));
}

/**
 * Rings a point of an SVG: puts the ring in `parent` (making it the first time) at x, y, around a
 * mark of radius r. It takes no pointer events, so the mark under it can still be clicked.
 * @param {Element} parent
 * @param {number} x
 * @param {number} y
 * @param {number} r
 * @returns {SVGGElement}
 */
export function placeRing(parent, x, y, r) {
  let ring = /** @type {SVGGElement | null} */ (parent.querySelector(':scope > .search-halo'));
  if (!ring) {
    ring = /** @type {SVGGElement} */ (document.createElementNS(SVG, 'g'));
    ring.setAttribute('class', 'search-halo');
    ring.setAttribute('aria-hidden', 'true');
    for (const part of ['outer', 'inner']) {
      const circle = document.createElementNS(SVG, 'circle');
      circle.setAttribute('class', 'search-halo-' + part);
      ring.append(circle);
    }
  }
  // (Last, so it is over the marks; appending moves it there if it is in already)
  if (ring.parentNode !== parent || ring.nextSibling) parent.append(ring);
  ring.setAttribute('transform', `translate(${x},${y})`);
  const radius = String(Math.max(2, r) + 4);
  ring.querySelectorAll('circle').forEach(circle => circle.setAttribute('r', radius));
  return ring;
}

/**
 * Takes the ring away from under `root`, if it has one
 * @param {ParentNode} root
 */
export function removeRing(root) {
  root.querySelectorAll('.search-halo').forEach(ring => ring.remove());
}

/**
 * Hides the ring under `root` while a picture of it is taken (an SVG export copies the element
 * as soon as it is handed over), and shows it again just after
 * @param {ParentNode} root
 */
export function hideRingForExport(root) {
  const rings = /** @type {SVGElement[]} */ (Array.from(root.querySelectorAll('.search-halo')));
  rings.forEach(ring => ring.setAttribute('display', 'none'));
  setTimeout(() => rings.forEach(ring => ring.removeAttribute('display')));
}
