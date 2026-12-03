// @ts-check
// The analysis report (#453): one self-contained HTML file that says how the network was
// produced, ready to read or print to PDF. It lists the data files (with their sizes and
// SHA-256 hashes), the parameters, the versions of MicrobeTrace and of the distance engine,
// what the network holds, figures of the open views, and the analysis log (src/analysis-log.js).
//
// buildReport(facts) is pure: it turns plain facts into the page's text, and every value in it is
// escaped, as everything in a session is loaded data (file names, field names, log text). The
// page holds no script, and its Content Security Policy refuses any (and any fetch): it is
// a document the user opens, perhaps from an email, so it must not be able to run anything.
// Figures are SVG in <img> elements, as data: URLs, not SVG markup in the page: an SVG drawn as
// an image runs no script and loads nothing, whatever text it holds, and still prints as vectors.
//
// factsGatherer(MT, env) gathers the facts from the page. The page imports this module only when
// a report is asked for (MT.reportFacts, in src/analysis-log.js), so it is not part of startup.
import { cleanLog, parameterList, plural } from './analysis-log.js';
import { textOf } from './file-source.js';

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, c => ESCAPES[c]);

// What the report's page may do: show its own styles and its data: images, and nothing else
export const REPORT_CSP = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";

// Text as UTF-8, in base64 (btoa takes only bytes, a chunk at a time so a large figure
// doesn't overflow the arguments of fromCharCode)
export function base64(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

// A file's contents as MicrobeTrace keeps them (text, or the bytes of a spreadsheet) as bytes,
// or null when they aren't there (a spreadsheet's bytes are lost when a session is saved)
export function contentBytes(contents) {
  if (typeof contents === 'string') return new TextEncoder().encode(contents);
  if (contents instanceof ArrayBuffer) return new Uint8Array(contents);
  if (ArrayBuffer.isView(contents)) return new Uint8Array(contents.buffer, contents.byteOffset, contents.byteLength);
  return null;
}

// The SHA-256 of bytes, in hex; null where the browser has no crypto.subtle (a page not
// served over HTTPS or from localhost)
export async function sha256(bytes) {
  const subtle = globalThis.crypto && globalThis.crypto.subtle;
  if (!subtle || !bytes) return null;
  const digest = new Uint8Array(await subtle.digest('SHA-256', bytes));
  return Array.from(digest, b => b.toString(16).padStart(2, '0')).join('');
}

// A data file's facts: its name as the user gave it, its kind, size and hash
// (A large file's text the page let go of is read back from its File, #502)
export async function fileFacts(file) {
  const bytes = contentBytes(await textOf(file));
  return {
    name: typeof file.rawName === 'string' ? file.rawName : String(file.name ?? ''),
    kind: file.format ? String(file.format) : '',
    size: bytes ? bytes.byteLength : null,
    sha256: bytes ? await sha256(bytes) : null,
    modified: Number.isFinite(file.lastModified) && file.lastModified > 0 ? new Date(file.lastModified).toISOString() : ''
  };
}

const bytesText = n => n === null || n === undefined ? 'not known' : plural(n, 'byte');
const row = cells => '<tr>' + cells.map(c => '<td>' + escapeHTML(c) + '</td>').join('') + '</tr>';
const head = cells => '<thead><tr>' + cells.map(c => '<th scope="col">' + escapeHTML(c) + '</th>').join('') + '</tr></thead>';
const pairs = list => '<table class="pairs"><tbody>' + list.map(([k, v]) => '<tr><th scope="row">' + escapeHTML(k) + '</th><td>' + escapeHTML(v) + '</td></tr>').join('') + '</tbody></table>';

const STYLE = `
:root { color-scheme: light; }
body { font: 14px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; color: #212529; background: #fff; max-width: 60rem; margin: 2rem auto; padding: 0 1rem; }
h1 { font-size: 1.6rem; margin-bottom: .25rem; }
h2 { font-size: 1.2rem; margin-top: 2rem; border-bottom: 1px solid #ccc; padding-bottom: .2rem; }
h3 { font-size: 1rem; }
.meta { color: #555; margin-top: 0; }
table { border-collapse: collapse; width: 100%; margin: .5rem 0; }
th, td { text-align: left; vertical-align: top; padding: .25rem .5rem; border-bottom: 1px solid #e3e3e3; overflow-wrap: anywhere; }
table.pairs th { width: 16rem; font-weight: 600; }
td.hash { font-family: ui-monospace, Menlo, Consolas, monospace; font-size: .8rem; }
figure { margin: 1rem 0; break-inside: avoid; }
figure img { max-width: 100%; height: auto; border: 1px solid #ddd; }
figcaption { color: #555; font-size: .9rem; }
.note { color: #555; font-size: .9rem; }
pre { white-space: pre-wrap; overflow-wrap: anywhere; font-size: .85rem; background: #f6f6f6; padding: .5rem; }
@media print { body { margin: 0; max-width: none; } h2 { break-after: avoid; } tr { break-inside: avoid; } }
`;

// The report's HTML, from facts:
//   { createdAt, app: { version, commit }, engine: { name, version }, files: [fileFacts],
//     parameters: [[label, value]], counts: [[label, value]], figures: [{ title, svg }],
//     skippedViews: [title], log: [entry], loadingLog: [text] }
// Every value is escaped, and the page has no script.
export function buildReport(facts) {
  const f = facts || {};
  const parts = [];
  const created = f.createdAt || new Date().toISOString();
  parts.push('<h1>MicrobeTrace analysis report</h1>');
  parts.push('<p class="meta">Made ' + escapeHTML(created) + ' by MicrobeTrace ' + escapeHTML(f.app && f.app.version || 'version not known') +
    (f.app && f.app.commit ? ' (' + escapeHTML(f.app.commit) + ')' : '') + '.</p>');

  parts.push('<h2>Software</h2>');
  parts.push(pairs([
    ['MicrobeTrace', (f.app && f.app.version || 'not known') + (f.app && f.app.commit ? ' (' + f.app.commit + ')' : '')],
    [(f.engine && f.engine.name) || 'bx-distance-models', (f.engine && f.engine.version) || 'not known']
  ]));

  parts.push('<h2>Data sources</h2>');
  const files = f.files || [];
  if (files.length) {
    parts.push('<table>' + head(['File', 'Read as', 'Size', 'Last modified', 'SHA-256']) + '<tbody>' + files.map(file =>
      '<tr><td>' + escapeHTML(file.name) + '</td><td>' + escapeHTML(file.kind || '') + '</td><td>' + escapeHTML(bytesText(file.size)) +
      '</td><td>' + escapeHTML(file.modified || '') + '</td><td class="hash">' + escapeHTML(file.sha256 || 'not available') + '</td></tr>').join('') + '</tbody></table>');
    parts.push('<p class="note">Sizes and hashes are of each file\'s contents as MicrobeTrace read them. For a text file in UTF-8 without a byte-order mark, the hash is the file\'s own, as <code>sha256sum</code> gives it.</p>');
  } else {
    parts.push('<p>No data files are listed in this session.</p>');
  }

  parts.push('<h2>Parameters</h2>');
  parts.push(pairs(f.parameters || []));

  parts.push('<h2>Counts</h2>');
  parts.push(pairs(f.counts || []));

  parts.push('<h2>Figures</h2>');
  const figures = f.figures || [];
  if (figures.length) {
    figures.forEach((figure, i) => {
      parts.push('<figure><img src="data:image/svg+xml;base64,' + base64(figure.svg) + '" alt="' + escapeHTML('Figure ' + (i + 1) + ': the ' + figure.title + ' view') + '">' +
        '<figcaption>Figure ' + (i + 1) + ': ' + escapeHTML(figure.title) + '</figcaption></figure>');
    });
  } else {
    parts.push('<p>No figure: no open view that draws a picture was showing.</p>');
  }
  if ((f.skippedViews || []).length) {
    parts.push('<p class="note">Not drawn (hidden behind another tab, or with no picture to export): ' + escapeHTML(f.skippedViews.join(', ')) + '.</p>');
  }

  parts.push('<h2>Analysis log</h2>');
  const log = f.log || [];
  if (log.length) {
    parts.push('<table>' + head(['When', 'What']) + '<tbody>' + log.map(e => row([e.at, e.text])).join('') + '</tbody></table>');
  } else {
    parts.push('<p>The log is empty. Sessions saved before MicrobeTrace kept a log have none.</p>');
  }

  const loading = f.loadingLog || [];
  if (loading.length) {
    parts.push('<h2>Loading messages</h2>');
    parts.push('<pre>' + escapeHTML(loading.join('\n')) + '</pre>');
  }

  return '<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n' +
    '<meta http-equiv="Content-Security-Policy" content="' + escapeHTML(REPORT_CSP) + '">\n' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
    '<meta name="generator" content="MicrobeTrace">\n' +
    '<title>MicrobeTrace analysis report, ' + escapeHTML(created.slice(0, 10)) + '</title>\n' +
    '<style>' + STYLE + '</style>\n</head>\n<body>\n<main>\n' + parts.join('\n') + '\n</main>\n</body>\n</html>\n';
}

// The function that gathers every fact the report shows from the page, for MT.reportFacts
// (src/analysis-log.js), which imports this module the first time it is used
export function factsGatherer(MT, env) {
  const metricLabel = m => MT.distanceMetrics && Object.hasOwn(MT.distanceMetrics, m) ? MT.distanceMetrics[m].label : String(m ?? '');

  // The nodes the map can't place, of the visible ones, where a location field is chosen
  const unplaced = async visible => {
    const widgets = env.session.style.widgets;
    const field = kind => { const v = widgets['map-field-' + kind]; return v && v !== 'None' ? v : null; };
    if (![...(MT.locationKinds || []), 'lat'].some(field) || !MT.locateNodes) return 'no location field is chosen';
    try {
      const located = await MT.locateNodes(visible, field);
      return plural(visible.filter(d => !located.has(d._id)).length, 'node') + ' of ' + plural(visible.length, 'visible node');
    } catch (error) {
      console.error(error);
      return 'not known (the map data could not be loaded)';
    }
  };

  // The figures: the SVG of each open view showing on screen whose export draws one
  const figures = () => {
    const out = [], skipped = [];
    const items = env.layout && env.layout.contentItems ? env.layout.contentItems : [];
    items.forEach(item => {
      const root = item.container && item.container.element;
      const title = MT.viewTitle(item.componentType, item.instance);
      if (item.componentType === 'files') return;
      const exporter = root && MT.exporterOf(root);
      if (!exporter || !exporter.svg || !root.clientWidth || !root.clientHeight) { skipped.push(title); return; }
      try {
        out.push({ title, svg: exporter.svg() });
      } catch (error) {
        console.error(error);
        skipped.push(title);
      }
    });
    return { figures: out, skipped };
  };

  // Every fact the report shows. With figures: false, no view is drawn.
  return async ({ figures: withFigures = true } = {}) => {
    const session = env.session, data = session.data, widgets = session.style.widgets;
    let engine = null;
    try {
      // (dist/versions.json, which scripts/bundle.js writes, names every bundled package's version)
      const response = await fetch('dist/versions.json');
      const pkg = response.ok ? ((await response.json()).packages || {})['bx-distance-models'] : null;
      engine = pkg && typeof pkg.version === 'string' ? pkg.version : null;
    } catch { /* offline with no cached copy: the version is "not known" */ }
    const files = await Promise.all((session.files || []).map(fileFacts));

    const parameters = parameterList(widgets, data, metricLabel);
    const dateField = widgets['timeline-date-field'];
    const timeline = dateField && dateField !== 'None';
    const until = timeline ? MT.parseDate(session.state.timeEnd) : null;
    const untilText = until && !Number.isNaN(+until) ? ', showing nodes dated up to ' + new Date(+until).toISOString().slice(0, 10) + ' (undated nodes stay)' : '';
    parameters.push(['Timeline', timeline ? 'On, by ' + dateField + untilText : 'Off']);

    const hasNetwork = data.nodes.length > 0;
    const counts = [['Nodes loaded', plural(data.nodes.length, 'node')], ['Links loaded', plural(data.graph ? data.graph.edgeCount : 0, 'link')]];
    if (hasNetwork) {
      const c = MT.networkCounts();
      const visible = MT.getVisibleNodes();
      let undated = 'no timeline date field is chosen';
      if (timeline) {
        const times = MT.nodeTimes(dateField);
        undated = plural(Array.from(times).filter(t => Number.isNaN(t)).length, 'node') + ' with no date in ' + dateField;
      }
      counts.push(['Visible nodes', c.nodes.toLocaleString('en-US')], ['Visible links', c.links.toLocaleString('en-US')],
        ['Clusters (2 or more nodes)', c.clusters.toLocaleString('en-US')], ['Singletons', c.singletons.toLocaleString('en-US')],
        ['Unplaced on the map', await unplaced(visible)], ['Undated', undated]);
    }
    const drawn = withFigures && hasNetwork ? figures() : { figures: [], skipped: [] };
    return {
      createdAt: new Date().toISOString(),
      app: { version: MT.manifest && MT.manifest.version || '', commit: MT.manifest && MT.manifest.commit || '' },
      engine: { name: 'bx-distance-models', version: engine },
      files, parameters, counts,
      figures: drawn.figures, skippedViews: drawn.skipped,
      log: cleanLog(session.analysisLog),
      loadingLog: Array.isArray(session.messages) ? session.messages.slice(0, 500).map(String) : []
    };
  };
}
