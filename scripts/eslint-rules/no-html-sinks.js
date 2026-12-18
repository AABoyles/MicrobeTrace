// @ts-check
// Lint rule: HTML sinks stay in src/trusted.js (#666). Trusted Types (#486) is enforced only
// by Chromium, so Firefox and Safari would take a plain string; this catches a string sink at
// authoring time in every browser. It reports a write to innerHTML or outerHTML, a call of
// insertAdjacentHTML, setHTMLUnsafe or document.write(ln), and any use of DOMParser.
// Make markup with the `html` tag, parseInert or fetchViewHTML from src/trusted.js. A use
// that is safe (it is given TrustedHTML) says so with a disable comment.
"use strict";

const PROPERTIES = new Set(["innerHTML", "outerHTML"]);
const CALLS = new Set(["insertAdjacentHTML", "setHTMLUnsafe"]);
const MESSAGE = "{{what}} is an HTML sink: make markup with the html tag or parseInert from src/trusted.js (#666)";

function propName(node) {
  if (!node.computed && node.property.type === "Identifier") return node.property.name;
  if (node.computed && node.property.type === "Literal" && typeof node.property.value === "string") return node.property.value;
  return null;
}

module.exports = {
  meta: { type: "problem", schema: [], messages: { sink: MESSAGE } },
  create(context) {
    const report = (node, what) => context.report({ node, messageId: "sink", data: { what } });
    return {
      AssignmentExpression(node) {
        const t = node.left;
        if (t.type === "MemberExpression") {
          const name = propName(t);
          if (name && PROPERTIES.has(name)) report(t, name);
        }
      },
      CallExpression(node) {
        const callee = node.callee.type === "ChainExpression" ? node.callee.expression : node.callee;
        if (callee.type !== "MemberExpression") return;
        const name = propName(callee);
        if (!name) return;
        if (CALLS.has(name)) report(callee, name);
        else if ((name === "write" || name === "writeln") && callee.object.type === "Identifier" && callee.object.name === "document") report(callee, "document." + name);
      },
      Identifier(node) {
        if (node.name !== "DOMParser") return;
        const p = node.parent;
        // (A property called DOMParser on some other object is not the constructor)
        if (p.type === "MemberExpression" && p.property === node && !p.computed) return;
        if (p.type === "Property" && p.key === node && !p.computed) return;
        report(node, "DOMParser");
      },
    };
  },
};
