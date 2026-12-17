// @ts-check
// Settings > Node Filtering > Filter Nodes (#456): builds the rules of the
// node-filters setting, and shows each as a chip with how many nodes it
// removes. The rules themselves are in src/node-filters.js, and
// MT.setNodeVisibility applies them. Like the rest of the Settings dialog,
// a change applies at once. Values and field names come from the data, so
// they are only ever shown as text.
import { normalizeFilters, describeRule, emptyFilters, MAX_RULES } from './node-filters.js';
import * as intl from './format.js';

// How many of a field's values the Value box suggests
const SUGGESTIONS = 200;

/**
 * @param {any} MT the page's MT
 * @param {any} env what holds the session (the page's self)
 */
export function installNodeFilterUI(MT, env) {
  const byId = id => /** @type {any} */ (document.getElementById(id));
  const settings = MT.settings, events = MT.events;
  const root = byId("node-filters");
  if (!root) return;
  const field = byId("node-filter-field"), op = byId("node-filter-op");
  const value = byId("node-filter-value"), values = byId("node-filter-values");
  const min = byId("node-filter-min"), max = byId("node-filter-max");
  const error = byId("node-filter-error"), chips = byId("node-filter-chips");
  const summary = byId("node-filter-summary"), clear = byId("node-filter-clear");
  const suggestions = byId("node-filter-suggestions");

  const current = () => normalizeFilters(settings.get("node-filters"));
  const store = filters => settings.set("node-filters", filters);

  // Only the inputs the chosen rule takes are shown
  const showInputs = () => {
    root.querySelectorAll(".node-filter-input").forEach(el => {
      el.hidden = !el.dataset.ops.split(" ").includes(op.value);
    });
    value.type = op.value === "before" || op.value === "after" ? "date" : "text";
  };

  // The field's first distinct values, to pick from for "is"
  const suggest = () => {
    const seen = new Set();
    const f = field.value;
    for (const d of env.session.data.nodes) {
      if (seen.size >= SUGGESTIONS) break;
      const v = Object.hasOwn(d, f) ? d[f] : undefined;
      if (v === null || v === undefined || v === "" || typeof v === "object") continue;
      seen.add(String(v));
    }
    suggestions.replaceChildren(...Array.from(seen).sort().map(v => {
      const option = document.createElement("option");
      option.value = v;
      return option;
    }));
  };

  const fillFields = () => {
    const chosen = field.value;
    MT.fillSelect(field, env.session.data.nodeFields.filter(f => f !== "selected" && f !== "visible"));
    if (Array.from(field.options).some(o => o.value === chosen)) field.value = chosen;
    suggest();
  };

  const fail = message => {
    error.textContent = message;
    error.hidden = false;
  };

  const ruleFromInputs = () => {
    const f = field.value;
    if (!f) return fail("Load nodes to filter them.");
    if (op.value === "one-of") {
      const list = values.value.split("\n").map(v => v.trim()).filter(v => v !== "");
      if (!list.length) return fail("Type the values to keep, one per line.");
      return { field: f, op: "one-of", values: list };
    }
    if (op.value === "range") {
      const from = min.value === "" ? null : +min.value, to = max.value === "" ? null : +max.value;
      if (from === null && to === null) return fail("Give a number to start from, or one to end at, or both.");
      if (from !== null && to !== null && from > to) return fail("The first number must not be larger than the second.");
      return { field: f, op: "range", min: from, max: to };
    }
    if ((op.value === "before" || op.value === "after") && !value.value) return fail("Choose a date.");
    if (op.value === "contains" && !value.value) return fail("Type the text to look for.");
    return { field: f, op: op.value, value: value.value };
  };

  const add = () => {
    error.hidden = true;
    const rule = ruleFromInputs();
    if (!rule) return;
    const filters = current();
    if (filters.rules.length >= MAX_RULES) return fail(`There can be at most ${MAX_RULES} filters.`);
    store({ match: filters.match, rules: filters.rules.concat([rule]) });
  };

  const remove = index => {
    const filters = current();
    store({ match: filters.match, rules: filters.rules.filter((r, i) => i !== index) });
  };

  // The chips, with each rule's count: with Pass All, the nodes it removes;
  // with Pass Any, the nodes it keeps (a node is removed only by all of them)
  const show = () => {
    const filters = current();
    const result = env.temp.nodeFilter;
    const counted = result && result.rules.length === filters.rules.length ? result : null;
    byId("node-filter-match-" + filters.match).checked = true;
    chips.replaceChildren(...filters.rules.map((rule, i) => {
      const item = document.createElement("li");
      item.className = "node-filter-chip";
      const words = describeRule(rule);
      const label = document.createElement("span");
      label.className = "node-filter-chip-text";
      label.textContent = words;
      item.appendChild(label);
      if (counted) {
        const count = document.createElement("span");
        count.className = "node-filter-chip-count";
        const c = counted.counts[i];
        count.textContent = filters.match === "any"
          ? `keeps ${intl.count(c.matches)}`
          : `removes ${intl.count(c.fails)}`;
        item.appendChild(count);
      }
      const button = document.createElement("button");
      button.type = "button";
      button.className = "btn-close btn-sm";
      button.setAttribute("aria-label", "Remove filter: " + words);
      button.title = "Remove this filter";
      button.addEventListener("click", () => remove(i));
      item.appendChild(button);
      return item;
    }));
    clear.hidden = !filters.rules.length;
    summary.textContent = counted
      ? `The filters keep ${intl.count(counted.kept)} of ${intl.count(counted.total)} nodes.`
      : filters.rules.length ? "" : "No filters: every node is shown.";
  };

  op.addEventListener("change", showInputs);
  field.addEventListener("change", suggest);
  byId("node-filter-add").addEventListener("click", add);
  [value, min, max].forEach(input => input.addEventListener("keydown", e => {
    if (e.key === "Enter") { e.preventDefault(); add(); }
  }));
  root.querySelectorAll('input[name="node-filter-match"]').forEach(radio => radio.addEventListener("change", () => {
    if (!radio.checked) return;
    const filters = current();
    if (filters.match !== radio.value) store({ match: radio.value, rules: filters.rules });
  }));
  clear.addEventListener("click", () => store(emptyFilters()));

  // A change applies at once: the nodes it hides go from every view, as the
  // timeline's do. Clusters and links aren't worked out again (#456).
  settings.subscribe("node-filters", () => {
    MT.setNodeVisibility(true);
    events.emitTogether(["node-visibility-change", "link-visibility-change"]);
    MT.updateStatistics();
  });
  settings.subscribe("node-filters", show, { reload: true });
  events.on("node-visibility-change", show);
  events.on("session-data-change", what => {
    if (!Array.isArray(what) || what.includes("fields") || what.includes("reset")) fillFields();
  });
  byId("global-settings-modal").addEventListener("dialog-show", fillFields);
  showInputs();
  fillFields();
  show();
}
