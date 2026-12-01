// @ts-check
// Defines every WebMCP tool with MTWebMCP (src/webmcp.js). Each tool is a file
// of its own under session/, query/, style/ and views/, with its schema next to
// its handler; the group's index.js lists them. The order here is the order
// MTWebMCP.list() gives (#340).
//
// This module is not loaded at startup. src/webmcp.js imports it the first time
// WebMCP is turned on (#351), so a page that never turns it on doesn't fetch the
// tools. src/webmcp/tool-index.js describes the same tools for the time before.

import { define } from './core.js';
import session from './session/index.js';
import query from './query/index.js';
import style from './style/index.js';
import views from './views/index.js';

// The tools by group, which tool-index.js records and its unit test checks
export const groups = { session, query, style, views };

for (const tools of Object.values(groups)) for (const tool of tools) define(tool);
