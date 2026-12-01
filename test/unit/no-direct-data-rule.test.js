// The noDirectData lint rule must catch writes to session.data through aliases (#432).
const test = require("node:test");
const { RuleTester } = require("eslint");
const rule = require("../../scripts/eslint-rules/no-direct-data.js");

RuleTester.describe = (name, fn) => test.describe(name, fn);
RuleTester.it = (name, fn) => test.it(name, fn);
RuleTester.itOnly = (name, fn) => test.it.only(name, fn);

const tester = new RuleTester({ languageOptions: { ecmaVersion: "latest", sourceType: "module" } });
const bad = (code) => ({ code, errors: [{ messageId: "direct" }] });

tester.run("mt/no-direct-data", rule, {
  valid: [
    "MT.session.addNode(x)",
    "session.data.nodes.map(n => n.id)",
    "const nodes = session.data.nodes.slice(); nodes.push(x)",
    "const nodes = [...session.data.nodes]; nodes.sort()",
    "const other = {}; other.nodes.push(x)",
    "const s = MT.session; s.data.nodes.push(x)",
    "const nodes = session.data.nodes; nodes[0].visible = true",
    "const g = session.data.graph; g.version++",
    "session.style.widgets.x = 1",
    "const d = session.data; const copy = d.nodes.filter(Boolean)",
    "function f(session) { return session.data.nodes.length }",
    "const d = other.data; d.nodes.push(x)",
  ],
  invalid: [
    bad("session.data.nodes.push(x)"),
    bad("session.data = {}"),
    bad("session.data.nodes = []"),
    bad("session.data.nodes[0] = x"),
    bad("delete session.data.nodeFields.x"),
    bad("const d = session.data; d.nodes.push(x)"),
    bad("const n = session.data.nodes; n.push(x)"),
    bad("const n = session.data.nodes; n.splice(0, 1)"),
    bad("const s = self.session; s.data.links.splice(0, 1)"),
    bad("const s = globalThis.session; s.data.links.splice(0, 1)"),
    bad("let d = self.session.data; d.nodes = []"),
    bad("const { data } = session; data.nodes.sort()"),
    bad("const { nodes } = session.data; nodes.push(x)"),
    bad("const { nodes } = session.data; nodes.length = 0"),
    bad("const d = session.data; const n = d.nodes; n.reverse()"),
    bad("const m = session.data.nodeSource; m.clear()"),
    bad("const d = session.data; d.count++"),
    bad("ctx.session.data.links.push(x)"),
    bad("const d = session?.data; d.nodes.push(x)"),
  ],
});
