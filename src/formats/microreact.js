// @ts-check
// A Microreact project (.microreact): one JSON file that holds the project's data tables and trees
// (#310). A composite format (see index.js): its datasets become nodes, with the dataset's ID
// column as the ID, and its first tree the Newick tree. Files the project only names by a URL
// cannot be fetched (the page may not contact other origins), so they are skipped, with a warning
// that names them. The panels, colours and styling are not read.
//
// The layout this reads is from memory of Microreact's project schema, not from its
// documentation, so it is lenient about the names it looks for:
//   datasets  { id: { id, file, idFieldName, columns } }  (a list works too), where `file` is the
//             id of an entry in `files` (or the entry itself) and the rows may also sit in `data`
//   files     { id: { id, name, format, blob } }  `blob` is the file's text (`data` too, and a
//             base64 "data:" URL is decoded); an entry with only a `url` is not embedded
//   trees     { id: { id, title, file, labelField, newickString } }
//   maps      { id: { latitudeField, longitudeField } }  name the columns that hold coordinates
import { cleanID } from './shared.js';

export const name = 'microreact';
export const label = 'a Microreact project';
export const button = 'Microreact';
export const extensions = ['microreact'];
export const carries = ['newick', 'node'];

export const matchName = extension => extensions.includes(extension);

const isObject = v => !!v && typeof v === 'object' && !Array.isArray(v);
const entries = value => Array.isArray(value) ? value : isObject(value) ? Object.values(value) : [];

// A project is JSON with datasets or trees and the files they read. Another JSON format (a session,
// HIV-TRACE output, Auspice) has neither, so it is left to its own reader; the check is on the
// object's shape, not only the extension.
function looksLikeProject(data) {
  if (!isObject(data)) return false;
  const holds = key => isObject(data[key]) || Array.isArray(data[key]);
  const schema = typeof data.schema === 'string' && /microreact/i.test(data.schema);
  return (holds('datasets') || holds('trees')) && (holds('files') || schema || (holds('datasets') && holds('trees')));
}

function readJSON(text) {
  const start = text.replace(/^﻿/, '').trimStart();
  if (!start.startsWith('{')) return undefined;
  try { return JSON.parse(start); } catch { return undefined; }
}

export const detect = text => {
  const start = text.trimStart();
  if (!start.startsWith('{')) return false;
  // Parsing a big file only to find it is not ours is wasteful: the keys have to be in its text
  if (!/"(datasets|trees)"\s*:/.test(start)) return false;
  return looksLikeProject(readJSON(start));
};

// The text of a data file, or null when the project does not embed it
function embeddedText(file) {
  if (typeof file === 'string') return file;
  if (!isObject(file)) return null;
  for (const key of ['blob', 'data', 'content', 'contents']) {
    const v = file[key];
    if (typeof v !== 'string') continue;
    const url = /^data:[^,]*;base64,([\s\S]*)$/.exec(v);
    if (url) {
      try { return new TextDecoder().decode(Uint8Array.from(atob(url[1]), c => c.charCodeAt(0))); } catch { return null; }
    }
    return v;
  }
  return null;
}

// The rows of an embedded table: JSON, or CSV or TSV, as the file says or its first character does
function tableRows(file, text) {
  const format = isObject(file) ? `${file.format || ''} ${file.name || ''}`.toLowerCase() : '';
  const trimmed = text.replace(/^﻿/, '').trimStart();
  if (/json/.test(format) || trimmed.startsWith('[')) {
    const rows = JSON.parse(trimmed);
    if (!Array.isArray(rows)) throw new Error('its rows are not a list');
    return rows.filter(isObject);
  }
  const parsed = Papa.parse(trimmed, { header: true, skipEmptyLines: 'greedy', delimiter: /tsv|tab/.test(format) ? '\t' : '' });
  return parsed.data.filter(isObject);
}

// Columns MicrobeTrace keeps for itself
const RESERVED = new Set(['_id', 'origin', 'seq', '__proto__']);

const urlOnly = file => isObject(file) && typeof file.url === 'string' && embeddedText(file) === null;

const nameOfItem = (item, fallback) => String(item && (item.name || item.title || item.id) || fallback).slice(0, 60);

// The trees of a project that have text to read (one it only names by a URL is not one): the
// user may choose which, the first being the default (#316, #310). `skipped` gets the others.
function treeCandidates(project, skipped = []) {
  const files = project.files;
  const fileOf = ref => typeof ref === 'string' ? (isObject(files) ? files[ref] : undefined) : ref;
  const candidates = [];
  entries(project.trees).forEach((item, i) => {
    if (!isObject(item)) return;
    const title = nameOfItem(item, `tree ${i + 1}`);
    const text = typeof item.newickString === 'string' ? item.newickString : typeof item.newick === 'string' ? item.newick : embeddedText(fileOf(item.file));
    if (text === null) { skipped.push(title + ' (a tree)'); return; }
    candidates.push({ item, title, text });
  });
  return { candidates };
}

// The trees a project holds, for the Files view's Tree menu: { count, shown }, with
// [{ index, name }] (index from 0) for the first few and the last few
export function listTrees(contents) {
  const project = readJSON(String(contents));
  if (project === undefined || !looksLikeProject(project)) return { count: 0, shown: [] };
  const { candidates } = treeCandidates(project);
  const all = candidates.map((c, index) => ({ index, name: c.title }));
  return { count: all.length, shown: all.length <= 10 ? all : all.slice(0, 5).concat(all.slice(-5)) };
}

