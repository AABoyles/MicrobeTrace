// @ts-check
// Settings > Node Filtering > Filter Nodes (#456): builds the rules of the
// node-filters setting, and shows each as a chip with how many nodes it
// removes. The rules themselves are in src/node-filters.js, and
// MT.setNodeVisibility applies them. Like the rest of the Settings dialog,
// a change applies at once. Values and field names come from the data, so
// they are only ever shown as text.
//
// Rules on the network's structure (#588) are made here too, from the Rule
// menu's second group; the filters can hide the rest or select the nodes that
// pass, and a combination can be saved under a name with the session.
import { normalizeFilters, normalizePresets, savePreset, describeRule, emptyFilters, MAX_RULES, MAX_PRESETS } from './node-filters.js';
import * as intl from './format.js';

// How many of a field's values the Value box suggests
const SUGGESTIONS = 200;

/**
 * The rule the inputs describe, or the words saying why they don't (#616, moved out of the page
 * code so it can be tested without one)
 * @param {{ field: string, op: string, value: string, values: string, min: string, max: string, depth?: string, k?: string, selected?: string[] }} inputs
 *   what the boxes hold: `values` is the one-of box's text, one value a line; `selected` the IDs of
 *   the selected nodes, which a rule on nearness starts from (#588)
 * @returns {{ rule: any } | { error: string }}
 */
export function ruleFromInputs({ field, op, value, values, min, max, depth = "1", k = "2", selected = [] }) {
  if (op === "giant-component") return { rule: { op } };
  if (op === "ego") {
    if (!selected.length) return { error: "Select the nodes to start from first." };
    const d = depth === "" ? NaN : +depth;
    if (!Number.isInteger(d) || d < 0 || d > 100) return { error: "Give the number of links as a whole number from 0 to 100." };
    return { rule: { op, ids: selected.slice(), depth: d } };
  }
  if (op === "k-core") {
    const n = k === "" ? NaN : +k;
    if (!Number.isInteger(n) || n < 1) return { error: "Give k as a whole number of at least 1." };
    return { rule: { op, k: n } };
  }
  if (op !== "degree" && op !== "cluster-size" && !field) return { error: "Load nodes to filter them." };
  if (op === "one-of") {
    const list = values.split("\n").map(v => v.trim()).filter(v => v !== "");
    if (!list.length) return { error: "Type the values to keep, one per line." };
    return { rule: { field, op: "one-of", values: list } };
  }
  if (op === "range" || op === "degree" || op === "cluster-size") {
    const from = min === "" ? null : +min, to = max === "" ? null : +max;
    if (from === null && to === null) return { error: "Give a number to start from, or one to end at, or both." };
    // A number box keeps text out, but a rule made another way must not carry NaN (#616)
    if (Number.isNaN(from) || Number.isNaN(to)) return { error: "Give the range as numbers." };
    if (from !== null && to !== null && from > to) return { error: "The first number must not be larger than the second." };
    return { rule: op === "range" ? { field, op, min: from, max: to } : { op, min: from, max: to } };
  }
  if ((op === "before" || op === "after") && !value) return { error: "Choose a date." };
  if (op === "contains" && !value) return { error: "Type the text to look for." };
  return { rule: { field, op, value } };
}

/**
 * The field's first distinct plain values, sorted, to pick from for "is"
 * @param {any[]} nodes
 * @param {string} field
 * @param {number} [limit]
 */
export function suggestedValues(nodes, field, limit = SUGGESTIONS) {
  const seen = new Set();
  for (const d of nodes) {
    if (seen.size >= limit) break;
    const v = Object.hasOwn(d, field) ? d[field] : undefined;
    if (v === null || v === undefined || v === "" || typeof v === "object") continue;
    seen.add(String(v));
  }
  return Array.from(seen).sort();
}

/**
 * A chip's count: with Pass Any what a rule keeps, with Pass All what it removes (when the filters
 * select instead of hide, what it matches or leaves out, #588)
 */
export function chipCountText(match, count, action = "filter") {
  if (action === "select") return match === "any" ? `matches ${intl.count(count.matches)}` : `leaves out ${intl.count(count.fails)}`;
  return match === "any" ? `keeps ${intl.count(count.matches)}` : `removes ${intl.count(count.fails)}`;
}

