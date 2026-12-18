// @ts-check
// MicrobeTrace's page: the menus, the global settings, the color tables and
// network statistics, the global timeline and search. The views are in
// components/; what they share is in src/common.js. It is an ES module (#358): it
// imports the leaf modules it uses and reads only the page's MT, session and temp
// from self.
// mt.js makes MT; importing it here means MT exists whatever order the page lists the scripts in
import './mt.js';
import { db } from './db.js';
import { MTBind } from './binder.js';
import { deleteOwnedStorage } from './owned-storage.js';
import { onControllerChange } from './update-reload.js';
import { watchOffline, watchViewMenu, markUnavailable } from './offline.js';
import { installShare } from './share.js';
import { installThemeColors } from './theme-colors.js';
import { installOpenSession } from './open-session.js';
import { installStashDialogs } from './stash-dialogs.js';
import { installLinkFiltering } from './link-filtering.js';
import { installThresholdHistogram } from './threshold-histogram.js';
import { installSearch } from './search.js';
import { installTimeline } from './timeline.js';
import { installStatistics } from './statistics.js';
import { installNetworkStatisticsFields } from './network-statistics-fields.js';
import { installColorTables } from './color-table.js';
import { installSessionSave } from './session-save.js';
import { canPickSave, fileOf } from './file-access.js';
import { installThresholdSweepPanel } from './threshold-sweep-panel.js';
import { installCommunitiesPanel } from './communities-panel.js';
import { installNodeFilterUI } from './node-filters-ui.js';
import { scriptURL } from './trusted.js';
import { dialogById, installDialogs, openDialog, whenDialog } from './dialogs.js';
import { installTabs } from './tabs.js';
import { installCollapse } from './collapse.js';
import { installHelix } from './dna.js';
import { installCspReport } from './csp-report.js';

// Policy violations go to the loading log, which reads the session when one happens (#670)
installCspReport(line => session.messages.push(line));

