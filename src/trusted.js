// @ts-check
// The one place the app makes HTML, and script URLs, from strings (#486).
//
// The page's CSP has `require-trusted-types-for 'script'`, so the browser
// refuses a plain string for innerHTML, insertAdjacentHTML, DOMParser, a
// script's src or a worker's URL: each wants a value made by a Trusted Types
// policy, and `trusted-types` lists the policies the page may make. The app
// makes one, "microbetrace", here. The policy object never leaves this module,
// so nothing else can ask it for anything; what this module exports takes only
//   - template literals written in the app's source, through the html tag below
//     (the values put into them become text and attribute values, never markup),
//   - the views' own HTML, components/NAME.html, which this module fetches itself
//     from the app's origin by a name that can only be a view's,
//   - a document parsed for reading only (DOMParser's documents run no script and
//     load nothing), which never joins the page, and
//   - script and worker URLs on the app's own origin, in the folders that hold
//     its code (which script-src 'self' requires anyway).
// So no loaded value (an ID, a field name, a session file) can become markup or code.
//
// Browsers without Trusted Types ignore the CSP directive, and get the strings.

/** @type {any} */
const types = typeof self !== 'undefined' ? /** @type {any} */ (self).trustedTypes : undefined;

const policy = types && types.createPolicy ? types.createPolicy('microbetrace', {
  createHTML: text => text,
  createScriptURL: url => {
    if (!ownScript(url)) throw new TypeError('Not one of the app\'s scripts: ' + url);
    return url;
  }
}) : null;

const trustHTML = text => policy ? policy.createHTML(text) : text;

// The libraries write a few strings to innerHTML themselves, which the CSP
// hands to the policy named "default". It accepts only
//   - text, with no "<", which can make no element or attribute: an empty
//     string to clear an element (d3, Tom Select's dropdown, Tabulator's cells
//     and placeholder), and Tabulator's cells and column titles, which it
//     escapes, or "&nbsp;" for an empty title,
//   - the exact markup Tom Select builds its menu from (getDom('<div>'),
//     getDom('<div role="listbox" tabindex="-1">') and its default
//     controlInput, '<input type="text" autocomplete="off" size="1" />'),
//     which holds no data, and
//   - the one <option> Tom Select writes for a chosen value the select has no
//     option for (updateOriginalInput), with its value and label escaped by it:
//     a value with no quote and a label with no "<" or ">" can't make anything
//     but that option.
// Anything else is refused, and the browser throws rather than parse it. The
// libraries' other markup is avoided by giving them elements instead: Tom
// Select's renders, Tabulator's sort arrow and placeholder, and html5sortable's
// table placeholder (src/ui.js) (#486).
const LIBRARY_MARKUP = new Set(['<div>', '<div role="listbox" tabindex="-1">', '<input type="text" autocomplete="off" size="1" />']);
const TOM_SELECT_OPTION = /^<option value="[^"<>]*">[^<>]*<\/option>$/;
if (types && types.createPolicy) {
  types.createPolicy('default', {
    createHTML: text => typeof text === 'string' && (!text.includes('<') || LIBRARY_MARKUP.has(text) || TOM_SELECT_OPTION.test(text)) ? text : null
  });
}

