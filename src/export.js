// @ts-check
// Export: file names, tables, plots, images, CSV and SVG.
//
// Default and clean file names, the table export menu, SVG and plot
// images, saving a Blob, CSV, and the HIVTRACE export.
//
// An ES module (#323) that adds to MT: installX(MT, env), which createMT in common.js calls
// (#341). It uses these MT names from the other files at run time, through MT:
//   common.js: today
//   links-clusters.js: getVisibleLinks
//   ui.js: titleize
// It reads the session and temp (and the layout) from env, which is self on the page and a
// fake in tests; the browser and library globals (document, Worker, d3, ...) it reads bare.
// The body of the installer is not indented, so that the diff of the change that wrapped it
// stays small.

import { scriptURL } from './trusted.js';
import { setCollapse } from './collapse.js';

// A file name as typed, made safe to save: characters no file system takes
// are dropped, and an extension that will be added anyway (or one of
// `extensions` that was typed) is stripped, so figure.png does not become
// figure.png.png. An empty result falls back to `fallback`.

export function installExport(MT, env) {
MT.cleanFilename = (name, extensions = [], fallback = 'microbetrace-' + MT.today()) => {
  let clean = String(name || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').trim();
  const typed = /\.([A-Za-z0-9]+)$/.exec(clean);
  if (typed && extensions.includes(typed[1].toLowerCase())) clean = clean.slice(0, -typed[0].length).trim();
  clean = clean.replace(/^\.+/, '').trim();
  return clean || fallback;
};

// A filename field that suggests a name each time its dialog opens:
// microbetrace-<what>-<today>, or microbetrace-<today>, where what() names
// what's saved. A name typed in is kept.
MT.defaultFilename = (field, what = () => '') => {
  field.closest('.modal').addEventListener('dialog-show', () => {
    if (field.value && field.value !== field.dataset.suggested) return;
    field.value = field.dataset.suggested = ['microbetrace', what(), MT.today()].filter(Boolean).join('-');
  });
};

// What an export dialog inside a view suggests calling the file: the view's
// name, e.g. graph
const exportName = root => {
  const item = env.layout.contentItems.find(item => item.container.element.contains(root));
  return item ? MT.viewTitle(item.componentType, item.instance).toLowerCase().replace(/[^a-z0-9]+/g, '-') : '';
};

// The actions of export dialogs, by the view's root element: the file types a
// dialog offers, and run({filetype, filename, scale, quality}), which its
// button runs too. WebMCP's export_view runs it, so it needn't click the dialog.
const exporters = new WeakMap();
// A file type's library (the spreadsheet one, say) is fetched when it is first used (#324)
const exportFailed = error => {
  console.error(error);
  MT.toast.error("The file couldn't be made: " + error.message + ". Check your connection and try again.");
};
const optionsOf = select => Array.from(select.options).map(o => ({ value: o.value, label: o.textContent.trim() }));
MT.exporterOf = root => exporters.get(root) || null;

// Wires a table view's export dialog: a filename field (export-filename), a
// file type menu (export-filetype) and an .export-button. `formats` maps each
// file type to a function that saves the file, given the filename.
MT.tableExport = (root, formats) => {
  const field = name => root.querySelector(`[name="${name}"]`);
  MT.defaultFilename(field('export-filename'), () => exportName(root));
  // Resolves to the base name used (the filename without its extension)
  const run = async ({ filetype, filename }) => {
    const name = filename === undefined ? field('export-filename').value || 'microbetrace-' + exportName(root) : filename;
    await formats[filetype](name);
    return name;
  };
  exporters.set(root, { types: optionsOf(field('export-filetype')), run });
  root.querySelector('.export-button').addEventListener('click', () => {
    run({ filetype: field('export-filetype').value, filename: field('export-filename').value }).catch(exportFailed);
  });
};

// Loads a script once, on demand: the promise is cached by URL, and a failed
// load is forgotten so it can be tried again
const scripts = {};
MT.loadScript = src => scripts[src] || (scripts[src] = new Promise((resolve, reject) => {
  const script = document.createElement('script');
  script.src = scriptURL(src);
  script.onload = resolve;
  script.onerror = () => {
    delete scripts[src];
    script.remove();
    reject(new Error('Could not load ' + src));
  };
  document.head.appendChild(script);
}));

// The libraries that are not in the page's first bundle (one per lazy bundle in
// scripts/bundle.js) are fetched the first time something needs one (#324). A bundle's
// global tells whether it is already there (a test page, or an older script, may have put
// it there). The promise is cached, so asking again, or from several views, loads it once.
//
// A bundle's file name holds a hash of its content (#355), so its name is read from
// dist/bundles.json, which bundle.js writes: that is fetched once, and a failed read is
// forgotten, as a failed load is.
const LIBRARY_GLOBALS = { xlsx: 'XLSX', sankey: 'd3Sankey', tree: 'TidyTree', alignment: 'alignmentViewer', geo: 'd3Geo', force: 'd3Force' };
let bundleFiles = null;
const readBundleFiles = () => bundleFiles || (bundleFiles = fetch('dist/bundles.json')
  .then(response => {
    if (!response.ok) throw new Error('Could not load dist/bundles.json');
    return response.json();
  })
  .catch(error => {
    bundleFiles = null;
    throw error;
  }));
MT.loadLibrary = name => {
  if (!LIBRARY_GLOBALS[name]) return Promise.reject(new Error('There is no library bundle named ' + name));
  return readBundleFiles().then(files => env[LIBRARY_GLOBALS[name]] ? null : MT.loadScript('dist/' + files[name].js)).then(() => {});
};

// Wires the export dialog of a view drawn as an SVG. The dialog (inside root)
// has fields named export-filename, -filetype, -scale and -quality,
// an .export-advanced-button, an .export-dimensions readout and an .export-button. Image formats save getSVG(); `formats`
// maps other file types to functions that save them, given the filename.
MT.svgExport = (root, getSVG, settings, formats = {}, done) => {
  const $ = selector => root.querySelector(selector);
  const field = name => $(`[name="${name}"]`);
  const modal = $('.export-button').closest('.modal');
  MT.defaultFilename(field('export-filename'), () => exportName(root));
  const advancedButton = $('.export-advanced-button');
  const advanced = $(advancedButton.dataset.bsTarget);
  field('export-filetype').addEventListener('change', e => {
    const image = ['png', 'jpeg', 'webp'].includes(e.target.value);
    advancedButton.hidden = !image;
    if (!image) setCollapse(advanced, false);
  });
  const showDimensions = () => {
    const scale = parseFloat(field('export-scale').value);
    $('.export-dimensions').textContent = Math.round(root.clientWidth * scale) + 'x' + Math.round(root.clientHeight * scale) + 'px';
  };
  field('export-scale').addEventListener('input', showDimensions);
  modal.addEventListener('dialog-show', showDimensions);

  // Saves the file; resolves to its base name. A filename of undefined is the dialog's own field.
  /** @param {{ filetype: string, filename: string, scale?: number, quality?: number }} options */
  const run = async ({ filetype, filename, scale, quality }) => {
    const name = MT.cleanFilename(filename === undefined ? field('export-filename').value : filename, [filetype, 'jpg', 'png', 'jpeg', 'webp', 'svg'], ['microbetrace', exportName(root), MT.today()].filter(Boolean).join('-'));
    if (formats[filetype]) {
      await formats[filetype](name);
      return name;
    }
    const svg = getSVG();
    if (filetype === 'svg') {
      MT.exportBlob(MT.unparseSVG(svg), 'image/svg+xml', name + '.' + filetype);
      if (done) done(svg);
    } else {
      // (The dialog's own scale and quality unless given)
      await MT.svgImage(svg, {
        scale: scale === undefined ? parseFloat(field('export-scale').value) : scale,
        backgroundColor: settings.get('background-color'),
        type: 'image/' + filetype,
        quality: quality === undefined ? parseFloat(field('export-quality').value) : quality
      }).then(blob => MT.saveImage(blob, name + '.' + filetype), error => {
        console.error(error);
        MT.toast.error('The image could not be made (' + error.message + '). Try a smaller scale.');
      }).finally(() => {
        if (done) done(svg);
      });
    }
    return name;
  };
  // The SVG file's text, as the dialog would save it, for the analysis report's figures (#453)
  const svgText = () => {
    const svg = getSVG();
    try {
      return MT.unparseSVG(svg);
    } finally {
      if (done) done(svg);
    }
  };
  exporters.set(root, { types: optionsOf(field('export-filetype')), run, svg: svgText });
  $('.export-button').addEventListener('click', () => {
    run({ filetype: field('export-filetype').value, filename: field('export-filename').value }).catch(exportFailed);
  });
};

// Downloads a Blob as a file
MT.saveAs = (blob, filename) => {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Some browsers read the URL after the click returns
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
};

// Saves text as a UTF-8 file of the given type (a MIME type such as 'text/csv'),
// the way every export of text does; MT.saveAs does the download
MT.exportBlob = (text, type, filename) => MT.saveAs(new Blob([text], { type: type + ';charset=utf-8' }), filename);

// Papa.unparse with the settings every export needs. escapeFormulae stops a
// cell such as =HYPERLINK(...) from being evaluated when a spreadsheet opens
// the file. Rows that are objects get the union of their keys as columns, in
// first-seen order (Papa would use the first row's alone), unless opts.columns
// says otherwise. Rows that are arrays, or {fields, data}, pass through.
MT.toCSV = (rows, opts = {}) => {
  /** @type {any} */
  // (Leading white space is skipped too: a spreadsheet can evaluate " =cmd" as a formula, #599)
  const config = { escapeFormulae: /^(?:\s*[=+\-@]|[\t\r])/, ...opts };
  if (Array.isArray(rows) && !config.columns && rows.some(r => r && typeof r === 'object' && !Array.isArray(r))) {
    const seen = new Set();
    rows.forEach(r => { if (r && typeof r === 'object') Object.keys(r).forEach(k => seen.add(k)); });
    config.columns = Array.from(seen);
  }
  return Papa.unparse(rows, config);
};

// Saves an image Blob; a null one (canvas.toBlob gives null for a canvas too
// large to encode) is reported to the user instead of thrown.
MT.saveImage = (blob, filename) => {
  if (!blob) {
    MT.toast.error('The image could not be made. It may be too large: try a smaller scale.');
    return false;
  }
  MT.saveAs(blob, filename);
  return true;
};

// Loads an image, crossOrigin so that drawing it leaves a canvas readable.
// Resolves to null if it doesn't load.
const loadImage = src => new Promise(resolve => {
  const image = new Image();
  image.crossOrigin = 'anonymous';
  image.onload = () => resolve(image);
  image.onerror = () => resolve(null);
  image.src = src;
});

const blobToDataURL = blob => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = reject;
  reader.readAsDataURL(blob);
});

