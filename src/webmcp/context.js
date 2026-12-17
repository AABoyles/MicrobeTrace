// @ts-check
// What the WebMCP tools run against: the page's MT, session, temp and layout, and the MTWebMCP
// registry (#613). A tool takes them from here, as a view takes them from its ctx, instead of
// reading `self.MT` or importing src/webmcp.js back (which made every tool part of an import
// cycle with the core). src/webmcp.js calls bindContext once, before it loads any tool.
//
// The values are read when used, not copied when bound: loading a session replaces
// `session` and `temp`, so a tool must not keep them in a variable across calls.

/** @type {any} */
let env = null;
/** @type {any} */
let registry = null;

/**
 * @param {any} source the object the page's globals live on (`self`; a unit test fakes it)
 * @param {any} MTWebMCP the core, for the helpers and `define`
 */
export function bindContext(source, MTWebMCP) {
  env = source;
  registry = MTWebMCP;
}

const live = () => {
  if (!env) throw new Error('The WebMCP context is not bound: load src/webmcp.js first');
  return env;
};

export const ctx = {
  get MT() { return live().MT; },
  get session() { return live().session; },
  get temp() { return live().temp; },
  get layout() { return live().layout; },
  /** The MTWebMCP core object */
  get W() { live(); return registry; }
};
