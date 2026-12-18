// @ts-check
// Lint rule: workers/** are module workers with no DOM (#666). `globals.worker` already leaves
// `document` and `window` undefined, but this names the mistake outright and also catches
// `self.document`, `globalThis.window` and the like, which no-undef can't. It reports a read of
// the free `document` or `window`, or of either as a property of self, globalThis or this.
"use strict";

const NAMES = new Set(["document", "window"]);
const MESSAGE = "A worker has no DOM: `{{name}}` is not available in workers/ (#666)";

module.exports = {
  meta: { type: "problem", schema: [], messages: { dom: MESSAGE } },
  create(context) {
    const sourceCode = context.sourceCode;
    return {
      Program(program) {
        const scope = sourceCode.getScope(program);
        // Free references (not declared in the file) to document or window
        for (const ref of scope.through) {
          if (NAMES.has(ref.identifier.name)) context.report({ node: ref.identifier, messageId: "dom", data: { name: ref.identifier.name } });
        }
      },
      MemberExpression(node) {
        if (node.computed || node.property.type !== "Identifier" || !NAMES.has(node.property.name)) return;
        const o = node.object;
        if (o.type === "ThisExpression" || (o.type === "Identifier" && (o.name === "self" || o.name === "globalThis"))) {
          context.report({ node, messageId: "dom", data: { name: node.property.name } });
        }
      },
    };
  },
};
