// The noHtmlSinks and noDomInWorkers lint rules (#666).
const test = require("node:test");
const { RuleTester } = require("eslint");

RuleTester.describe = (name, fn) => test.describe(name, fn);
RuleTester.it = (name, fn) => test.it(name, fn);
RuleTester.itOnly = (name, fn) => test.it.only(name, fn);

const tester = new RuleTester({ languageOptions: { ecmaVersion: "latest", sourceType: "module" } });
const sink = (code) => ({ code, errors: [{ messageId: "sink" }] });
const dom = (code) => ({ code, errors: [{ messageId: "dom" }] });

tester.run("mt/no-html-sinks", require("../../scripts/eslint-rules/no-html-sinks.js"), {
  valid: [
    "el.textContent = x",
    "el.replaceChildren()",
    "const h = el.innerHTML",
    "el.append(html`<b>${x}</b>`)",
    "const o = { DOMParser: 1 }; o.DOMParser",
    "stream.write(x)",
  ],
  invalid: [
    sink("el.innerHTML = x"),
    sink("el.outerHTML = x"),
    sink("el['innerHTML'] = x"),
    sink("el.insertAdjacentHTML('beforeend', x)"),
    sink("el.setHTMLUnsafe(x)"),
    sink("document.write(x)"),
    sink("document.writeln(x)"),
    sink("new DOMParser().parseFromString(x, 'text/html')"),
  ],
});

tester.run("mt/no-dom-in-workers", require("../../scripts/eslint-rules/no-dom-in-workers.js"), {
  valid: [
    "self.postMessage(1)",
    "const document = {}; document.x",
    "function f(window) { return window }",
    "const o = {}; o.document",
  ],
  invalid: [
    dom("document.createElement('a')"),
    dom("window.foo"),
    dom("self.document"),
    dom("globalThis.window"),
  ],
});
