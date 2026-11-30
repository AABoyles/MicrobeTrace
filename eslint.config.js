// Lint rules for MicrobeTrace (#243). The app's own code is ES modules (#323, #358): they
// import what they use. The page's MT, session and temp (and layout) are the only globals
// they read, set on `self` by src/mt.js and src/common.js, and MTWebMCP is a public
// scripting entry point (src/webmcp/README.md). The vendor bundles in dist/ and vendor/
// set their libraries on `self`, so each group of files is given the globals it really
// sees. A file that needs one more says so with a `/* global */` comment rather than
// adding it here.
const globals = require("globals");

// Set on `self` by src/mt.js and src/common.js, and read across files
const appGlobals = {
  MT: "readonly",
  session: "writable",
  temp: "writable",
};

// Set by the vendor bundles (dist/, vendor/). `module` is the UMD guard in those same files.
// MTWebMCP is the one src/ module that deliberately sets itself on `self` (#358).
const libGlobals = {
  Cosmos: "readonly", JSZip: "readonly", Papa: "readonly",
  Tabulator: "readonly", TomSelect: "readonly", TidyTree: "readonly", XLSX: "readonly", alignmentViewer: "readonly",
  bootstrap: "readonly", d3: "readonly", d3Sankey: "readonly", goldenLayout: "readonly", patristic: "readonly",
  sortable: "readonly", tn93: "readonly", module: "readonly",
  MTFlatTree: "readonly", MTWebMCP: "readonly",
};

// Workers load their libraries with importScripts (see each worker's header)
const workerGlobals = {
  bioseq: "readonly", module: "readonly", MTFlatTree: "readonly", Papa: "readonly", patristic: "readonly", tn93: "readonly",
  wasm_bindgen: "readonly",
};

// Generated and vendored code is built, not written, so it isn't linted
const ignores = ["dist/**", "vendor/**", "fonts/**", "sw.js", "_site/**", "coverage/**", "playwright-report/**", "test-results/**"];

// A parameter named _x is kept on purpose (a callback's signature, or Express's
// four-argument error handler), so it isn't reported (#346)
const unusedVars = { argsIgnorePattern: "^_" };
// == null is allowed because it checks for null and undefined together. Any other loose
// comparison carries a disable comment saying why the types may differ (#346).
const rules = {
  "no-undef": "error",
  "no-unused-vars": ["error", unusedVars],
  "eqeqeq": ["error", "always", { null: "ignore" }],
};

// session.data is written through src/session.js, which tells the views what changed (#338).
// The selectors catch assignments into session.data (or self.session.data), delete, ++ and --,
// and calls that mutate what is in it: array methods (push, splice, sort, ...) and the Map,
// Set and node-source methods (set, delete, clear, add, reset, prefer, pick). They can't follow
// an alias (`const nodes = session.data.nodes; nodes.push(...)`), which code review must.
// Only src/session.js is exempt (see the last block).
const inSessionData = "MemberExpression[property.name='data']:matches([object.name='session'], [object.property.name='session'])";
const sessionDataMessage = "Write session.data through src/session.js (MT.session.addNode, setReference, ...), which emits events, not directly (#338)";
const mutators = "push|pop|shift|unshift|splice|sort|reverse|fill|copyWithin|set|delete|clear|add|reset|prefer|pick";
const noDirectData = [
  { selector: "AssignmentExpression > " + inSessionData + ".left", message: sessionDataMessage },
  { selector: "AssignmentExpression > MemberExpression.left:has(" + inSessionData + ")", message: sessionDataMessage },
  { selector: "UpdateExpression > MemberExpression.argument:has(" + inSessionData + ")", message: sessionDataMessage },
  { selector: "UnaryExpression[operator='delete'] > MemberExpression.argument:has(" + inSessionData + ")", message: sessionDataMessage },
  {
    selector: "CallExpression > MemberExpression.callee[property.name=/^(" + mutators + ")$/]:has(" + inSessionData + ")",
    message: sessionDataMessage,
  },
];

// Settings are written through MT.settings.set, so that subscribers hear about them (#327).
// The selectors catch X.widgets[k] =, X.widgets.k = and widgets[k] = in the app code.
// The session upgrades in src/common.js are the exception, with disable comments.
const widgetSelectors = [
  {
    selector: "AssignmentExpression > MemberExpression.left[object.property.name='widgets']",
    message: "Write settings through MT.settings.set (src/settings.js), not session.style.widgets directly (#327)",
  },
  {
    selector: "AssignmentExpression > MemberExpression.left[object.name='widgets']",
    message: "Write settings through MT.settings.set (src/settings.js), not a widgets object directly (#327)",
  },
];
const noDirectWidgets = { "no-restricted-syntax": ["error", ...noDirectData, ...widgetSelectors] };

const common = { ecmaVersion: "latest" };

// src/theme.js and src/https.js stay classic scripts: they run in the head, before anything
// else can (#358). Everything else under src/ is an ES module.
const classicScripts = ["src/theme.js", "src/https.js"];

// The views, ES modules loaded with import() by src/views.js (#339). They get MT, the session and
// temp from the ctx their mount function is given, so those are not globals here and no-undef
// catches a leftover. Library globals stay (Tabulator, d3, ...).
const moduleViews = ["components/*.js"];

module.exports = [
  { ignores },
  {
    files: ["src/**/*.js"],
    ignores: classicScripts,
    languageOptions: { ...common, sourceType: "module", globals: { ...globals.browser, ...appGlobals, ...libGlobals } },
    rules: { ...rules, ...noDirectWidgets },
  },
  {
    files: classicScripts,
    languageOptions: { ...common, sourceType: "script", globals: { ...globals.browser, ...appGlobals, ...libGlobals } },
    rules: { ...rules, ...noDirectWidgets },
  },
  {
    files: moduleViews,
    languageOptions: { ...common, sourceType: "module", globals: { ...globals.browser, ...libGlobals } },
    rules: { ...rules, ...noDirectWidgets },
  },
  {
    // The owner of session.data may write it (#338); it still may not write settings
    files: ["src/session.js"],
    rules: { "no-restricted-syntax": ["error", ...widgetSelectors] },
  },
  {
    files: ["workers/*.js"],
    languageOptions: { ...common, sourceType: "script", globals: { ...globals.worker, ...appGlobals, ...workerGlobals } },
    rules,
  },
  {
    files: ["scripts/**/*.js", "server.js", "eslint.config.js", "playwright.config.js", "test/*.js", "test/unit/**/*.js", "test/golden/**/*.js"],
    languageOptions: { ...common, sourceType: "commonjs", globals: globals.node },
    rules,
  },
  {
    // The bundle entry modules import the libraries (#342); esbuild runs them in the browser
    files: ["scripts/entries/*.js"],
    languageOptions: { ...common, sourceType: "module", globals: globals.browser },
    rules,
  },
  {
    files: ["test/unit/**/*.mjs"],
    languageOptions: { ...common, sourceType: "module", globals: globals.node },
    rules,
  },
  {
    // Specs and the security fixtures run code in the page through page.evaluate and
    // friends; `layout` is the page's GoldenLayout (self.layout), which the specs read
    files: ["test/e2e/**/*.js", "test/security/**/*.js"],
    languageOptions: { ...common, sourceType: "commonjs", globals: { ...globals.node, ...globals.browser, ...appGlobals, ...libGlobals, layout: "readonly" } },
    rules,
  },
];
