// @ts-check
// Registration with the browser's WebMCP (#667: split from src/webmcp.js): document.modelContext,
// or navigator.modelContext in earlier builds. The core decides when a tool is offered (only
// while WebMCP is on); this module only talks to the browser, and keeps what it needs to take a
// tool back.

const controllers = new Map();

// The browser's WebMCP, or null where it has none
export const modelContext = () => {
  if (typeof document !== 'undefined' && /** @type {any} */ (document).modelContext) return /** @type {any} */ (document).modelContext;
  if (typeof navigator !== 'undefined' && /** @type {any} */ (navigator).modelContext) return /** @type {any} */ (navigator).modelContext;
  return null;
};

/**
 * Offers a tool to the browser's agents, once; `execute` is what an agent's call runs.
 * Does nothing where the browser has no WebMCP.
 * @param {any} tool
 * @param {(args: any, options: any) => Promise<any>} execute
 */
export function register(tool, execute) {
  if (controllers.has(tool.name)) return;
  const context = modelContext();
  if (!context || typeof context.registerTool !== 'function') return;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const descriptor = {
    name: tool.name,
    title: tool.title,
    description: tool.description,
    inputSchema: tool.inputSchema,
    annotations: tool.annotations,
    execute
  };
  try {
    const registered = context.registerTool(descriptor, controller ? { signal: controller.signal } : undefined);
    // Earlier builds returned { unregister() } instead of taking a signal
    controllers.set(tool.name, {
      abort() {
        if (controller) controller.abort();
        if (registered && typeof registered.unregister === 'function') registered.unregister();
      }
    });
    if (registered && typeof registered.catch === 'function') {
      registered.catch(error => console.warn('WebMCP: ' + tool.name + ' was not registered:', error));
    }
  } catch (error) {
    console.warn('WebMCP: ' + tool.name + ' was not registered:', error);
  }
}

// Takes a tool back from the browser
export function unregister(name) {
  const c = controllers.get(name);
  if (c) c.abort();
  controllers.delete(name);
}

// Takes every tool back, as turning WebMCP off does
export function unregisterAll() {
  Array.from(controllers.keys()).forEach(unregister);
}