// Whether a URL is one of the app's scripts: on its origin, in the folders
// that hold its code (or the service worker, sw.js, at the top)
const SCRIPT_PATH = /^\/(?:[^?#]*\/)?(?:(?:src|components|workers|vendor|dist)\/[^?#]*\.m?js|sw\.js)$/;
function ownScript(url) {
  let parsed;
  try { parsed = new URL(url, self.location.href); } catch { return false; }
  if (parsed.origin !== self.location.origin) return false;
  // (The path under the page's own folder, which may not be the root)
  const base = new URL('.', self.location.href).pathname;
  return parsed.pathname.startsWith(base) && SCRIPT_PATH.test('/' + parsed.pathname.slice(base.length));
}

/**
 * A script or worker URL the CSP accepts: one of the app's own (#486)
 * @param {string} url
 * @returns {any}
 */
export function scriptURL(url) {
  return policy ? policy.createScriptURL(url) : url;
}

// The attributes a value may never be put into: they run code or load a URL
const UNSAFE_ATTRIBUTE = /^(?:on|href$|src$|srcdoc$|action$|formaction$|xlink:href$|style$)/i;
const MARKER = 'mt-slot-';
const SLOT = new RegExp(MARKER + '(\\d+)-', 'g');

/**
 * Builds a DocumentFragment from a template literal in the app's source:
 * html`<td class="x">${value}</td>`. The literal's own text is the markup; each
 * value is put in as text (or, inside an attribute's quotes, as part of its
 * value), and a Node, or an array of Nodes and strings, is put in as it is.
 * A value can't name a tag or an attribute, and can't go into an attribute that
 * runs code or loads a URL. Only a template literal is accepted: its strings are
 * a frozen array with a raw copy, which no loaded value is (#486).
 * @param {TemplateStringsArray} strings
 * @param {...any} values
 * @returns {DocumentFragment}
 */
export function html(strings, ...values) {
  if (!Array.isArray(strings) || !Object.isFrozen(strings) || !Array.isArray(/** @type {any} */ (strings).raw)) {
    throw new TypeError('html takes a template literal');
  }
  const template = document.createElement('template');
  template.innerHTML = trustHTML(strings.reduce((markup, text, i) => markup + MARKER + (i - 1) + '-' + text));
  const content = template.content;
  const walker = document.createTreeWalker(content, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  const texts = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === Node.TEXT_NODE) {
      if (node.nodeValue.includes(MARKER)) texts.push(node);
      continue;
    }
    const element = /** @type {Element} */ (node);
    if (element.localName.includes(MARKER)) throw new TypeError('A value can\'t name a tag');
    for (const attribute of Array.from(element.attributes)) {
      if (attribute.name.includes(MARKER)) throw new TypeError('A value can\'t name an attribute');
      if (!attribute.value.includes(MARKER)) continue;
      if (UNSAFE_ATTRIBUTE.test(attribute.name)) throw new TypeError('A value can\'t go in ' + attribute.name);
      attribute.value = attribute.value.replace(SLOT, (_, i) => String(values[+i] ?? ''));
    }
  }
  for (const node of texts) {
    const parts = node.nodeValue.split(SLOT);
    // (Split by a pattern with a group: text, index, text, index, ..., text)
    node.replaceWith(...parts.flatMap((part, i) => i % 2 ? nodesOf(values[+part]) : part ? [part] : []));
  }
  return content;
}

// What a value in a text position becomes: a Node as it is, nothing for null,
// an array's items in turn, anything else as text
const nodesOf = value => value == null || value === false ? [] : value instanceof Node ? [value]
  : Array.isArray(value) ? value.flatMap(nodesOf) : [String(value)];

/**
 * Fetches a view's HTML, components/NAME.html, from the app's origin, as the
 * HTML the CSP accepts. A view name is letters, digits and underscores, so it
 * can only name a file in components/. Rejects if the file can't be fetched or
 * the server answers with a page rather than a view (#486).
 * @param {string} view
 * @returns {Promise<any>}
 */
export function fetchViewHTML(view) {
  if (!/^[a-z0-9_]+$/i.test(view)) return Promise.reject(new TypeError('Not a view: ' + view));
  return fetch('components/' + view + '.html').then(response => {
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return response.text();
  }).then(text => {
    // (A server answering an unknown path with the app shell)
    if (/^\s*<!doctype/i.test(text)) throw new Error('Not a view');
    return trustHTML(text);
  });
}

/**
 * Parses text into a document to read, never to show: DOMParser's documents
 * have no window, so they run no script and load nothing, and this one never
 * joins the page (#486). For reading a file's markup, such as a Gephi SVG.
 * @param {string} text
 * @param {DOMParserSupportedType} type
 * @returns {Document}
 */
export function parseInert(text, type) {
  return new DOMParser().parseFromString(trustHTML(text), type);
}
