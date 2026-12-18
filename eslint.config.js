// @ts-check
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
  Cosmos: "readonly", Papa: "readonly",
  TidyTree: "readonly", XLSX: "readonly", alignmentViewer: "readonly",
  d3: "readonly", d3Sankey: "readonly", goldenLayout: "readonly", patristic: "readonly",
  tn93: "readonly", module: "readonly",
  MTWebMCP: "readonly",
};

// Generated and vendored code is built, not written, so it isn't linted
// Agents' worktrees live under .claude/worktrees, each a whole checkout linted on its own
const ignores = ["dist/**", "vendor/**", "fonts/**", "sw.js", "_site/**", "coverage/**", "playwright-report/**", "test-results/**", ".claude/**"];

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
// scripts/eslint-rules/no-direct-data.js catches assignments into session.data, delete, ++, --
// and mutating calls on what is in it, also through simple aliases (#432). Only src/session.js
// is exempt (see the last block).
const dataPlugin = {
  rules: {
    "no-direct-data": require("./scripts/eslint-rules/no-direct-data.js"),
    // HTML sinks stay in src/trusted.js, and workers have no DOM (#666)
    "no-html-sinks": require("./scripts/eslint-rules/no-html-sinks.js"),
    "no-dom-in-workers": require("./scripts/eslint-rules/no-dom-in-workers.js"),
  },
};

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
// Elements are shown and hidden with the hidden attribute (or a state class such as a dropdown
// menu's .show), which Bootstrap's [hidden] rule backs, not with style.display (#694): that copies
// layout into script, and "" falls back to whatever the stylesheet says. These catch el.style.display
// (read or written), d3's .style('display', ...), setProperty('display', ...) and a display key in
// Object.assign(el.style, {...}).
const displayMessage = "Show and hide with the hidden attribute or a state class, not style.display (#694)";
const displaySelectors = [
  { selector: "MemberExpression[object.property.name='style'][property.name='display']", message: displayMessage },
  { selector: "MemberExpression[object.property.name='style'][property.value='display']", message: displayMessage },
  { selector: "CallExpression[callee.property.name=/^(style|setProperty)$/][arguments.0.value='display']", message: displayMessage },
  {
    selector: "CallExpression[callee.object.name='Object'][callee.property.name='assign'][arguments.0.property.name='style'] > ObjectExpression > Property[key.name='display']",
    message: displayMessage,
  },
];
const noDirectWidgets = { "no-restricted-syntax": ["error", ...widgetSelectors, ...displaySelectors], "mt/no-direct-data": "error", "mt/no-html-sinks": "error" };

const common = { ecmaVersion: "latest" };

// src/theme.js stays a classic script: it runs in the head, before anything else can (#358).
// Everything else under src/ is an ES module.
const classicScripts = ["src/theme.js"];

// The views, ES modules loaded with import() by src/views.js (#339). They get MT, the session and
// temp from the ctx their mount function is given, so those are not globals here and no-undef
// catches a leftover. Library globals stay (d3, XLSX, ...).
const moduleViews = ["components/**/*.js"];

module.exports = [
  { ignores },
  {
    files: ["src/**/*.js"],
    ignores: classicScripts,
    languageOptions: { ...common, sourceType: "module", globals: { ...globals.browser, ...appGlobals, ...libGlobals } },
    plugins: { mt: dataPlugin },
    rules: { ...rules, ...noDirectWidgets },
  },
  {
    files: classicScripts,
    languageOptions: { ...common, sourceType: "script", globals: { ...globals.browser, ...appGlobals, ...libGlobals } },
    plugins: { mt: dataPlugin },
    rules: { ...rules, ...noDirectWidgets },
  },
  {
    files: moduleViews,
    languageOptions: { ...common, sourceType: "module", globals: { ...globals.browser, ...libGlobals } },
    plugins: { mt: dataPlugin },
    rules: { ...rules, ...noDirectWidgets },
  },
  {
    // The owner of session.data may write it (#338); it still may not write settings
    files: ["src/session.js"],
    rules: { "no-restricted-syntax": ["error", ...widgetSelectors], "mt/no-direct-data": "off" },
  },
  {
    // The one home of the HTML sinks (#666)
    files: ["src/trusted.js"],
    rules: { "mt/no-html-sinks": "off" },
  },
  {
    files: ["workers/*.js"],
    languageOptions: { ...common, sourceType: "module", globals: globals.worker },
    plugins: { mt: dataPlugin },
    rules: { ...rules, "mt/no-dom-in-workers": "error", "mt/no-html-sinks": "error" },
  },
  {
    files: ["scripts/**/*.js", "server.js", "eslint.config.js", "playwright.config.js", "test/*.js", "test/unit/**/*.js", "test/golden/**/*.js"],
    languageOptions: { ...common, sourceType: "commonjs", globals: globals.node },
    rules,
  },
  {
    // The service worker's code (#194): build-sw.js writes it into sw.js, a classic worker script.
    // It sees a service worker's globals, not Node's, so a slip such as `window`, `document` or
    // `require` is reported (#610)
    files: ["scripts/sw.template.js"],
    languageOptions: { ...common, sourceType: "script", globals: globals.serviceworker },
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
