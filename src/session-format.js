// @ts-check
// MTSessionFormat: the version of the saved-session format and a check that
// a parsed file really is a session we can open (#226). Run it before the
// current session is replaced, so a wrong file leaves it untouched.
//
// Sessions saved before there was a version have no formatVersion: they are
// version 0, and open as they always have. Raise CURRENT_VERSION when a
// change makes new sessions unreadable by older code.
//
// Version 2 (#414) keeps computed distances as data.distances, a triangle per
// metric (see MTGraph.saveDistances), and lists only the other links in
// data.links. Older versions would open such a file without its computed
// links, so they refuse it instead.
//
// The analysis log (#453), session.analysisLog, needed no new version: older versions ignore
// it, and a session without one opens with an empty log. It is cleaned when opened
// (src/analysis-log.js), so a malformed one is dropped rather than refused.
//
// A stash can keep its sequences apart (#469), as { stored: { sequences: 'sha256-...' } }
// with no seq on its nodes (src/stashes.js); stashes needed no new version either, as they
// never leave the browser. Both forms pass validate; MT.applySession opens only a session
// whose sequences have been put back.
//
// A session can refer to every distance kept on disk (#468) as distanceCache (see
// src/distance-store.js); that needed no new version either, as without the files (another
// browser, or an older version) it opens as it would have before.

import { isContentName } from './opfs-support.js';

const CURRENT_VERSION = 2;

// Link fields a metric cannot be named, as the graph keeps them for itself
const RESERVED = new Set(['source', 'target', 'origin', 'index', 'visible', 'cluster', 'nn', 'directed', 'unmeasured']);
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

// The number of bytes base64 text decodes to
const base64Bytes = text => {
  const pad = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0;
  return text.length % 4 ? -1 : text.length / 4 * 3 - pad;
};

// Why saved distances can't be restored, or null when they can. Checked in
// full here, before the current session is replaced, as restoring them trusts them.
function distancesError(d) {
  const bad = what => 'This session file\'s computed distances are damaged: ' + what + '.';
  if (!isObject(d)) return bad('they are not a set of distances');
  if (!Array.isArray(d.ids) || d.ids.length < 2 || !d.ids.every(id => typeof id === 'string')) return bad('the list of sequence IDs is malformed');
  if (new Set(d.ids).size !== d.ids.length) return bad('a sequence ID is listed twice');
  if (!Array.isArray(d.origin) || d.origin.length === 0 || !d.origin.every(o => typeof o === 'string')) return bad('their origin is malformed');
  if (!isObject(d.fields) || Object.keys(d.fields).length === 0) return bad('there are none');
  const pairs = d.ids.length * (d.ids.length - 1) / 2;
  for (const [field, text] of Object.entries(d.fields)) {
    if (RESERVED.has(field) || field === '') return bad('a metric has a name kept for links themselves');
    if (typeof text !== 'string' || !BASE64.test(text) || base64Bytes(text) !== 4 * pairs) return bad('the values for ' + JSON.stringify(field) + ' do not cover every pair of sequences');
  }
  const flags = d.flags === undefined ? [] : d.flags;
  if (!Array.isArray(flags) || flags.length % 2) return bad('their flags are malformed');
  for (let x = 0; x < flags.length; x += 2) {
    const k = flags[x], f = flags[x + 1];
    if (!Number.isInteger(k) || k < 0 || k >= pairs || !Number.isInteger(f) || f < 0 || f > 255) return bad('their flags are malformed');
  }
  return null;
}

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);