document.addEventListener("DOMContentLoaded", () => {
  "use strict";

  // Typed any: callers use the control-specific properties (value, checked, disabled).
  /** @type {(id: string) => any} */
  const byId = id => document.getElementById(id);
  const all = selector => Array.from(document.querySelectorAll(selector));
  const on = (id, type, fn) => byId(id).addEventListener(type, fn);
  // The dialogs and menus (on the browser's <dialog> and popover, #490)
  installDialogs(MT, self);
  installTabs(MT, self);
  installCollapse(MT, self);
  // (By ID: Save, Share, Help and the other dialogs only needed once open are fetched the
  // first time they open, src/fragments/, #663. Their controls are wired with whenDialog.)
  const modal = dialogById;
  // The loading dialog's base pairs, which turn with the helix (#514)
  installHelix(byId("loading-information-modal"));

  // The link in the notice shown when the stylesheets don't load
  byId("reload-link").addEventListener("click", e => { e.preventDefault(); location.reload(); });

  // The features the app needs from startup on: WebAssembly (the distance
  // workers), Web Workers (every computation) and IndexedDB (stashed sessions
  // and the license). WebGL is only needed when the 2D network opens, which
  // reports its own failure, so it isn't checked here (#232).
  const missing = [];
  if (typeof WebAssembly === "undefined") missing.push("WebAssembly");
  if (typeof Worker === "undefined") missing.push("Web Workers");
  if (typeof indexedDB === "undefined") missing.push("IndexedDB");
  if (missing.length) {
    byId("unsupported-features").textContent = " (it lacks " + missing.join(", ") + ")";
    byId("unsupported-browser").classList.add("shown");
    throw new Error("MicrobeTrace Classic needs " + missing.join(", ") + ", which this browser lacks.");
  } else {
    byId("unsupported-browser").remove();
  }

  // Before anything else gets done, ask the user to accept the legal agreement
  db.getItem("licenseAccepted").then(function(accepted) {
    if (!accepted) {
      on("accept-agreement", "click", function() { db.setItem("licenseAccepted", new Date()); });
      modal("license-agreement", { backdrop: "static", keyboard: false }).show();
    }
  });

  on("reject-agreement", "click", function() { byId("reject-message").hidden = false; });

  // Delete everything this app keeps in the browser (#262)
  on("delete-everything", "click", function() {
    modal("about-modal").hide();
    openDialog("delete-everything-modal", {}, () => { byId("delete-everything-error").hidden = true; });
  });
  whenDialog("delete-everything-modal", () => on("delete-everything-confirm", "click", async function() {
    const button = byId("delete-everything-confirm");
    button.disabled = true;
    try {
      if (self.temp && self.temp.autostash) clearInterval(self.temp.autostash.interval);
      await db.deleteAll();
      // Only what MicrobeTrace owns: the origin is shared with other sites (#397)
      await deleteOwnedStorage(self);
      MT.reload();
    } catch (error) {
      button.disabled = false;
      const message = byId("delete-everything-error");
      message.textContent = "Couldn't delete everything: " + ((error && error.message) || error);
      message.hidden = false;
    }
  }));

  /** @type {Promise<ServiceWorkerRegistration | void> | null} */
  let viewsRegistered = null;
  if ("serviceWorker" in navigator) {
    // A new version is installed in the background but waits, so a session in
    // progress isn't swapped under the user: they choose when to reload (#194)
    // (The first install claims the page too; that needs no reload.)
    let reloading = false;
    const hadController = !!navigator.serviceWorker.controller;
    // Only the tab that accepted the update reloads; the others may hold unsaved work (#438)
    let requestedHere = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      const action = onControllerChange({ hadController, reloading, requestedHere });
      if (action === "reload") {
        reloading = true;
        location.reload();
      } else if (action === "notify") {
        MT.toast.info("MicrobeTrace Classic was updated in another tab; reload when you're ready.", 0, clicked => {
          if (clicked) location.reload();
        }, { action: "Reload" });
        reloading = true;
      }
    });
    const offerUpdate = worker => {
      MT.toast.info("A new version is available. Click here to reload (unsaved work will be lost).", 0, clicked => {
        if (clicked) {
          requestedHere = true;
          worker.postMessage({ type: "SKIP_WAITING" });
        }
      }, { action: "Reload" });
    };
    // Registered once the page has loaded (#421): installing the worker downloads the app shell,
    // which on a first visit would otherwise compete with the page's own files for a slow connection.
    const register = () => navigator.serviceWorker.register(scriptURL("sw.js")).then(registration => {
      if (!registration) return;
      // Only an update has a controller already; the first install needs no prompt
      if (registration.waiting && navigator.serviceWorker.controller) offerUpdate(registration.waiting);
      registration.addEventListener("updatefound", () => {
        const worker = registration.installing;
        worker.addEventListener("statechange", () => {
          if (worker.state === "installed" && navigator.serviceWorker.controller) offerUpdate(worker);
        });
      });
      return registration;
    }).catch(error => {
      console.error("Service Worker Registration failed with " + error);
    });
    /** @type {Promise<ServiceWorkerRegistration | void>} */
    const registered = document.readyState === "complete" ? register()
      : new Promise(resolve => addEventListener("load", () => resolve(register()), { once: true }));
    // Once registered and idle, the rest of the app is saved for offline use, and the menu bar shows how much is (#531)
    watchOffline(byId("offline-status"), { registered, fromCache: hadController });
    viewsRegistered = registered;
  } else watchOffline(byId("offline-status"), { registered: null, fromCache: false });
  // Offline, the View menu marks the views it can't open (#532)
  watchViewMenu(all(".viewbutton"), {
    menu: document.querySelector(".view-menu")?.previousElementSibling ?? null,
    registered: viewsRegistered,
    loaded: view => temp.componentCache.has(view)
  });

  MT.session.reset();
  MT.createLayout();

  const settings = MT.settings, events = MT.events;
  const get = key => settings.get(key);

  // The page starts below the menu bar, however many rows it wraps onto, and
  // whatever changes its height (a menu, the search form, zoom, fonts). The
  // border-box height is used, not offsetHeight, which rounds to whole pixels and
  // would leave the views a fraction of a pixel under the bar. It is set on the
  // next frame, and only when it changes: moving the page from inside the
  // observer resized the views' own observed elements as it ran, which WebKit
  // reported as an uncaught "ResizeObserver loop" error (#431)
  const navbar = /** @type {HTMLElement} */ (document.querySelector("nav.navbar"));
  let navbarHeight = "";
  new ResizeObserver(entries => requestAnimationFrame(() => {
    const height = entries[entries.length - 1].borderBoxSize[0].blockSize + "px";
    if (height === navbarHeight) return;
    navbarHeight = height;
    document.body.style.setProperty("--navbar-height", height);
  })).observe(navbar, { box: "border-box" });

  // Dialogs can be dragged by their headers
  document.addEventListener("mousedown", ev => {
    const e = /** @type {MouseEvent & { target: Element }} */ (ev);
    const header = e.target.closest && e.target.closest(".modal-header");
    if (!header || e.target.closest("button")) return;
    const dialog = /** @type {HTMLElement} */ (header.closest(".modal"));
    const move = e => {
      dialog.style.top = (parseFloat(getComputedStyle(dialog).top) + e.movementY) + "px";
      dialog.style.left = (parseFloat(getComputedStyle(dialog).left) + e.movementX) + "px";
    };
    document.addEventListener("mousemove", move);
    document.addEventListener("mouseup", () => document.removeEventListener("mousemove", move), { once: true });
  });

  // The menus ---------------------------------------------------------------

  // Stashing, Recall, the replace confirmation and the recovery of an autostashed session:
  // src/stash-dialogs.js (#614)
  installStashDialogs(MT, self, { modal });

  whenDialog("session-save-modal", () => MT.defaultFilename(byId("save-file-name")));

  const { saveFailed } = installSessionSave(MT, self);

  // File > Save (and Ctrl+S): in place when the session has a file (#493), else the Save dialog.
  // File > Save As (shown where the browser can save in place) always opens the dialog.
  const showSaveDialog = () => {
    // (Right after a save, while it is still fading out, it opens again at once: src/dialogs.js)
    modal("session-save-modal").show();
  };
  const save = () => {
    if (!fileOf(self.session)) return showSaveDialog();
    MT.saveInPlace().then(file => { if (file) MT.toast.success("Saved to " + file); }, error => saveFailed(error, false));
  };
  byId("save-as-tab").hidden = !canPickSave(self);
  on("save-data-tab", "click", save);
  on("save-as-tab", "click", showSaveDialog);
  // (Save writes in place, with no dialog, once the session has a file: its name says so)
  const saveItem = byId("save-data-tab");
  saveItem.closest(".dropdown-menu").addEventListener("menu-show", () => {
    saveItem.firstChild.nodeValue = fileOf(self.session) ? "Save " : "Save… ";
  });

  installShare(MT, self, { byId, on, modal });
  // The analysis report is a web page to open, not a file to open again, so it is never zipped (#453)
  const showCompress = () => { byId("save-compress-row").hidden = byId("save-file-format").value === "report"; };
  whenDialog("session-save-modal", dialog => {
    on("save-file-format", "change", showCompress);
    dialog.addEventListener("dialog-show", showCompress);
    on("save-data", "click", saveFromDialog);
  });

  function saveFromDialog() {
    if (byId("save-file-format").value === "report") {
      MT.saveReport({ name: byId("save-file-name").value }).then(file => MT.toast.success("Saved the report as " + file), error => {
        console.error(error);
        MT.toast.error("The report couldn't be made: " + (error && error.message ? error.message : error));
      });
      return;
    }
    const compress = byId("save-file-compress").checked;
    MT.saveSession({ format: byId("save-file-format").value, compress, pick: true }).then(file => { if (file) MT.toast.success("Saved as " + file); }, error => saveFailed(error, compress));
  }

  // The skip link moves focus to the main region (a bare #main-panel link
  // would also change the address, which a "#demo" start reads)
  on("skip-link", "click", e => {
    e.preventDefault();
    byId("main-panel").focus();
  });
  // Opening session files, from File > Open or from the desktop: src/open-session.js (#614)
  installOpenSession(MT, self);

  on("add-data-tab", "click", e => {
    e.preventDefault();
    MT.launchView("files");
  });

  // Starting over (or reloading) asks first, saying what goes, with a way to
  // save it before it does
  let onExit = MT.reset;
  whenDialog("exit-modal", () => {
    on("exit-button", "click", () => onExit());
    on("exit-save-first", "click", () => modal("session-save-modal").show());
  });
  const askToExit = (exit, title, action) => {
    onExit = exit;
    openDialog("exit-modal", {}, () => {
      byId("exit-modal-label").textContent = title;
      byId("exit-button").textContent = action;
    });
  };
  on("new-tab", "click", e => {
    e.preventDefault();
    askToExit(MT.reset, "Start a new session?", "Start New Session");
  });

  // Leaving the page while data is loaded asks first, as the browser does it.
  // MT.reload is for reloads that have already asked.
  let leaving = false;
  MT.reload = () => {
    leaving = true;
    window.location.reload();
  };
  window.addEventListener("beforeunload", e => {
    if (leaving || !session.data.nodes.length) return;
    e.preventDefault();
    e.returnValue = "";
  });

  all(".viewbutton").forEach(button => button.addEventListener("click", e => {
    e.preventDefault();
    // Offline, a view that isn't saved can't open (#532), nor the Conflicts view with nothing to
    // show: its button says why instead
    if (button.getAttribute("aria-disabled") === "true") return;
    // Another of a view that's open already, if it can be open more than once (#365)
    MT.launchView(button.dataset.href, undefined, { another: true });
  }));

  // The Conflicts view lists where files disagree about a node: when no two do (one file, or
  // none, or files that agree), its button is unavailable, and says so. Checked again as the data
  // changes, once for a bunch of writes.
  const conflictsButton = /** @type {HTMLElement | null} */ (document.querySelector('.viewbutton[data-href="conflicts"]'));
  let conflictsTimer;
  // (Its reason shows in the menu as well as in the hover text, which keyboard and touch users
  // don't get (#605))
  const markConflicts = () => {
    if (!conflictsButton) return;
    if (MT.nodeConflicts().size) delete conflictsButton.dataset.unavailable;
    else conflictsButton.dataset.unavailable = "No conflicts in the loaded files: no node has a value that two files disagree about.";
    markUnavailable(conflictsButton);
    const reason = /** @type {HTMLElement | null} */ (conflictsButton.querySelector(".unavailable-reason"));
    if (reason) reason.hidden = !conflictsButton.dataset.unavailable;
  };
  events.on("session-data-change", () => {
    clearTimeout(conflictsTimer);
    conflictsTimer = setTimeout(markConflicts, 0);
  });
  markConflicts();

  // Filtering the network by the link settings, the threshold's notes, and MT.updateNetwork and
  // MT.revealAll: src/link-filtering.js (#614)
  const { showRows } = installLinkFiltering(MT, self);

  // The histogram of the links' values and its threshold mark: src/threshold-histogram.js (#614)
  installThresholdHistogram(MT, self);

  // Settings > Node Filtering > Filter Nodes (#456)
  installNodeFilterUI(MT, self);

  // The network summary --------------------------------------------------------

  // The views end above what's along the bottom of the page: the timeline's bar
  // and the network summary. It's measured at once when either shows or hides,
  // and again when its height changes (on the next frame, and only when it
  // changes, as for the menu bar, #431).
  const pageBottom = byId("page-bottom");
  let bottomHeight = "";
  const fitBottom = () => {
    const height = pageBottom.offsetHeight + "px";
    if (height === bottomHeight) return;
    bottomHeight = height;
    document.body.style.setProperty("--bottom-height", height);
  };
  new ResizeObserver(() => requestAnimationFrame(fitBottom)).observe(pageBottom);

  // The summary line along the bottom, its menu, the selection announcement and MT.tabulate
  // are in src/statistics.js; the color tables in src/color-table.js (#614). The announcement
  // says what a search found too, so the search is given the way to tell it.
  const { note: noteSearch } = installStatistics(MT, self, { fitBottom });
  installColorTables(MT, self);
  // Keeps the Network Statistics fields current while that view is closed (#662)
  installNetworkStatisticsFields(MT, self);

  // The drawing colors, the view colors and the interface theme: src/theme-colors.js (#614)
  installThemeColors(MT, self);

  // The global timeline ----------------------------------------------------

  // Drawing it, and the dates' steps, are in src/timeline.js (#614). It is imported up front, not on
  // first use: showTimeline must draw before it returns, because a caller (WebMCP's set_timeline)
  // sets the field and then scrubs to a date in the same call.
  const showTimeline = installTimeline(MT, self, { fitBottom });
  MT.showTimeline = (variable = get("node-timeline-variable"), previous = variable) => showTimeline(variable, previous);

  // The timeline variable it last showed: a new choice starts it over
  let timelineVariable = get("node-timeline-variable");
  settings.subscribe("node-timeline-variable", variable => MT.showTimeline(variable, timelineVariable));
  // (after the above, so it sees the previous value; and when a session loads)
  settings.subscribe("node-timeline-variable", variable => { timelineVariable = variable; }, { reload: true });

  on("global-timeline-field", "focusout", e => {
    session.style.overwrite.globalTimelineFieldVariable = get("node-timeline-variable");
    session.style.overwrite.globalTimelineField = e.target.textContent;
  });

  // Search: the box, its suggestions and MT.search, in src/search.js (#614). It tells the
  // selection announcement (src/statistics.js) how many suggestions it found, so one message says both.
  installSearch(MT, self, { note: noteSearch });

  // Keyboard shortcuts: Ctrl+F to search, Ctrl+S to save (⌘ on a Mac). The
  // menus show them in their .shortcut spans.
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  document.querySelectorAll(".shortcut").forEach(hint => {
    hint.textContent = (mac ? "⌘" : "Ctrl+") + /** @type {HTMLElement} */ (hint).dataset.key;
  });
  // Undo and redo (#457). Edit, Undo and Redo enable with what the history holds.
  const undoButton = byId("undo-button"), redoButton = byId("redo-button");
  const showHistory = () => {
    undoButton.disabled = !MT.history.canUndo;
    redoButton.disabled = !MT.history.canRedo;
  };
  MT.history.onChange(showHistory);
  undoButton.addEventListener("click", () => MT.history.undo());
  redoButton.addEventListener("click", () => MT.history.redo());
  // Text being typed has an undo of its own, which the keys keep
  const typingIn = el => !!el && (el.isContentEditable || el.tagName === "TEXTAREA" ||
    (el.tagName === "INPUT" && !["checkbox", "radio", "range", "color", "button", "submit", "file"].includes(el.type)));
  document.addEventListener("keydown", e => {
    if (!e.ctrlKey && !e.metaKey) return;
    const key = e.key.toLowerCase();
    if ((key === "z" || key === "y") && !e.altKey && !typingIn(document.activeElement)) {
      e.preventDefault();
      if (key === "y" || e.shiftKey) MT.history.redo();
      else MT.history.undo();
      return;
    }
    if (key === "f" && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      MT.showSearch();
    }
    if (key === "s") {
      e.preventDefault();
      // (Ctrl+Shift+S is Save As, where there is one, #493)
      if (e.shiftKey && canPickSave(self)) showSaveDialog();
      else save();
    }
  });

  // Links to a section of the built-in Help (data-help="section-id") open it
  // there, offline too
  document.addEventListener("click", ev => {
    const target = /** @type {Element} */ (ev.target);
    const link = /** @type {HTMLElement | null} */ (target.closest && target.closest("[data-help]"));
    if (!link) return;
    ev.preventDefault();
    const dialog = byId("help-modal");
    const open = () => {
      const target = byId(link.dataset.help);
      if (target) target.scrollIntoView({ block: "start" });
    };
    if (dialog && dialog.classList.contains("show")) return open();
    openDialog("help-modal", {}, help => help.addEventListener("dialog-shown", open, { once: true }));
  });

  // The color tables follow what's visible
  events.on("node-visibility-change", () => {
    if (get("node-color-variable") !== "None") MT.showColorTable("node");
  });
  events.on("link-visibility-change", () => {
    if (get("link-color-variable") !== "None") MT.showColorTable("link");
    if (["cluster", "degree"].includes(get("node-color-variable"))) MT.showColorTable("node");
  });

  // The analysis log (#453): changes to the settings that decide the network, and sequences
  // excluded or brought back once there is a network
  MT.watchAnalysisSettings();
  let excluded = session.data.nodeExclusions.length;
  events.on("session-data-change", what => {
    const now = session.data.nodeExclusions.length;
    if (what.includes("reset")) { excluded = now; return; }
    if (!what.includes("exclusions") || now === excluded) return;
    if (session.data.nodes.length) MT.logAnalysis("exclude", (now > excluded ? "Excluded " : "Brought back ") + Math.abs(now - excluded).toLocaleString("en-US") + (Math.abs(now - excluded) === 1 ? " sequence" : " sequences") + " (" + now.toLocaleString("en-US") + " excluded in all).");
    excluded = now;
  });

  // Starting up -----------------------------------------------------------------

  // The server and the site build write the version (and the commit) into the page, so
  // startup needn't fetch package.json for it (#421). A page served straight from the
  // repository by some other server has no version written in, and still fetches it.
  const showVersion = ({ version, commit }) => {
    MT.manifest = { version, commit: commit || null };
    byId("version").textContent = commit ? version + " (" + commit + ")" : version;
  };
  const written = byId("version").dataset;
  if (written.version) showVersion(written);
  else fetch("package.json").then(r => r.json()).then(showVersion);

  MTBind(byId("global-settings-modal"), settings);
  installThresholdSweepPanel(MT, self);
  installCommunitiesPanel(MT, self);
  MTBind(byId("search-form"), settings);
  showRows();
  if (navigator.onLine) MT.showOnline(document);

  if (location.hash === "#demo") {
    MT.loadDemo();
  } else {
    MT.launchView("files");
  }
});

