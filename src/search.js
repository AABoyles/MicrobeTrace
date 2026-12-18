// @ts-check
// The search box: it selects the nodes whose search field matches what is typed, lists the
// matching values as suggestions, and is what WebMCP's search_nodes and clear_selection
// drive through MT.search and MT.clearSearch. Moved out of src/index.js (#614).
import * as intl from './format.js';

/**
 * @param {any} MT
 * @param {any} env the page's `self`, which supplies the session
 * @param {{ note: (text: string) => void }} page `note` gives the page what the search found, for its selection announcement
 */
export function installSearch(MT, env, { note }) {
  /** @type {(id: string) => any} */
  const byId = id => document.getElementById(id);
  const on = (id, type, fn) => byId(id).addEventListener(type, fn);
  const settings = MT.settings, events = MT.events;
  const get = key => settings.get(key);

  const search = byId("search"), results = byId("search-results");
  const countBox = byId("search-count"), previous = byId("search-previous"), next = byId("search-next");

  // The matches the search steps through (#575): the shown nodes it selected, in the data's
  // order, and which of them the views are showing. Each move is told with search-match-change,
  // which the network answers by bringing that node to the middle and ringing it.
  /** @type {string[]} */
  let matches = [];
  let current = -1;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let matchTimer;
  const showCount = () => {
    countBox.textContent = matches.length ? `${intl.count(current + 1)} of ${intl.count(matches.length)}` : "";
    previous.disabled = next.disabled = !matches.length;
  };
  const tellMatch = () => {
    clearTimeout(matchTimer);
    events.emit("search-match-change", { id: current < 0 ? null : matches[current], index: current, count: matches.length });
  };
  // After a search the first match is shown; while the user types, only once they pause, so the
  // view doesn't swing about on every key
  const findMatches = (wait = 0) => {
    matches = search.value === "" ? [] : env.session.data.nodes.filter(node => node.selected && node.visible).map(node => String(node._id));
    current = matches.length ? 0 : -1;
    showCount();
    clearTimeout(matchTimer);
    if (wait) matchTimer = setTimeout(tellMatch, wait);
    else tellMatch();
  };
  // Next (1) or previous (-1) match, round from the last to the first
  const step = by => {
    if (!matches.length) return;
    current = (current + by + matches.length) % matches.length;
    showCount();
    hideResults();
    tellMatch();
  };
  previous.addEventListener("click", () => step(-1));
  next.addEventListener("click", () => step(1));
  // The box is a combobox over its suggestions (the list is never focused:
  // the active suggestion is named by aria-activedescendant)
  const options = () => Array.from(results.querySelectorAll("li"));
  const setActive = li => {
    options().forEach(o => {
      o.classList.toggle("active", o === li);
      o.setAttribute("aria-selected", o === li);
    });
    if (li) {
      search.setAttribute("aria-activedescendant", li.id);
      li.scrollIntoView({ block: "nearest" });
    } else {
      search.removeAttribute("aria-activedescendant");
    }
  };
  const hideResults = () => {
    results.replaceChildren();
    results.style.display = "none";
    search.setAttribute("aria-expanded", "false");
    search.removeAttribute("aria-activedescendant");
  };
  const showResults = () => {
    results.style.display = "block";
    search.setAttribute("aria-expanded", "true");
  };

  //#298: match case and match whole words, then search again. The buttons
  // show whether they're on.
  [["casesensitivebutton", "search-case-sensitive"], ["wholewordbutton", "search-whole-word"], ["regexbutton", "search-regex"]].forEach(([id, key]) => {
    const button = byId(id);
    const show = pressed => {
      button.classList.toggle("active", !!pressed);
      button.setAttribute("aria-pressed", !!pressed);
    };
    on(id, "click", () => {
      settings.set(key, !get(key));
      runSearch();
      hideResults();
    });
    settings.subscribe(key, show, { reload: true });
    show(get(key));
  });

  // The box says which field it searches
  const showField = field => { search.placeholder = "Search nodes by " + MT.titleize(field); };
  settings.subscribe("search-field", showField, { reload: true });
  showField(get("search-field"));

  // A search for value selects the nodes whose search field matches it
  // Typed text is plain text unless the user turns on the regex button (#402): a pattern such as
  // (a|a)*b could otherwise freeze the page on every keystroke.
  const escapeText = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = value => {
    if (!get("search-regex")) value = escapeText(value);
    if (get("search-whole-word")) value = "\\b" + value + "\\b";
    return get("search-case-sensitive") ? new RegExp(value) : new RegExp(value, "i");
  };
  const selectMatches = (re, value) => {
    const field = get("search-field");
    env.session.data.nodes.forEach(node => {
      if (!node[field]) node.selected = false;
      if (typeof node[field] === "string") node.selected = re.test(node[field]);
      if (typeof node[field] === "number") node.selected = node[field] + "" === value;
    });
  };
  // Choosing a suggestion searches for exactly it
  const choose = li => {
    const v = li.dataset.value;
    search.value = v;
    hideResults();
    selectMatches(new RegExp(get("search-whole-word") ? "\\b" + escapeText(v) + "\\b" : escapeText(v), get("search-case-sensitive") ? "" : "i"), v);
    events.emit("node-selection-change");
    findMatches();
  };

  search.addEventListener("blur", () => setTimeout(hideResults, 300));
  // (A click on a suggestion shouldn't take focus from the box)
  results.addEventListener("mousedown", e => e.preventDefault());
  search.addEventListener("keydown", e => {
    const open = results.style.display === "block";
    const items = options().filter(li => !li.classList.contains("no-matches"));
    const at = items.findIndex(li => li.classList.contains("active"));
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!open || !items.length) return;
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive(items[at < 0 ? (step > 0 ? 0 : items.length - 1) : (at + step + items.length) % items.length]);
    } else if (e.key === "Enter") {
      if (open && at >= 0) {
        e.preventDefault();
        choose(items[at]);
      } else if (matches.length) {
        // Enter goes to the next match, Shift+Enter to the one before (#575)
        e.preventDefault();
        step(e.shiftKey ? -1 : 1);
      }
    } else if (e.key === "Escape") {
      if (open) {
        e.preventDefault();
        e.stopPropagation();
        hideResults();
      }
    }
  });
  // Searches for the text in the box: selects the matches, and lists them as suggestions
  function runSearch() {
    const nodes = env.session.data.nodes;
    const value = search.value;
    hideResults();
    search.classList.remove("is-invalid");
    if (value === "") {
      nodes.forEach(node => node.selected = false);
    } else {
      const field = get("search-field");
      const values = Array.from(new Set(nodes.filter(node => node[field]).map(node => `${node[field]}`))).sort();
      let re;
      try {
        re = pattern(value);
      } catch {
        return; // not yet a whole pattern
      }
      // Suggestions, each of which searches for itself
      let count = 0;
      values.filter(v => v.match(re)).forEach(v => {
        const li = document.createElement("li");
        li.textContent = v;
        li.dataset.value = v;
        li.id = "search-option-" + (count++);
        li.setAttribute("role", "option");
        li.setAttribute("aria-selected", "false");
        li.addEventListener("click", () => choose(li));
        results.append(li);
        showResults();
      });
      selectMatches(re, value);
      // Nothing matches: the box says so, where the suggestions would be
      if (!nodes.some(node => node.selected)) {
        search.classList.add("is-invalid");
        const li = document.createElement("li");
        li.className = "no-matches";
        li.id = "search-no-matches";
        li.setAttribute("role", "option");
        li.setAttribute("aria-disabled", "true");
        li.textContent = "No matches";
        results.append(li);
        showResults();
      }
      note(count ? `${intl.count(count)} suggestion${count === 1 ? "" : "s"}` : "No matches");
    }
    events.emit("node-selection-change");
    findMatches(typing ? 300 : 0);
  }
  let typing = false;
  search.addEventListener("input", () => {
    typing = true;
    try {
      runSearch();
    } finally {
      typing = false;
    }
  });
  settings.subscribe("search-field", runSearch);

  // The search box for code (WebMCP's search_nodes and clear_selection), which searches as the
  // user does rather than writing the box itself (#242, #437). regex, if given, turns the regex
  // button on or off first; otherwise it stays as the user left it (#402).
  MT.search = (text, /** @type {{ regex?: boolean }} */ { regex } = {}) => {
    if (regex !== undefined) settings.set("search-regex", !!regex);
    search.value = String(text);
    runSearch();
  };
  // Empties the box, leaving the selection as it is
  MT.clearSearch = () => {
    search.value = "";
    search.classList.remove("is-invalid");
    hideResults();
    findMatches();
  };
  // Steps through the matches as the Previous and Next buttons do (for code and tests)
  MT.searchStep = step;

  // The search form is hidden until Edit > Find or Ctrl+F opens it, which puts
  // the focus in its box (once there is data to search); its close button hides
  // it again and gives the focus to the page.
  const searchForm = byId("search-form");
  MT.showSearch = (show = true, { focus = show } = {}) => {
    searchForm.hidden = !show;
    if (show && focus && !search.disabled) {
      search.focus();
      search.select();
    } else if (!show && searchForm.contains(document.activeElement)) {
      byId("main-panel").focus();
    }
  };
  byId("find-button").addEventListener("click", () => MT.showSearch());
  byId("search-close").addEventListener("click", () => MT.showSearch(false));
}