// Draws an SVG element as a raster image, as a Blob. An SVG drawn as an
// image can't reach the page, so the stylesheet rules that apply inside it
// and the images it links are copied into it first.
MT.svgImage = async (svg, { scale = 1, backgroundColor, type = 'image/png', quality } = /** @type {any} */ ({})) => {
  const box = svg.getBoundingClientRect();
  const width = box.width || parseFloat(svg.getAttribute('width')), height = box.height || parseFloat(svg.getAttribute('height'));
  const copy = svg.cloneNode(true);
  copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  if (!copy.getAttribute('viewBox')) copy.setAttribute('viewBox', `0 0 ${width} ${height}`);
  copy.setAttribute('width', width * scale);
  copy.setAttribute('height', height * scale);

  // The rules go through the same copyRules an SVG export uses, so a rule inside a grouping
  // rule reaches both (#693). The image matches each selector against the SVG in the page,
  // as it always has: it is drawn by the browser, which handles any selector it can match,
  // and it also draws HTML views put in a foreignObject (get-view-image.js).
  const css = pageRules(svg, selector => {
    try {
      return Boolean(svg.matches(selector) || svg.querySelector(selector));
    } catch {
      return false; // a selector this browser can't match, like ::-moz-
    }
  });
  if (css) {
    const style = document.createElementNS('http://www.w3.org/2000/svg', 'style');
    style.textContent = css;
    copy.insertBefore(style, copy.firstChild);
  }

  await Promise.all(Array.from(copy.querySelectorAll('image')).map(async image => {
    const href = image.getAttribute('href') || image.getAttribute('xlink:href');
    if (!href || href.startsWith('data:')) return;
    try {
      const data = await blobToDataURL(await (await fetch(href)).blob());
      image.setAttribute('href', data);
      image.removeAttribute('xlink:href');
    } catch {
      image.remove();
    }
  }));

  // A data URL, since the page's Content Security Policy refuses blob: images
  const image = await loadImage('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(copy)));
  if (!image) throw new Error('The SVG could not be drawn');
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const context = canvas.getContext('2d');
  if (backgroundColor) {
    context.fillStyle = backgroundColor;
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return new Promise(resolve => canvas.toBlob(resolve, type, quality));
};

// The simple selectors a selector is made of, as the keys the copied rules are matched
// by: '#id', '.class' and a lower-case tag name. An escaped character in a name is
// unescaped, so '#a\.b' is the id 'a.b'. Returns null for text this does not evaluate,
// so the rule is left out rather than guessed at (#383).
const selectorKeys = text => {
  const keys = [];
  const leftover = text.replace(/([.#])((?:\\.|[\w-])+)|([a-zA-Z][\w-]*)|\*|[\s>+~]/g, (m, mark, name, tag) => {
    if (mark) keys.push(mark + name.replace(/\\(.)/g, '$1'));
    else if (tag) keys.push(tag.toLowerCase());
    return '';
  });
  return leftover ? null : keys;
};

// Whether one selector of a rule applies to the SVG. Every key must be in the Set `present`
// (so .nodes does not match .node, and #ab not #a). A selector with a :not(...) is then
// checked element by element against `elements` (the SVG and its descendants): the keys
// as a set cannot say that :not(caption) is false for a table's rows when the table has a
// caption. Other pseudo-classes such as :hover are ignored, since they don't keep a rule
// out of an export, and attribute selectors and pseudo-elements are left out.
const selectorApplies = (selector, present, elements) => {
  if (/::|\[/.test(selector)) return false;
  const rest = selector.replace(/:not\([^()]*\)/gi, ' ').replace(/:[\w-]+(\([^()]*\))?/g, ' ');
  const keys = selectorKeys(rest);
  if (!keys || keys.length === 0 || !keys.every(k => present.has(k))) return false;
  if (!/:not\(/i.test(selector)) return true;
  const domSelector = selector.replace(/:(?!not\()[\w-]+(\([^()]*\))?/gi, '');
  return elements.some(el => {
    try {
      return el.matches(domSelector);
    } catch {
      return false;
    }
  });
};

// The CSS text of the rules in cssRules that style something in the SVG. A grouping rule
// (@media, @supports, @layer) is kept as a wrapper around the rules that match, and dropped
// when none do. A rule with a selector list keeps only the selectors that apply. An @import
// is followed into the sheet it imports, wrapped in its media, supports and layer (#693).
//
// An @scope rule names a scope root that is outside the exported file, so kept as it is its
// rules would match nothing there. When the SVG is inside the scope root its rules apply to
// the SVG, so they are copied without the wrapper (they still match by their own selectors);
// when it is not, the rule is dropped. A scope with a lower limit becomes @scope (:root) to
// (limit), the file's root standing in for the scope root, so the limit still holds (#693).
const copyRules = (cssRules, applies, svg) => {
  let css = '';
  for (const rule of cssRules) {
    if (rule.selectorText) {
      const selectors = rule.selectorText.split(',').map(s => s.trim()).filter(applies);
      if (selectors.length) css += `${selectors.join(', ')} { ${rule.style.cssText} }\n`;
    } else if (rule.styleSheet) {
      let imported;
      try {
        imported = rule.styleSheet.cssRules;
      } catch {
        continue; // another origin's
      }
      let inner = copyRules(imported || [], applies, svg);
      if (!inner) continue;
      const media = rule.media && rule.media.mediaText;
      if (media) inner = `@media ${media} {\n${inner}}\n`;
      if (rule.supportsText) inner = `@supports ${rule.supportsText} {\n${inner}}\n`;
      if (typeof rule.layerName === 'string') inner = rule.layerName ? `@layer ${rule.layerName} {\n${inner}}\n` : `@layer {\n${inner}}\n`;
      css += inner;
    } else if (rule.cssRules && 'start' in rule && 'end' in rule) {
      if (!inScope(rule, svg)) continue;
      const inner = copyRules(rule.cssRules, applies, svg);
      if (inner) css += rule.end ? `@scope (:root) to (${rule.end}) {\n${inner}}\n` : inner;
    } else if (rule.cssRules) {
      const inner = copyRules(rule.cssRules, applies, svg);
      if (inner) css += `${rule.cssText.slice(0, rule.cssText.indexOf('{')).trim()} {\n${inner}}\n`;
    }
  }
  return css;
};

// Whether the SVG is inside the scope root of an @scope rule, and not past its lower limit:
// the root is the nearest ancestor (or the SVG itself) that matches the rule's start, or,
// for an @scope with no start, the parent of the <style> that holds it.
const inScope = (rule, svg) => {
  let root;
  try {
    if (rule.start) root = svg.closest(rule.start);
    else {
      const owner = rule.parentStyleSheet && rule.parentStyleSheet.ownerNode;
      root = owner && owner.parentElement && owner.parentElement.contains(svg) ? owner.parentElement : null;
    }
    if (!root) return false;
    // A limit between the root and the SVG takes the SVG out of the scope
    const limit = rule.end ? svg.closest(rule.end) : null;
    return !(limit && limit !== root && root.contains(limit));
  } catch {
    return false; // a selector this browser can't match
  }
};

// The CSS text of the page's rules that style something in the SVG, for an export that has
// no page to read them from: an SVG file (unparseSVG) or an image drawn from one (svgImage).
// Both go through copyRules, so a rule inside @media, @layer, @import or @scope reaches one
// only if it reaches the other (#693). `applies(selector)` says whether one selector of a
// rule is copied; by default it is selectorApplies, which reads the selector itself.
const pageRules = (svgNode, applies) => {

  // The SVG and all its descendants (HTML inside foreignObject included), and the ids,
  // classes and tag names they have, in the form selectorKeys reads them. The page's html
  // and body are left out of the tags: the body in a foreignObject is only a wrapper, and
  // the page's body rules (layout, user-select) would otherwise lay it out (#383).
  const elements = [svgNode, ...svgNode.getElementsByTagName("*")];
  const present = new Set();
  for (const el of elements) {
    if (el.id) present.add('#' + el.id);
    for (const c of el.classList) present.add('.' + c);
    const tag = el.localName.toLowerCase();
    if (tag !== 'html' && tag !== 'body') present.add(tag);
  }
  applies ||= selector => selectorApplies(selector, present, elements);

  let css = '';
  for (const sheet of document.styleSheets) {
    let cssRules;
    try {
      cssRules = sheet.cssRules;
    } catch (e) {
      if (e.name !== "SecurityError") throw e; // for Firefox
      continue;
    }
    if (cssRules) css += copyRules(cssRules, applies, svgNode);
  }
  return css;
};

// The SVG's markup as a standalone file, with the page's styles that apply to it. The SVG is left
// as it was: several views pass the one on screen, which would otherwise keep each export's
// <style> and repeat the CSS in every later export (#389).
MT.unparseSVG = svgNode => {

  // Text takes the page's font (#110). It is resolved here, since the file has no page
  // stylesheet to read it from, and only the font properties are set, not the body's layout.
  const body = getComputedStyle(document.body);
  let extractedCSSText = `text { font-family: ${body.fontFamily}; font-size: ${body.fontSize}; font-weight: ${body.fontWeight}; font-style: ${body.fontStyle}; }\n`;
  extractedCSSText += pageRules(svgNode);

  extractedCSSText += ".nodes path.selected { stroke: rgb(255, 131, 0); stroke-width: 4px; }";  // issue #201

  // The copied rules may use the page's custom properties (Bootstrap's --bs-*, the app's
  // --mt-*), which a standalone file does not have. Each one used, including in fallbacks,
  // gets its value here: the SVG's own (which inherits the page's), else the page's root.
  const svgStyle = getComputedStyle(svgNode), rootStyle = getComputedStyle(document.documentElement);
  const names = new Set(Array.from(extractedCSSText.matchAll(/var\(\s*(--[\w-]+)/g), m => m[1]));
  const declarations = [];
  for (const name of names) {
    const value = svgStyle.getPropertyValue(name).trim() || rootStyle.getPropertyValue(name).trim();
    if (value) declarations.push(`${name}: ${value};`);
  }
  if (declarations.length) extractedCSSText = `svg { ${declarations.join(' ')} }\n` + extractedCSSText;

  // The style goes into a copy: a <style> inserted into the live SVG would be applied by
  // the page, which the CSP forbids (#488)
  const copy = svgNode.cloneNode(true);
  const styleElement = document.createElement("style");
  styleElement.setAttribute("type", "text/css");
  styleElement.textContent = extractedCSSText;
  copy.insertBefore(styleElement, copy.hasChildNodes() ? copy.children[0] : null);
  return new XMLSerializer().serializeToString(copy);
};

MT.exportHIVTRACE = () => {
  let links = MT.getVisibleLinks();
  let geneticLinks = links.filter(l => l.origin.includes("Genetic Distance"));
  let sequences = new Set(
    geneticLinks.map(l => l.source).concat(
    geneticLinks.map(l => l.target))
  ).size;
  // Clusters are groups of at least two visible nodes: a singleton is no cluster, and a
  // cluster the timeline or a filter has emptied is not there (#413)
  const sizes = new Map();
  MT.getVisibleNodes().forEach(d => sizes.set(d.cluster, (sizes.get(d.cluster) || 0) + 1));
  const clusterSizes = Array.from(sizes.values()).filter(n => MT.isCluster(n));
  // Edges whose direction is known, and why the rest are not: derived from the data. A
  // link between nodes without a date in the timeline's date field cannot be directed by
  // date. No date field means no reason is known, so none is given (#413).
  const dateField = MT.settings.get("timeline-date-field");
  const hasDate = id => {
    const node = MT.nodeById(id);
    const v = node && node[dateField];
    return v != null && v !== "";
  };
  // Each node's place in the node list, which HIV-TRACE's edges name their ends by (-1 for none)
  const positions = new Map();
  env.session.data.nodes.forEach((d, i) => { if (!positions.has(String(d._id))) positions.set(String(d._id), i); });
  const position = id => positions.has(String(id)) ? positions.get(String(id)) : -1;
  const directed = links.filter(l => l.directed).length;
  const reasons = {};
  if (dateField && dateField !== "None") {
    const missing = links.filter(l => !l.directed && !(hasDate(l.source) && hasDate(l.target))).length;
    if (missing) reasons["Missing dates"] = missing;
  }
  let pas = {};
  env.session.data.nodes.forEach(d => {
    Object.keys(d).forEach(key => {
      if (pas[key]) return;
      pas[key] = {
        label: key,
        type: MT.titleize(typeof d[key])
      };
    });
  });
  return JSON.stringify(
    {
      trace_results: {
        // Clusters count their members as `nodes` (MT.tagClusters, #382)
        "Cluster sizes": clusterSizes,
        Degrees: {
          Distribution: [],
          Model: "Waring",
          fitted: [],
          rho: 0,
          "rho CI": [-1, 1]
        },
        "Directed Edges": {
          Count: directed,
          "Reasons for unresolved directions": reasons
        },
        "Edge Stages": {},
        Edges: links.map(l => ({
          attributes: ["BULK"],
          directed: false,
          length: l[MT.settings.get("link-sort-variable")],
          removed: false,
          sequences: [l.source, l.target],
          source: position(l.source),
          support: 0,
          target: position(l.target)
        })),
        "HIV Stages": {
          "A-1": 0,
          "A-2": 0,
          "A-3": 0,
          Chronic: env.session.data.nodes.length,
          "E-1": 0,
          "E-2": 0,
          "E-3": 0
        },
        "Multiple sequences": {
          "Followup, days": null,
          "Subjects with": 0
        },
        "Network Summary": {
          Clusters: clusterSizes.length,
          Edges: links.length,
          Nodes: env.session.data.nodes.length,
          "Sequences used to make links": sequences
        },
        Nodes: env.session.data.nodes.map(d => ({
          attributes: [],
          baseline: null,
          cluster: d.cluster,
          edi: null,
          id: d._id,
          patient_attributes: d
        })),
        patient_attribute_schema: pas,
        Settings: {
          "contaminant-ids": [],
          contaminants: "remove",
          "edge-filtering": "remove",
          threshold: MT.settings.get("link-threshold")
        }
      }
    },
    null,
    2
  );
};
}
