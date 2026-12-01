// @ts-check
// Lint rule: session.data is written through src/session.js, which tells the views what
// changed (#338). The rule follows simple aliases too (#432): `const d = session.data`,
// `const n = session.data.nodes`, `const s = self.session`, `const { data } = session`,
// `const { nodes } = session.data`. It reports assignments into session.data, delete, ++ and --,
// and calls of mutating array/Map/Set/node-source methods on anything inside it. Setting a
// property of one node or cluster (`node.visible = true`) stays allowed: node flags are set in
// place (AGENTS.md), and so are the fields of the graph store.
// It can't follow a value through a function call or a reassignment; code review must.
"use strict";

const MUTATORS = new Set(["push", "pop", "shift", "unshift", "splice", "sort", "reverse", "fill", "copyWithin", "set", "delete", "clear", "add", "reset", "prefer", "pick"]);
const MESSAGE = "Write session.data through src/session.js (MT.session.addNode, setReference, ...), which emits events, not directly (#338)";

function propName(node) {
  if (!node.computed && node.property.type === "Identifier") return node.property.name;
  if (node.computed && node.property.type === "Literal" && typeof node.property.value === "string") return node.property.value;
  return null;
}

function findVariable(scope, name) {
  for (let s = scope; s; s = s.upper) {
    const v = s.set.get(name);
    if (v) return v;
  }
  return null;
}

module.exports = {
  meta: {
    type: "problem",
    schema: [],
    messages: { direct: MESSAGE },
  },
  create(context) {
    const sourceCode = context.sourceCode;

    // What an expression refers to: "session", "data" (session.data itself), "field"
    // (session.data.nodes and the like), "deep" (anything further in), or null
    function level(node, depth = 0) {
      if (!node || depth > 8) return null;
      if (node.type === "ChainExpression") return level(node.expression, depth + 1);
      if (node.type === "Identifier") {
        const variable = findVariable(sourceCode.getScope(node), node.name);
        const def = variable && variable.defs.length === 1 ? variable.defs[0] : null;
        if (def && def.type === "Variable" && def.node.init) return levelOfBinding(def.node.id, def.node.init, node.name, depth);
        return node.name === "session" ? "session" : null;
      }
      if (node.type === "MemberExpression") {
        const name = propName(node);
        // MT.session is the module of write functions, not the data
        if (name === "session") {
          const o = node.object;
          if (o.type === "Identifier" && o.name === "MT") return null;
          return "session";
        }
        const from = level(node.object, depth + 1);
        if (from === "session") return name === "data" ? "data" : null;
        if (from === "data") return "field";
        if (from === "field" || from === "deep") return "deep";
      }
      return null;
    }

    // Where `name` ends up when it is bound by `id` (an Identifier or an object pattern) to `init`
    function levelOfBinding(id, init, name, depth) {
      if (id.type === "Identifier") return level(init, depth + 1);
      if (id.type !== "ObjectPattern") return null;
      const from = level(init, depth + 1);
      if (!from) return null;
      for (const p of id.properties) {
        if (p.type !== "Property" || p.value.type !== "Identifier" || p.value.name !== name) continue;
        const key = p.key.type === "Identifier" && !p.computed ? p.key.name : null;
        if (from === "session") return key === "data" ? "data" : null;
        return from === "data" ? "field" : "deep";
      }
      return null;
    }

    const isData = (node) => {
      const l = level(node);
      return l === "data" || l === "field" || l === "deep";
    };
    const unchain = (n) => (n && n.type === "ChainExpression" ? n.expression : n);
    const checkTarget = (node) => {
      const target = unchain(node);
      if (!target || target.type !== "MemberExpression") return;
      const l = level(target);
      // session.data = x, session.data.nodes = x, session.data.nodes[i] = x
      // nodes.length = 0 truncates the array
      const truncates = propName(target) === "length" && level(target.object) === "field";
      if (l === "data" || l === "field" || truncates || (target.computed && level(target.object) === "field")) context.report({ node: target, messageId: "direct" });
    };

    return {
      AssignmentExpression(node) { checkTarget(node.left); },
      UpdateExpression(node) { checkTarget(node.argument); },
      UnaryExpression(node) {
        // Deleting anything inside session.data changes what the views show
        const t = unchain(node.argument);
        if (node.operator === "delete" && t.type === "MemberExpression" && isData(t)) context.report({ node: t, messageId: "direct" });
      },
      CallExpression(node) {
        const callee = unchain(node.callee);
        if (callee.type !== "MemberExpression") return;
        const name = propName(callee);
        if (name && MUTATORS.has(name) && isData(callee.object)) context.report({ node: callee, messageId: "direct" });
      },
    };
  },
};