/** The sentence under the chips */
export function filterSummary(counted, ruleCount) {
  if (counted && counted.action === "select") return `The filters select ${intl.count(counted.kept)} of ${intl.count(counted.total)} nodes.`;
  return counted
    ? `The filters keep ${intl.count(counted.kept)} of ${intl.count(counted.total)} nodes.`
    : ruleCount ? "" : "No filters: every node is shown.";
}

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
  const depth = byId("node-filter-depth"), k = byId("node-filter-k");
  const presetName = byId("node-filter-preset-name"), preset = byId("node-filter-preset");
  const presetError = byId("node-filter-preset-error");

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
    suggestions.replaceChildren(...suggestedValues(env.session.data.nodes, field.value).map(v => {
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

  const add = () => {
    error.hidden = true;
    const selected = env.session.data.nodes.filter(d => d.selected).map(d => String(d._id));
    const made = ruleFromInputs({
      field: field.value, op: op.value, value: value.value, values: values.value, min: min.value, max: max.value,
      depth: depth.value, k: k.value, selected
    });
    if ("error" in made) return fail(made.error);
    const rule = made.rule;
    const filters = current();
    if (filters.rules.length >= MAX_RULES) return fail(`There can be at most ${MAX_RULES} filters.`);
    store(Object.assign({}, filters, { rules: filters.rules.concat([rule]) }));
  };

  const remove = index => {
    const filters = current();
    store(Object.assign({}, filters, { rules: filters.rules.filter((r, i) => i !== index) }));
  };

  // Saved combinations (#588), kept in the session's settings
  const presets = () => normalizePresets(settings.get("node-filter-presets"));
  const presetFail = message => {
    presetError.textContent = message;
    presetError.hidden = false;
  };
  const showPresets = () => {
    const list = presets(), chosen = preset.value;
    preset.replaceChildren(...list.map(p => {
      const option = document.createElement("option");
      option.value = p.name;
      option.textContent = p.name;
      return option;
    }));
    if (list.some(p => p.name === chosen)) preset.value = chosen;
    root.querySelectorAll(".node-filter-presets-row").forEach(el => { el.hidden = !list.length; });
  };
  const saveCurrent = () => {
    presetError.hidden = true;
    const name = presetName.value.trim();
    if (!name) return presetFail("Type a name to save the filters under.");
    if (!current().rules.length) return presetFail("Add a filter to save first.");
    const list = savePreset(presets(), name, current());
    if (!list) return presetFail(`There can be at most ${MAX_PRESETS} saved filters.`);
    settings.set("node-filter-presets", list);
    presetName.value = "";
    preset.value = name;
  };
  const usePreset = () => {
    presetError.hidden = true;
    const found = presets().find(p => p.name === preset.value);
    if (found) store(found.filters);
  };
  const deletePreset = () => {
    presetError.hidden = true;
    settings.set("node-filter-presets", presets().filter(p => p.name !== preset.value));
  };

  // The chips, with each rule's count: with Pass All, the nodes it removes;
  // with Pass Any, the nodes it keeps (a node is removed only by all of them).
  // From the second on, each starts with "and" or "or", so the list reads as
  // the combination it is (#588).
  const show = () => {
    const filters = current();
    const result = env.temp.nodeFilter;
    const counted = result && result.rules.length === filters.rules.length ? result : null;
    byId("node-filter-match-" + filters.match).checked = true;
    byId("node-filter-action-" + filters.action).checked = true;
    chips.replaceChildren(...filters.rules.map((rule, i) => {
      const item = document.createElement("li");
      item.className = "node-filter-chip";
      const words = describeRule(rule);
      if (i > 0) {
        const join = document.createElement("span");
        join.className = "node-filter-chip-join";
        join.textContent = filters.match === "any" ? "or" : "and";
        item.appendChild(join);
      }
      const label = document.createElement("span");
      label.className = "node-filter-chip-text";
      label.textContent = words;
      item.appendChild(label);
      if (counted) {
        const count = document.createElement("span");
        count.className = "node-filter-chip-count";
        count.textContent = chipCountText(filters.match, counted.counts[i], filters.action);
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
    summary.textContent = filterSummary(counted, filters.rules.length);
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
    if (filters.match !== radio.value) store(Object.assign({}, filters, { match: radio.value }));
  }));
  root.querySelectorAll('input[name="node-filter-action"]').forEach(radio => radio.addEventListener("change", () => {
    if (!radio.checked) return;
    const filters = current();
    if (filters.action !== radio.value) store(Object.assign({}, filters, { action: radio.value }));
  }));
  clear.addEventListener("click", () => store(Object.assign(emptyFilters(), { action: current().action })));
  [depth, k].forEach(input => input.addEventListener("keydown", e => {
    if (e.key === "Enter") { e.preventDefault(); add(); }
  }));
  byId("node-filter-preset-save").addEventListener("click", saveCurrent);
  presetName.addEventListener("keydown", e => {
    if (e.key === "Enter") { e.preventDefault(); saveCurrent(); }
  });
  byId("node-filter-preset-apply").addEventListener("click", usePreset);
  byId("node-filter-preset-delete").addEventListener("click", deletePreset);

  // A change applies at once: the nodes it hides go from every view, as the
  // timeline's do. Clusters and links aren't worked out again (#456). Filters
  // that select do it now, and not again until they change (#588): a change of
  // threshold leaves the selection to the person.
  settings.subscribe("node-filters", () => {
    MT.setNodeVisibility(true);
    events.emitTogether(["node-visibility-change", "link-visibility-change"]);
    MT.selectByNodeFilters();
    MT.updateStatistics();
  });
  settings.subscribe("node-filters", show, { reload: true });
  settings.subscribe("node-filter-presets", showPresets, { reload: true });
  events.on("node-visibility-change", show);
  events.on("session-data-change", what => {
    if (!Array.isArray(what) || what.includes("fields") || what.includes("reset")) fillFields();
  });
  byId("global-settings-modal").addEventListener("dialog-show", fillFields);
  showInputs();
  fillFields();
  show();
  showPresets();
}