const CACHE_KEYS = ['name', 'ids', 'mode', 'fraction', 'metrics'];
const MODES = new Set(['skip', 'resolve', 'average', 'gapmm', 'hivtrace-g']);
const METRIC = /^[a-z0-9_]{1,24}$/;
// Allele profiles' distances (#305) are referred to with their own settings instead
const PROFILE_CACHE_KEYS = ['name', 'kind', 'ids', 'missing', 'minShared', 'metrics'];
const hasKeys = (c, keys) => Object.keys(c).length === keys.length && keys.every(k => Object.hasOwn(c, k));
const isDistanceCache = c => isObject(c) &&
  (hasKeys(c, CACHE_KEYS)
    ? MODES.has(c.mode) && (c.fraction === null || typeof c.fraction === 'number')
    : hasKeys(c, PROFILE_CACHE_KEYS) && c.kind === 'profiles' && (c.missing === 'pairwise' || c.missing === 'absolute') &&
      Number.isInteger(c.minShared) && c.minShared >= 1) &&
  isContentName(c.name) &&
  Array.isArray(c.ids) && c.ids.length >= 2 && c.ids.every(id => typeof id === 'string') &&
  Array.isArray(c.metrics) && c.metrics.length > 0 && c.metrics.every(m => typeof m === 'string' && METRIC.test(m));

// Returns { ok: true, version } or { ok: false, error: 'message for the user' }
function validate(session) {
  if (!isObject(session)) return { ok: false, error: 'This file is not a MicrobeTrace session.' };
  if (session.trace_results || session.samples) {
    return { ok: false, error: 'This file is HIV-TRACE or GHOST output, not a MicrobeTrace session.' };
  }
  let version = 0;
  if (session.formatVersion !== undefined) {
    version = session.formatVersion;
    if (!Number.isInteger(version) || version < 0) {
      return { ok: false, error: 'This session file has an invalid format version (' + JSON.stringify(version) + ').' };
    }
    if (version > CURRENT_VERSION) {
      return { ok: false, error: 'This session was saved by a newer version of MicrobeTrace (session format ' + version +
        '; this version understands up to ' + CURRENT_VERSION + '). Reload the page to get the latest version, then try again.' };
    }
  }
  if (!isObject(session.data)) return { ok: false, error: 'This file is not a MicrobeTrace session: it has no "data".' };
  if (!Array.isArray(session.data.nodes)) return { ok: false, error: 'This file is not a valid MicrobeTrace session: its data has no list of nodes.' };
  if (!Array.isArray(session.data.links)) return { ok: false, error: 'This file is not a valid MicrobeTrace session: its data has no list of links.' };
  if (session.data.distances !== undefined) {
    const error = distancesError(session.data.distances);
    if (error) return { ok: false, error };
  }
  for (const part of ['style', 'state', 'layout', 'network']) {
    if (session[part] !== undefined && !isObject(session[part])) {
      return { ok: false, error: 'This file is not a valid MicrobeTrace session: "' + part + '" is malformed.' };
    }
  }
  // A stash may keep its sequences apart, in a file named by their SHA-256 (#469).
  // The name is loaded data, so only that exact form is accepted.
  if (session.stored !== undefined && !(isObject(session.stored) && Object.keys(session.stored).length === 1 &&
      isContentName(session.stored.sequences))) {
    return { ok: false, error: 'This stash\'s reference to its sequences is malformed.' };
  }
  // Where every distance is kept on disk (#468, src/distance-store.js). Also loaded data: its
  // name is used as a file name only in the strict sha256-<64 hex> form, and its metrics in theirs.
  if (session.distanceCache !== undefined && !isDistanceCache(session.distanceCache)) {
    return { ok: false, error: 'This session\'s reference to its stored distances is malformed.' };
  }
  if (session.files !== undefined && !Array.isArray(session.files)) {
    return { ok: false, error: 'This file is not a valid MicrobeTrace session: "files" is malformed.' };
  }
  // A spreadsheet's bytes, saved as base64 (see src/file-bytes.js)
  if (Array.isArray(session.files) && session.files.some(f => isObject(f) && f.contentsBase64 !== undefined &&
      (typeof f.contentsBase64 !== 'string' || !BASE64.test(f.contentsBase64)))) {
    return { ok: false, error: 'This file is not a valid MicrobeTrace session: a saved spreadsheet\'s contents are malformed.' };
  }
  return { ok: true, version };
}

export const MTSessionFormat = { CURRENT_VERSION, validate };
