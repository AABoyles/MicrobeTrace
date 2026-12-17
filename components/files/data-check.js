// @ts-check
// The Files view's data check (#582, #624): before Launch, each listed file is read as it is
// marked, and src/data-check.js says where the files disagree about which nodes exist and what
// looks wrong in them. It never blocks a launch: each finding is a sentence with a count and a
// few examples, and opens to the full list, which can be copied. The files are read on the page
// (as the format modules read them), so a large set is checked only when asked.

import { checkData, checkPlaces } from '../../src/data-check.js';
import { formatByName as formatDescriptor } from '../../src/formats/index.js';
import { isSheet } from '../../src/formats/shared.js';
import { asFasta } from '../../src/formats/phylip.js';
import { parseFasta } from '../../workers/parse-fasta.js';
import { plural } from '../../src/format.js';

/** @param {string} name @returns {any} */
const formatByName = name => formatDescriptor(name);

// Files up to this much text in all are checked as soon as they are listed; more waits for the
// Check button, since reading them stops the page for a moment
const AUTO_CHARS = 4 * 1024 * 1024;
// The full list shows this many lines; the copy has them all
const LIST_MOST = 1000;
// Changes come in bursts (a kind, then its columns), so the check waits for them to settle
const SETTLE_MS = 300;

const sizeOf = file => typeof file.contents === 'string' ? file.contents.length : file.contents && file.contents.byteLength || 0;

/**
 * A file as the check reads it (see CheckedFile in src/data-check.js)
 * @param {any} file
 * @returns {import('../../src/data-check.js').CheckedFile}
 */
export function readForCheck(file) {
  const name = file.rawName ?? file.name;
  const contents = file.contents;
  const readable = typeof contents === 'string' || (contents && typeof contents.byteLength === 'number');
  if (!readable) return { name, unread: true };
  const sheet = isSheet(file.extension);
  const options = { field1: file.field1, field2: file.field2, field3: file.field3 || 'None', delimiter: file.delimiter, sheet, sheetName: file.sheet, metric: 'distance', origin: [] };
  if (file.format === 'node') {
    const parsed = formatByName('node').parse(contents, options);
    return { name, nodes: parsed.nodes, fields: parsed.fields };
  }
  if (file.format === 'link') {
    const parsed = formatByName('link').parse(contents, options);
    return { name, links: parsed.links.map(link => [link.source, link.target]) };
  }
  if (file.format === 'fasta' && typeof contents === 'string') {
    const records = parseFasta(asFasta(contents));
    return { name, nodes: records.map(r => ({ _id: r.id, seq: r.seq })), fields: [] };
  }
  return { name, unread: true };
}

/**
 * @param {object} env
 * @param {any} env.app the view's ctx, whose session is read when used
 * @param {any} env.MT
 * @param {any} env.settings
 * @param {HTMLElement} env.section the check's section of the view
 */
export function createDataCheck({ app, MT, settings, section }) {
  const status = /** @type {HTMLElement} */ (section.querySelector('.data-check-status'));
  const list = /** @type {HTMLElement} */ (section.querySelector('.data-check-list'));
  const button = /** @type {HTMLButtonElement} */ (section.querySelector('.data-check-run'));
  let timer = 0, run = 0;
  /** @type {import('../../src/data-check.js').Finding[]} */
  let shown = [];

  function item(found) {
    const li = document.createElement('li');
    li.className = 'data-check-item';
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = found.text;
    const all = document.createElement('ul');
    all.className = 'data-check-all';
    // (It scrolls, so it takes the focus, for the keyboard)
    all.tabIndex = 0;
    all.setAttribute('aria-label', 'The full list');
    found.all.slice(0, LIST_MOST).forEach(line => {
      const entry = document.createElement('li');
      entry.textContent = line;
      all.append(entry);
    });
    details.append(summary, all);
    if (found.all.length > LIST_MOST) {
      const more = document.createElement('p');
      more.className = 'small text-body-secondary';
      more.textContent = `The first ${LIST_MOST} of ${found.all.length} are listed; copy the list for them all.`;
      details.append(more);
    }
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'btn btn-outline-secondary btn-sm data-check-copy';
    copy.textContent = 'Copy the list';
    copy.addEventListener('click', () => {
      navigator.clipboard.writeText(found.all.join('\n')).then(
        () => MT.toast.info('Copied the list.'),
        () => MT.toast.error('Could not copy the list.'));
    });
    details.append(copy);
    li.append(details);
    return li;
  }

  function show(findings, note) {
    shown = findings;
    list.replaceChildren(...findings.map(item));
    status.textContent = note || (findings.length ?
      `${plural(findings.length, 'thing', 'things')} to look at before you launch. None stops the launch.` :
      'Nothing looks wrong in the files.');
    section.hidden = false;
  }

  // The places the map can't place, found as the map finds them: in the map's chosen columns,
  // or else the ones that look like places (MT.detectLocationFields)
  async function placeFindings(files) {
    const nodes = files.flatMap(f => f.nodes && f.fields ? f.nodes : []);
    const fieldNames = Array.from(new Set(files.flatMap(f => f.fields || [])));
    if (!nodes.length || !fieldNames.length) return [];
    const kinds = [...MT.locationKinds, 'lat', 'lon'];
    const chosen = Object.fromEntries(kinds.map(kind => [kind, settings.get('map-field-' + kind)]).filter(([, v]) => v && v !== 'None'));
    const fields = Object.keys(chosen).length ? chosen : MT.detectLocationFields(fieldNames, nodes);
    if (!Object.keys(fields).length) return [];
    const finders = await MT.placeFinders(kind => fields[kind] || null, nodes);
    return checkPlaces(nodes, fields, finders);
  }

  async function check() {
    const mine = ++run;
    let files, findings;
    try {
      files = app.session.files.map(readForCheck);
      findings = checkData(files);
    } catch (error) {
      console.warn(error);
      return show([], 'The files could not be checked; they can still be launched.');
    }
    show(findings);
    try {
      const places = await placeFindings(files);
      if (mine === run && places.length) show(findings.concat(places));
    } catch (error) {
      console.warn(error); // (No map data offline: the places are not checked)
    }
  }

  // Called whenever the files change: checks them soon, or offers to, or hides the check
  // when they can't be launched as they are
  function schedule(launchable) {
    clearTimeout(timer);
    run++;
    if (!launchable) { section.hidden = true; return; }
    const large = app.session.files.reduce((n, file) => n + sizeOf(file), 0) > AUTO_CHARS;
    button.hidden = !large;
    if (large) {
      list.replaceChildren();
      status.textContent = 'These files are large, so they are checked only when you ask.';
      section.hidden = false;
      return;
    }
    timer = setTimeout(check, SETTLE_MS);
  }

  button.addEventListener('click', () => { button.hidden = true; status.textContent = 'Checking the files...'; setTimeout(check); });

  return {
    schedule,
    check,
    findings: () => shown.map(f => ({ key: f.key, text: f.text, count: f.count, examples: f.examples.slice(), all: f.all.slice() })),
    destroy: () => { clearTimeout(timer); run++; }
  };
}
