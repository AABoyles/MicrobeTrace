// @ts-check
// What the tool modules take from MTWebMCP (src/webmcp.js), so each one imports
// only the names it uses.

import { MTWebMCP as W } from '../webmcp.js';

export const { define, fail, waitFor, nextEvent, requireData, nodeById, pick, filter, sort, page, schemas, image } = W;
