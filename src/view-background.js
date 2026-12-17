// @ts-check
// Paints a view's background: the background color setting goes on the view's element, and
// optionally a second property (the contrast color, for the text and lines drawn on it) is set
// from another value (#615). Six views did this by hand, each with its own copy of the function.
//
// The view still subscribes to 'background-color-change' itself and calls this from its own
// redraw, since a view may need to do more after the color changes (the network redraws its
// overlays, the sequences redraw their canvas).

/**
 * @param {HTMLElement | SVGElement} element The element behind the view's content
 * @param {string} color The background color (the 'background-color' setting)
 * @param {{ property?: string, textProperty?: string, textColor?: string }} [options]
 *   `property` is the CSS property the color is set on: 'backgroundColor' by default, or
 *   'background' for a view that has always set the shorthand. `textProperty` and `textColor`
 *   set a second property, such as 'fill' on an SVG or 'color' on text, to the contrast color.
 */
export function paintBackground(element, color, { property = 'backgroundColor', textProperty, textColor } = {}) {
  /** @type {Record<string, string>} */
  const style = /** @type {any} */ (element.style);
  style[property] = color;
  if (textProperty) style[textProperty] = textColor ?? '';
}
