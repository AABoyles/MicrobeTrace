// @ts-check
// A Microreact project as a file to read (#310): what the Files view needs to know before it reads
// one, so that the page fetches the reader (microreact.js) only when a file of this kind is read
// (Refs #421). See microreact.js for the format.
import { loadModule } from './shared.js';

export const name = 'microreact';
export const label = 'a Microreact project';
export const button = 'Microreact';
export const extensions = ['microreact'];
export const carries = ['newick', 'node'];

export const matchName = extension => extensions.includes(extension);

export const isObject = v => !!v && typeof v === 'object' && !Array.isArray(v);
export const entries = value => Array.isArray(value) ? value : isObject(value) ? Object.values(value) : [];

// A project is JSON with datasets or trees and the files they read. Another JSON format (a session,
// HIV-TRACE output, Auspice) has neither, so it is left to its own reader; the check is on the
// object's shape, not only the extension.
export function looksLikeProject(data) {
  if (!isObject(data)) return false;
  const holds = key => isObject(data[key]) || Array.isArray(data[key]);
  const schema = typeof data.schema === 'string' && /microreact/i.test(data.schema);
  return (holds('datasets') || holds('trees')) && (holds('files') || schema || (holds('datasets') && holds('trees')));
}

export function readJSON(text) {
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

// Its files may hold several trees, listed by its reader for the Tree menu (#478)
export const listsTrees = true;

export const load = () => loadModule(import('./microreact.js'));
// (The reader takes the options it needs of what the Files view passes)
export const parse = async (contents, options) => (/** @type {any} */ (await load())).parse(contents, options);