/** @param {string} contents @param {{ fileName?: string, tree?: number }} [params] */
export function parse(contents, { fileName = '', tree: treeIndex } = {}) {
  const options = { tree: treeIndex };
  const project = readJSON(String(contents));
  if (project === undefined) throw new Error('This is not JSON, so it is not a Microreact project.');
  if (!looksLikeProject(project)) throw new Error('This JSON has no datasets or trees, so it is not a Microreact project.');
  const files = project.files;
  const fileOf = ref => typeof ref === 'string' ? (isObject(files) ? files[ref] : undefined) : ref;
  /** @type {string[]} */
  const warnings = [];
  /** @type {string[]} */
  const skipped = [];
  const nameOf = (item, fallback) => String(item && (item.name || item.title || item.id) || fallback).slice(0, 60);

  // Coordinates: the columns the project's maps say hold them
  const coordinates = { latitude: null, longitude: null };
  for (const map of entries(project.maps)) {
    if (!isObject(map)) continue;
    coordinates.latitude = coordinates.latitude || map.latitudeField || map.latitudeFieldName || null;
    coordinates.longitude = coordinates.longitude || map.longitudeField || map.longitudeFieldName || null;
  }

  /** @type {Record<string, any>[]} */
  const nodes = [];
  let idColumn = 'id';
  entries(project.datasets).forEach((dataset, i) => {
    if (!isObject(dataset)) return;
    const title = nameOf(dataset, `dataset ${i + 1}`);
    const file = fileOf(dataset.file);
    let rows;
    try {
      if (Array.isArray(dataset.data)) rows = dataset.data.filter(isObject);
      else {
        const text = embeddedText(file !== undefined ? file : dataset);
        if (text === null) { skipped.push(title + (urlOnly(file) || typeof dataset.url === 'string' ? ' (a table)' : '')); return; }
        rows = tableRows(file, text);
      }
    } catch (error) {
      warnings.push(`Skipped the dataset "${title}", which could not be read: ${error instanceof Error ? error.message : error}`);
      return;
    }
    const columns = rows.length ? Object.keys(rows[0]) : [];
    const id = [dataset.idFieldName, 'id', '_id', 'ID'].find(c => typeof c === 'string' && columns.includes(c));
    if (!id) { warnings.push(`Skipped the dataset "${title}": it has no ID column.`); return; }
    idColumn = id;
    const dropped = new Set();
    for (const row of rows) {
      const _id = cleanID(row[id]);
      if (_id === '') continue;
      /** @type {Record<string, any>} */
      const node = { _id };
      for (const key of Object.keys(row)) {
        if (key === id) continue;
        if (RESERVED.has(key)) { dropped.add(key); continue; }
        node[key] = row[key];
      }
      // Coordinates under names the map views look for, when the project's own are others (#310)
      for (const kind of ['latitude', 'longitude']) {
        const column = coordinates[kind];
        if (typeof column === 'string' && column !== '__proto__' && column !== kind && column in row && !(kind in node)) node[kind] = row[column];
      }
      nodes.push(node);
    }
    if (dropped.size) warnings.push(`The dataset "${title}" has columns MicrobeTrace keeps for itself (${[...dropped].join(', ')}), which were left out.`);
  });

  const { candidates } = treeCandidates(project, skipped);
  const want = Number.isInteger(options.tree) && options.tree > 0 ? options.tree : 0;
  if (want > 0 && want >= candidates.length) throw new Error(`The project has ${candidates.length} tree${candidates.length === 1 ? '' : 's'} to read, so there is no tree ${want + 1}.`);
  /** @type {string | null} */
  let tree = null;
  const chosen = candidates[want];
  if (candidates.length > 1) warnings.push(`The project holds ${candidates.length} trees; only ${want === 0 ? 'the first' : 'tree ' + (want + 1)}, "${chosen.title}", was read.`);
  if (chosen) {
    const { item, title } = chosen;
    const clean = chosen.text.trim();
    if (!clean.startsWith('(') || !/;\s*$/.test(clean)) warnings.push(`The tree "${title}" is not Newick text, so it was left out.`);
    // A tree with no lengths would fail the whole file, and every distance in it would be 0
    else if (!clean.includes(':')) warnings.push(`The tree "${title}" has no branch lengths, so it gives no distances and was left out.`);
    else {
      if (typeof item.labelField === 'string' && item.labelField !== idColumn) {
        warnings.push(`The tree "${title}" labels its leaves with the column "${item.labelField}", not the ID column, so its leaves may not match the nodes.`);
      }
      tree = clean;
    }
  }

  const notRead = skipped.length ? `Not read, because the project only names ${skipped.length === 1 ? 'it' : 'them'} by a URL and MicrobeTrace cannot fetch other sites: ${skipped.join(', ')}. Download ${skipped.length === 1 ? 'it' : 'them'} and add ${skipped.length === 1 ? 'it' : 'them'} as files.` : '';
  if (notRead) warnings.push(notRead);
  if (['networks', 'maps', 'charts', 'timelines', 'tables', 'slicers', 'views'].some(key => entries(project[key]).length)) {
    warnings.push('The panels, colours and styling of the project are not read.');
  }

  if (tree === null && !nodes.length) {
    throw new Error(`${fileName ? '"' + fileName + '" has' : 'This project has'} no data table or tree to read.${notRead ? ' ' + notRead : ''}`);
  }
  /** @type {Record<string, any>} */
  const parts = { warnings };
  if (tree !== null) parts.tree = tree;
  if (nodes.length) parts.nodes = nodes;
  return parts;
}
