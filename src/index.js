// @ts-check
// MicrobeTrace's page: the menus, the global settings, the color tables and
// network statistics, the global timeline and search. The views are in
// components/; what they share is in src/common.js. It is an ES module (#358): it
// imports the leaf modules it uses and reads only the page's MT, session and temp
// from self.
// mt.js makes MT; importing it here means MT exists whatever order the page lists the scripts in
import './mt.js';
import { db, onStashesChanged } from './db.js';
import * as intl from './format.js';
import { transition } from './view-transition.js';
import { MTBind } from './binder.js';
import { deleteOwnedStorage } from './owned-storage.js';
import { onControllerChange } from './update-reload.js';
import { watchOffline, watchViewMenu, markUnavailable } from './offline.js';
import { debounce } from './debounce.js';
import { zipProblem } from './zip-limits.js';
import { gzip } from './gzip.js';
import { isGzipFile, readGzipSession } from './session-file.js';
import { installShare } from './share.js';
import { canPickSave, canPickOpen, pickSaveFile, pickOpenFile, writeHandle, mayWrite, rememberFile, fileOf } from './file-access.js';
import { installThresholdSweepPanel } from './threshold-sweep-panel.js';
import { installNodeFilterUI } from './node-filters-ui.js';
import { emptyFilters } from './node-filters.js';
import { html, scriptURL } from './trusted.js';
import { dialog as dialogOf, installDialogs } from './dialogs.js';
import { installTabs } from './tabs.js';
import { installCollapse } from './collapse.js';
import { installHelix } from './dna.js';

document.addEventListener("DOMContentLoaded", () => {
  "use strict";

  // Typed any: callers use the control-specific properties (value, checked, disabled).
  /** @type {(id: string) => any} */
  const byId = id => document.getElementById(id);
  const all = selector => Array.from(document.querySelectorAll(selector));
  const on = (id, type, fn) => byId(id).addEventListener(type, fn);
  // The dialogs and menus (on the browser's <dialog> and popover, #490)
  installDialogs(document);
  installTabs(document);
  installCollapse(document);
  const modal = (id, options) => dialogOf(byId(id), options);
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
      on("acceptAgreement", "click", function() { db.setItem("licenseAccepted", new Date()); });
      modal("licenseAgreement", { backdrop: "static", keyboard: false }).show();
    }
  });

  on("rejectAgreement", "click", function() { byId("reject-message").hidden = false; });

  // Delete everything this app keeps in the browser (#262)
  on("delete-everything", "click", function() {
    byId("delete-everything-error").hidden = true;
    modal("about-modal").hide();
    modal("delete-everything-modal").show();
  });
  on("delete-everything-confirm", "click", async function() {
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
  });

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

  MT.resetSession();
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

  // The stash store (src/stashes.js, and the OPFS store under it) loads when it is first used,
  // not with the page (Refs #421)
  const stashStore = () => import("./stashes.js").then(module => module.stashes);

  const stashSession = name => {
    MT.syncLayout();
    // (In the promise, so a session too large to stash is reported as a failed write, #414.
    // Its sequences are kept apart, once for all stashes, where the browser can, #469.)
    return stashStore().then(store => store.save("stash-" + Date.now() + "-" + name, session, MT.sessionJSON))
      .then(() => MT.toast.success("Stashed in this browser"), error => {
        console.error(error);
        MT.toast.error("Couldn't stash the session: " + db.describeError(error), 15);
        throw error;
      });
  };
  on("stash-data", "click", () => stashSession(byId("stash-name").value));

  // Replacing the session (Open, Recall, a dropped session file) asks first,
  // when there is something to lose. There is no tracking of unsaved changes,
  // so that is any data loaded: a session with none has nothing to lose.
  // `cancelled` is told when the answer is no.
  MT.confirmReplace = (replace, cancelled) => {
    if (!session.data.nodes.length) return replace();
    let answer = "cancel";
    const dialog = byId("replace-modal");
    const choose = choice => () => { answer = choice; };
    const choices = [["replace-button", "replace"], ["replace-stash-first", "stash"]].map(([id, choice]) => {
      const handler = choose(choice);
      byId(id).addEventListener("click", handler);
      return /** @type {[string, () => void]} */ ([id, handler]);
    });
    dialog.addEventListener("dialog-hidden", () => {
      choices.forEach(([id, handler]) => byId(id).removeEventListener("click", handler));
      if (answer === "replace") replace();
      else if (answer === "stash") stashSession("Before replacing, " + intl.dateTime(Date.now())).then(replace, () => MT.toast.error("Couldn't stash the current session, so it was kept."));
      else if (cancelled) cancelled();
    }, { once: true });
    // (Escape and the backdrop dismiss it: Cancel)
    modal("replace-modal", { backdrop: true, keyboard: true }).show();
  };

  // Stashes are kept as stash-<when>-<name>, newest listed first
  const stashOf = key => {
    const parts = /^stash-(\d+)-([\s\S]*)$/.exec(key);
    return parts && { key, time: +parts[1], name: parts[2] };
  };
  const stashName = stash => stash.name || "Untitled";
  // The list of stashes, drawn when the Recall dialog first opens (src/table.js is fetched then,
  // and not with the page, #324), and the stash chosen in it
  let stashes = null, chosenStash = null;
  const selectedStash = () => chosenStash;
  // Recall and Delete act on the stash chosen
  const showChoice = () => ["recall-load-stash", "recall-delete-stash"].forEach(id => { byId(id).disabled = !chosenStash; });
  const chooseStash = stash => {
    chosenStash = stash;
    stashes.refresh();
    showChoice();
  };
  const buildStashes = () => import("./table.js").then(({ createTable }) => {
    if (stashes) return;
    stashes = createTable("#recall-stashes-available", {
      maxHeight: "50vh",
      fit: "fill",
      label: "Stashed sessions",
      placeholder: "Nothing is stashed in this browser yet. Stash a session from the File menu.",
      sort: { field: "time", dir: "desc" },
      // (Columns resized from the cells would take the clicks choosing a stash)
      resizable: false,
      isSelected: stash => stash === chosenStash,
      onRowClick: (e, stash) => chooseStash(stash === chosenStash ? null : stash),
      onRowActivate: stash => recall(stash),
      columns: [
        { title: "Name", field: "name", format: name => name || html`<span class="text-muted">Untitled</span>` },
        { title: "Stashed", field: "time", width: 190, align: "right", format: time => intl.dateTime(time) }
      ]
    });
  });
  // `keepChoice`: the stash chosen stays chosen (and the list where it was scrolled) when it is
  // still there, for a refresh the user didn't ask for (#494)
  function updateStashes(keepChoice) {
    return buildStashes().then(() => db.keys())
      .then(keys => {
        const list = keys.map(stashOf).filter(Boolean);
        const top = stashes.element.scrollTop;
        chosenStash = keepChoice && chosenStash ? list.find(stash => stash.key === chosenStash.key) || null : null;
        stashes.setRows(list);
        if (keepChoice) stashes.element.scrollTop = top;
      })
      .then(showChoice);
  }

  // Another tab stashed or deleted something: bring the list up to date, if it has been built (#494)
  onStashesChanged(() => { if (stashes) updateStashes(true).catch(error => console.warn("Couldn't refresh the stash list:", error)); });

  function recall(stash) {
    db.getItem(stash.key).then(json => stashStore().then(store => store.parse(json))).then(data => {
      const load = () => {
        // A stash that is not a valid session is refused (with a message), and Recall stays open
        if (MT.applySession(data)) modal("session-recall-modal").hide();
      };
      if (!session.data.nodes.length) return load();
      // Ask once the Recall dialog is out of the way (and bring it back on Cancel)
      const recallDialog = byId("session-recall-modal");
      recallDialog.addEventListener("dialog-hidden", () =>
        MT.confirmReplace(load, () => modal("session-recall-modal").show()), { once: true });
      modal("session-recall-modal").hide();
    }).catch(error => {
      console.error(error);
      // (A stash whose sequences are gone is kept, and says why, #469)
      MT.toast.error(`"${stashName(stash)}" couldn't be recalled.` + (error && error.forUser ? " " + error.message : ""), error && error.forUser ? 15 : undefined);
    });
  }

  on("RecallDataTab", "click", e => {
    e.preventDefault();
    updateStashes().catch(error => {
      console.error(error);
      MT.toast.error("The list of stashed sessions couldn't be loaded. Check your connection and try again.");
    });
    modal("session-recall-modal").show();
  });

  on("recall-load-stash", "click", () => {
    const stash = selectedStash();
    if (stash) recall(stash);
  });

  // Deleting can be undone, for a while
  on("recall-delete-stash", "click", () => {
    const stash = selectedStash();
    if (!stash) return;
    db.getItem(stash.key)
      .then(json => db.removeItem(stash.key).then(() => json))
      .then(json => stashStore().then(store => {
        updateStashes();
        // Its sequences are kept while it can be undone, and removed after if no other
        // stash uses them (#469)
        const release = store.hold(json);
        const cleanup = () => { release(); store.cleanup().catch(error => console.warn("Couldn't remove sequences no stash uses:", error)); };
        MT.toast.warning(`Deleted "${stashName(stash)}". Click here to undo.`, 10, clicked => {
          if (clicked) db.setItem(stash.key, json).then(updateStashes).finally(cleanup);
          else cleanup();
        }, { action: "Undo" });
      }));
  });

  // Recovering an autostashed session ---------------------------------------
  // An autostash copy that is still here at startup is work that was not
  // closed out (or a session left running): offer to restore or discard it,
  // once the license has been dealt with. "Decide Later" keeps it.
  const autostashes = () => db.keys().then(keys => keys.filter(key => /^stash-\d+-autostash$/.test(key)).sort((a, b) => stashOf(b).time - stashOf(a).time));
  const offerRecovery = () => autostashes().then(keys => {
    if (!keys.length) return;
    const newest = keys[0];
    let answer = "later";
    const choose = choice => () => { answer = choice; };
    const restore = choose("restore"), discard = choose("discard");
    byId("recover-restore").addEventListener("click", restore);
    byId("recover-discard").addEventListener("click", discard);
    byId("recover-when").textContent = intl.dateTime(stashOf(newest).time);
    const dialog = byId("recover-modal");
    // The primary action has the focus, so Enter restores and Escape decides later
    dialog.addEventListener("dialog-shown", () => byId("recover-restore").focus(), { once: true });
    dialog.addEventListener("dialog-hidden", () => {
      byId("recover-restore").removeEventListener("click", restore);
      byId("recover-discard").removeEventListener("click", discard);
      if (answer === "discard") {
        Promise.all(keys.map(key => db.removeItem(key)))
          // (And its sequences, unless a stash still uses them, #469)
          .then(() => { stashStore().then(store => store.cleanup()).catch(error => console.warn("Couldn't remove sequences no stash uses:", error)); })
          .then(() => MT.toast.success("Discarded the recovery copy"), error => {
            console.error(error);
            MT.toast.error("Couldn't discard the recovery copy: " + db.describeError(error), 15);
          });
      } else if (answer === "restore") {
        // Keep the copy as an ordinary stash (so it is not offered again, and
        // is still there if the restore goes wrong), written before the
        // autostash copy is removed
        // (Its sequences are read back first, so a copy whose sequences are gone is kept, #469;
        // the lock keeps a cleanup from running between the new key's write and the old's removal)
        db.getItem(newest).then(json => stashStore().then(store => store.parse(json).then(data => {
          return store.withLock(() => db.setItem("stash-" + Date.now() + "-Recovered session", json)
            .then(() => Promise.all(keys.map(key => db.removeItem(key)))))
            .then(() => {
              // (applySession says why when it refuses the copy, which stays in Recall)
              if (MT.applySession(data)) MT.toast.success("Restored your previous session");
            });
        }))).catch(error => {
          console.error(error);
          MT.toast.error("The recovery copy couldn't be restored: " + db.describeError(error) + " It was kept (File > Recall from Browser).", 15);
        });
      }
    }, { once: true });
    modal("recover-modal", { backdrop: "static", keyboard: true }).show();
  }).catch(error => console.error("Couldn't look for a recovery copy:", error));
  // Sequences no stash uses any more, left by a deletion that was interrupted (#469)
  setTimeout(() => stashStore().then(store => store.cleanup()).catch(error => console.warn("Couldn't remove sequences no stash uses:", error)), 5000);
  // (After the license agreement: the two dialogs would stack)
  db.getItem("licenseAccepted").then(accepted => {
    if (accepted) return offerRecovery();
    byId("licenseAgreement").addEventListener("dialog-hidden", offerRecovery, { once: true });
  });

  MT.defaultFilename(byId("save-file-name"));

  // The text a save writes, in one of the Save dialog's formats. It resolves to it: a large
  // added file's text is read again from its File (#502).
  MT.sessionText = async format => {
    if (format === "hivtrace") return MT.exportHIVTRACE();
    MT.syncLayout();
    return MT.sessionJSON();
  };

  // Saves data (by default the session in format) as name.format, or name.format.gz
  // when compress is on (the browser's own gzip, so nothing is loaded for it, #483). An
  // empty or hidden-file name, or a typed extension, is put right; with no name, the Save
  // dialog's file name is used. Resolves to the file's name. (WebMCP's save_session saves
  // through this too, and downloads.)
  // With pick, where the browser can (#493), the user chooses where it goes and it is written
  // there, and a session's file is remembered for File > Save (src/file-access.js); it
  // resolves to null if the user closes the picker. Elsewhere it downloads.
  /** @param {{ compress?: boolean, format?: string, pick?: boolean, name?: string, data?: any }} [options] */
  MT.saveSession = async ({ format = "microbetrace", name, compress = false, data, pick = false } = {}) => {
    const file = MT.cleanFilename(name === undefined ? byId("save-file-name").value : name, ["gz", "zip", "microbetrace", "hivtrace", "json"]);
    const fullName = file + "." + format + (compress ? ".gz" : "");
    const picking = pick && canPickSave(self);
    // (The picker first, while the click that asked for it still counts as the user's)
    const handle = picking ? await pickSaveFile(fullName) : null;
    if (picking && !handle) return null;
    const target = self.session;
    if (data === undefined) data = await MT.sessionText(format);
    const content = compress ? new Blob([/** @type {BlobPart} */ (await gzip(data))], { type: "application/gzip" }) : new Blob([data], { type: "application/json;charset=utf-8" });
    if (handle) {
      await writeHandle(handle, content);
      // (An HIV-TRACE file is an export: the session's own file stays the one File > Save writes)
      if (format === "microbetrace") rememberFile(target, handle);
      return handle.name;
    }
    MT.saveAs(content, fullName);
    return fullName;
  };

  // File > Save: writes the session over the file it was last saved to or opened from, with
  // no dialog (#493). Resolves to the file's name, or null when the session has no such file
  // (and the Save dialog is for it).
  MT.saveInPlace = async () => {
    const target = self.session, saved = fileOf(target);
    if (!saved) return null;
    // (Asked first, while the key or click still counts as the user's)
    if (!(await mayWrite(saved.handle))) throw Object.assign(new Error('MicrobeTrace Classic was not allowed to write to "' + saved.handle.name + '", so nothing was saved. Use File > Save As to choose a file.'), { forUser: true });
    const data = await MT.sessionText(saved.format);
    await writeHandle(saved.handle, saved.compress ? new Blob([/** @type {BlobPart} */ (await gzip(data))], { type: "application/gzip" }) : new Blob([data], { type: "application/json;charset=utf-8" }));
    return saved.handle.name;
  };

  const saveFailed = (error, compress) => {
    console.error(error);
    // (A session too large to save says so, and why, #414; so does a file that can't be read
    // again from the computer, #502, or written, #493)
    MT.toast.error(error && (error.tooLarge || error.forUser) ? error.message : compress ? "The file couldn't be compressed. Try again with \"Compress the file\" unticked." : "The file couldn't be saved.");
  };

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
  byId("SaveAsTab").hidden = !canPickSave(self);
  on("SaveDataTab", "click", save);
  on("SaveAsTab", "click", showSaveDialog);
  // (Save writes in place, with no dialog, once the session has a file: its name says so)
  const saveItem = byId("SaveDataTab");
  saveItem.closest(".dropdown-menu").addEventListener("menu-show", () => {
    saveItem.firstChild.nodeValue = fileOf(self.session) ? "Save " : "Save… ";
  });

  installShare(MT, { byId, on, modal, getSession: () => self.session });
  // The analysis report is a web page to open, not a file to open again, so it is never zipped (#453)
  const showCompress = () => { byId("save-compress-row").hidden = byId("save-file-format").value === "report"; };
  on("save-file-format", "change", showCompress);
  byId("session-save-modal").addEventListener("dialog-show", showCompress);

  on("save-data", "click", () => {
    if (byId("save-file-format").value === "report") {
      MT.saveReport({ name: byId("save-file-name").value }).then(file => MT.toast.success("Saved the report as " + file), error => {
        console.error(error);
        MT.toast.error("The report couldn't be made: " + (error && error.message ? error.message : error));
      });
      return;
    }
    const compress = byId("save-file-compress").checked;
    MT.saveSession({ format: byId("save-file-format").value, compress, pick: true }).then(file => { if (file) MT.toast.success("Saved as " + file); }, error => saveFailed(error, compress));
  });

  // File > Open: a button (it can take focus) that opens the browser's file picker, which
  // gives the file to save to again (#493), or else the file input's
  on("OpenButton", "click", () => {
    if (!canPickOpen(self)) return byId("OpenTab").click();
    pickOpenFile().then(picked => { if (picked) openSessionFile(picked.file, picked.handle); }, error => {
      console.error(error);
      MT.toast.error("The file couldn't be opened: " + (error && error.message ? error.message : error));
    });
  });
  // The skip link moves focus to the main region (a bare #main-panel link
  // would also change the address, which a "#demo" start reads)
  on("skip-link", "click", e => {
    e.preventDefault();
    byId("main-panel").focus();
  });
  on("OpenTab", "change", e => {
    const [file] = e.target.files;
    // (So choosing the same file again, after cancelling, is a change)
    e.target.value = "";
    if (file) openSessionFile(file);
  });

  // Opens a session file (from File > Open, or the desktop), replacing the current session
  // once the user agrees. `handle`, when the browser gave one, is remembered as the file
  // File > Save writes to, if it held a MicrobeTrace session that opened (#493).
  function openSessionFile(file, handle = null) {
    const extension = file.name.split(".").pop().toLowerCase();
    // The opened session is a new session object; the file is remembered for it
    const opened = (text, inner) => {
      const before = self.session;
      MT.processJSON(text, inner);
      if (handle && inner === "microbetrace" && self.session !== before) rememberFile(self.session, handle);
    };
    MT.confirmReplace(async () => {
      // A gzip (File > Save's compressed file) is told by its first bytes, not its name (#483)
      if (await isGzipFile(file).catch(() => false)) {
        return readGzipSession(file).then(({ text, extension: inner }) => opened(text, inner), error => {
          // (A refusal with a reason, not a fault: it is told to the user and warned about)
          console.warn(error);
          MT.toast.error(error.message);
        });
      }
      if (extension === "zip") {
        // Read with the browser's own deflate, without the spreadsheet bundle (#564)
        const cannot = error => {
          console.warn(error);
          MT.toast.error('"' + file.name + '" could not be opened: ' + (error && error.forUser ? error.message : 'it is not a readable zip file') + '.');
        };
        import("./zip.js").then(({ readZip }) => readZip(file)).then(({ entries: all }) => {
          const entries = all.filter(entry => !entry.dir && /\.(microbetrace|hivtrace|json)$/i.test(entry.name));
          const tooBig = zipProblem(file.name, entries);
          if (tooBig) return MT.toast.error(tooBig);
          if (!entries.length) return MT.toast.error('"' + file.name + '" has no MicrobeTrace session in it. Open a .zip made by File > Save, or open the .microbetrace file itself.');
          entries.forEach(entry => entry.text().then(text => MT.processJSON(text, entry.name.split(".").pop().toLowerCase()), cannot));
        }, cannot);
      } else {
        file.text().then(text => opened(text, extension));
      }
    });
  }

  // Files opened from the desktop with the installed app (manifest.json's file_handlers, #493):
  // a session opens as File > Open opens it (and is saved back to its file), and data files
  // are added to the Files view, as if dropped there.
  if ("launchQueue" in self && /** @type {any} */ (self).launchQueue && typeof /** @type {any} */ (self).launchQueue.setConsumer === "function") {
    /** @type {any} */ (self).launchQueue.setConsumer(async params => {
      const handles = Array.from(params && params.files || []).filter(h => h && h.kind === "file");
      if (!handles.length) return;
      try {
        const files = await Promise.all(handles.map(h => h.getFile()));
        const isSession = f => /\.(microbetrace|hivtrace|zip)$|\.(microbetrace|hivtrace)\.gz$/i.test(f.name);
        if (files.length === 1 && isSession(files[0])) return openSessionFile(files[0], handles[0]);
        MT.launchView("files");
        // (The Files view sets MT.filesView once it has opened)
        for (let i = 0; i < 100 && !MT.filesView; i++) await new Promise(resolve => setTimeout(resolve, 100));
        if (!MT.filesView) throw new Error("the Files view did not open");
        MT.filesView.addFiles(files);
      } catch (error) {
        console.error(error);
        MT.toast.error("The files couldn't be opened: " + (error && error.message ? error.message : error));
      }
    });
  }

  on("AddDataTab", "click", e => {
    e.preventDefault();
    MT.launchView("files");
  });

  // Starting over (or reloading) asks first, saying what goes, with a way to
  // save it before it does
  let onExit = MT.reset;
  on("exit-button", "click", () => onExit());
  on("exit-save-first", "click", () => modal("session-save-modal").show());
  const askToExit = (exit, title, action) => {
    onExit = exit;
    byId("exitModalLabel").textContent = title;
    byId("exit-button").textContent = action;
    modal("exit-modal").show();
  };
  on("NewTab", "click", e => {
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

  // Filtering ----------------------------------------------------------------

  // Applies the link settings to the network, then tells the views
  const hiddenClusters = () => session.data.clusters.some(cluster => !cluster.visible);
  const applyFilters = () => {
    // Links are filtered by the clusters as they were (and, below, as they
    // are): with every one shown, the second pass would find the first's links
    const filtered = hiddenClusters();
    MT.setLinkVisibility(true);
    MT.tagClusters().then(() => {
      MT.setClusterVisibility(true);
      //To catch links that should be filtered out based on cluster size:
      if (filtered || hiddenClusters()) MT.setLinkVisibility(true);
      MT.setNodeVisibility(true);
      //Because the network isn't robust to the order in which these operations
      //take place, we just do them all silently and then react as though we did
      //them each after all of them are already done.
      events.emitTogether(["cluster", "link", "node"].map(thing => thing + "-visibility"));
      MT.updateStatistics();
    });
  };
  // Changes that come close together (the arrow keys held on the threshold, a
  // setting changed twice) are applied once, with the last values, a frame later
  let updateQueued = false;
  // The threshold the last update applied, read when it ran rather than when it
  // was asked for: a run of changes made at once has all landed by then
  let appliedThreshold;
  const updateNetwork = () => {
    if (updateQueued) return;
    updateQueued = true;
    let ran = false;
    const run = () => {
      if (ran) return;
      ran = true;
      updateQueued = false;
      appliedThreshold = get("link-threshold");
      applyFilters();
    };
    // (A tab in the background draws no frames)
    requestAnimationFrame(run);
    setTimeout(run, 100);
  };
  MT.updateNetwork = updateNetwork;

  // The box shows the stored setting, not the slider: the slider clamps to its range, and a value outside
  // it (a session from elsewhere) would otherwise be reported as the clamped one (#463). String() keeps
  // small values exact (toLocaleString rounds 1e-8 to 0).
  const showEpsilon = exponent => {
    const e = typeof exponent === "number" ? exponent : parseFloat(get("filtering-epsilon"));
    byId("filtering-epsilon-copy").value = String(Math.pow(10, e));
  };
  // While dragging, the setting isn't stored yet (it is on release), so show the slider's value
  byId("filtering-epsilon").addEventListener("input", e => showEpsilon(parseFloat(e.target.value)));
  showEpsilon();

  // Pruning that fails (a worker that throws) leaves the links as they were, and says so (#222)
  const pruningFailed = error => {
    console.error(error);
    MT.toast.error("Couldn't prune the links: " + ((error && error.message) || "" + error) + ". They are shown unpruned.", 10);
    updateNetwork();
  };
  settings.subscribe("link-prune", prune => {
    if (prune !== "none") showEpsilon();
    MT.computePruning().then(updateNetwork, pruningFailed);
  });
  settings.subscribe("filtering-epsilon", () => {
    showEpsilon();
    if (get("link-prune") !== "none") MT.computePruning().then(updateNetwork, pruningFailed);
  });
  settings.subscribe("cluster-minimum-size", () => {
    MT.setClusterVisibility(true);
    MT.setLinkVisibility(true);
    MT.setNodeVisibility(true);
    events.emitTogether(["cluster", "link", "node"].map(thing => thing + "-visibility"));
    MT.updateStatistics();
  });
  // Each link field keeps its own threshold: filtering on another brings back
  // the threshold last used with it or, for a computed distance metric (TN93,
  // SNPs…), that metric's default
  settings.subscribe("link-sort-variable", field => {
    const metric = MT.distanceMetrics[MT.fieldMetric(field)];
    // Own properties only: a field named "constructor" has no saved threshold (#386)
    const savedAll = get("link-thresholds") || {};
    const saved = Object.hasOwn(savedAll, field) ? savedAll[field] : undefined;
    const threshold = saved != null ? saved : metric ? metric.threshold : null;
    if (metric) byId("link-threshold").step = MT.thresholdStep(metric);
    MT.updateThresholdHistogram();
    // Pruning is by the filter variable, so its flags are recomputed first
    const pruned = get("link-prune") !== "none" ? MT.computePruning() : Promise.resolve();
    pruned.then(() => {
      if (threshold != null && threshold != get("link-threshold")) settings.set("link-threshold", threshold); // eslint-disable-line eqeqeq -- the threshold may be stored as a number or as text in a saved session
      else updateNetwork();
    }, pruningFailed);
  });
  // With sparse storage, only links within the threshold at load were kept:
  // say so beside the threshold, and when it's raised past that (#228). Where
  // every distance is kept on disk (#468), raising it reads the links from there.
  let warnedStored = null;
  const showStoredRange = warn => {
    const note = byId("link-threshold-note");
    if (!note) return;
    const field = get("link-sort-variable"), storedAll = get("link-stored-thresholds") || {};
    // Own properties only, as above (#386)
    const stored = Object.hasOwn(storedAll, field) ? storedAll[field] : undefined;
    if (stored == null) {
      note.hidden = true;
      warnedStored = null;
      return;
    }
    const over = MT.storedThresholdBelow(field, get("link-threshold")) != null;
    note.hidden = false;
    if (MT.storedLinksAvailable(field)) {
      note.classList.remove("text-danger");
      warnedStored = null;
      if (!over) {
        note.textContent = `Links up to ${stored} are loaded. Every distance is stored in this browser, so a higher threshold loads more.`;
        return;
      }
      const threshold = parseFloat(get("link-threshold"));
      note.textContent = `Loading the links up to ${threshold} from this browser's storage...`;
      MT.loadStoredLinks(field, threshold).then(loaded => {
        // Gone (the browser cleared its storage): as if they had never been kept
        if (!loaded) return showStoredRange(true);
        MT.updateThresholdHistogram();
        updateNetwork();
      });
      return;
    }
    const storing = MT.storingDistances(), problem = MT.storedDistancesProblem();
    note.classList.toggle("text-danger", over);
    note.textContent = storing
      ? (over
        ? `Only links up to ${stored} are loaded. Every distance is being stored in this browser, and a higher threshold shows more links once that is done.`
        : `Only links up to ${stored} were kept (Keep Links: Within Link Threshold). Every distance is being stored in this browser, so a higher threshold can show more links soon.`)
      : over
        ? `Only links up to ${stored} were kept, so a higher threshold shows no more. Reload with a higher threshold, or Keep Links: All Pairs.`
        : `Only links up to ${stored} were kept (Keep Links: Within Link Threshold).`;
    if (problem) note.textContent += " " + problem;
    if (over && warn && !storing && warnedStored !== stored) {
      warnedStored = stored;
      MT.toast.warning(`This threshold is above ${stored}, the one the links were computed with, so no new links appear. Reload the data with a higher threshold, or Keep Links: All Pairs.`, 10);
    } else if (!over) warnedStored = null;
  };
  // A run of threshold changes (the arrow keys or the spinner, a step at a
  // time) redraws the network at its first change and its last, not at every
  // step: each took seconds at 10,000 nodes (#416)
  // The end of the run is skipped when the update at its start already applied
  // its last value, as when the whole run came at once
  const thresholdChanged = debounce(() => {
    if (updateQueued || get("link-threshold") !== appliedThreshold) updateNetwork();
  }, 300);
  settings.subscribe("link-threshold", threshold => {
    settings.set("link-thresholds", Object.assign({}, get("link-thresholds"), { [get("link-sort-variable")]: threshold }));
    MT.markThreshold(threshold);
    showStoredRange(true);
    thresholdChanged();
  });
  settings.subscribe(["link-sort-variable", "link-stored-thresholds"], () => showStoredRange(false));
  // Once every distance is stored, a threshold already raised past the stored one loads its links
  events.on("stored-distances-change", () => showStoredRange(false));
  // Links from a file with no distance column show at any threshold. A note
  // beside the threshold says so until it is dismissed; a toast covered the
  // summary and vanished (#426). Loading a file like that again brings it back
  // (see reportDistances in components/files.js).
  const showUnmeasured = () => {
    const note = byId("unmeasured-links-note");
    if (!note) return;
    const n = session.data.graph.unmeasuredCount;
    note.hidden = !n || !!get("unmeasured-note-dismissed");
    if (!note.hidden) byId("unmeasured-links-text").textContent = `${intl.count(n)} link${n === 1 ? ' has' : 's have'} no distance, because no distance column was chosen for ${n === 1 ? 'its' : 'their'} file, so ${n === 1 ? 'it shows' : 'they show'} at any link threshold.`;
  };
  byId("unmeasured-links-dismiss")?.addEventListener("click", () => settings.set("unmeasured-note-dismissed", true));
  const showUnmeasuredSoon = debounce(showUnmeasured, 100);
  settings.subscribe("unmeasured-note-dismissed", showUnmeasured);
  events.on("session-data-change", showUnmeasuredSoon);
  // The threshold's unit follows what links are filtered on (#272)
  const showThresholdUnit = () => {
    const help = MT.metricHelp[MT.fieldMetric(get("link-sort-variable"))];
    const el = byId("link-threshold-unit");
    if (el) el.textContent = help ? "In " + help[1] + ". Same setting as Link Threshold when loading files." : "In the units of the field. Same setting as Link Threshold when loading files.";
  };
  settings.subscribe("link-sort-variable", showThresholdUnit);
  showThresholdUnit();

  // Rows of the settings that only apply with some settings
  const showRows = () => {
    const rows = (selector, show) => all(selector).forEach(row => row.hidden = !show);
    rows(".filtering-epsilon-row", get("link-prune") !== "none");
    ["node", "link"].forEach(kind => {
      const none = get(kind + "-color-variable") === "None";
      rows(`.${kind}-color-table-row`, !none);
      rows(`.${kind}-color-value-row`, none);
    });
    // Links' transparency is set here only when they are all one color (#546)
    rows(".link-opacity-value-row", get("link-color-variable") === "None");
  };
  settings.subscribe(["link-prune", "node-color-variable", "link-color-variable"], showRows, { reload: true });

  // A histogram of the links' values, marking the threshold, on which a click
  // or drag sets it. It's drawn 280 wide and stretched to fit its column.
  let thresholdScale = null;
  MT.markThreshold = value => {
    if (!thresholdScale) return;
    const [x0, x1] = thresholdScale.range();
    const x = Math.max(x0, Math.min(x1, thresholdScale(value)));
    d3.select("svg#link-threshold-sparkline line.threshold-mark").attr("x1", x).attr("x2", x);
  };
  MT.updateThresholdHistogram = () => {
    let width = 280,
      height = 48,
      svg = d3
        .select("svg#link-threshold-sparkline")
        .each(function () { this.replaceChildren(); })
        .attr("viewBox", `0 0 ${width} ${height}`)
        .attr("preserveAspectRatio", "none");

    // Binned straight from the graph: there can be tens of millions of links
    let lsv = get("link-sort-variable"),
      g = session.data.graph,
      max = Number.MIN_SAFE_INTEGER,
      min = Number.MAX_SAFE_INTEGER;
    g.forEachValue(lsv, v => {
      v = parseFloat(v);
      // Saturated distances are Infinity, and have no place on the scale (#281)
      if (!isFinite(v)) return;
      if (v < min) min = v;
      if (v > max) max = v;
    });
    let ticks = 40;

    let x = d3
      .scaleLinear()
      .domain([min, max])
      .range([0, width]);

    // Same bins as d3.histogram with these thresholds
    let thresholds = x.ticks(ticks).filter(t => t > min && t < max);
    let edges = [min].concat(thresholds, [max]);
    let bins = edges.slice(1).map((x1, i) => ({ x0: edges[i], x1: x1, length: 0 }));
    g.forEachValue(lsv, v => {
      v = parseFloat(v);
      if (!(v >= min && v <= max)) return;
      bins[Math.min(d3.bisectRight(thresholds, v), bins.length - 1)].length++;
    });

    let y = d3
      .scaleLinear()
      .domain([0, d3.max(bins, d => d.length)])
      .range([height, 0]);

    let bar = svg
      .selectAll(".bar")
      .data(bins)
      .enter()
      .append("g")
      .attr("class", "bar")
      .attr("transform", d => "translate(" + x(d.x0) + "," + y(d.length) + ")");

    bar
      .append("rect")
      .attr("x", 1)
      .attr("width", 6)
      .attr("height", d => height - y(d.length));

    svg.append("line").attr("class", "threshold-mark").attr("y1", 0).attr("y2", height);
    thresholdScale = x;
    MT.markThreshold(get("link-threshold"));

    // The value under the pointer. Dragging shows the threshold as it moves;
    // the network follows on release.
    const thresholdAt = event => parseFloat(x.invert(d3.pointer(event, svg.node())[0]).toFixed(3));
    svg.on("click", event => settings.set("link-threshold", thresholdAt(event)));
    svg.on("mousedown", event => {
      event.preventDefault();
      svg.on("mousemove", event => {
        byId("link-threshold").value = thresholdAt(event);
        MT.markThreshold(thresholdAt(event));
      });
      svg.on("mouseup mouseleave", event => {
        settings.set("link-threshold", thresholdAt(event));
        svg.on("mousemove", null).on("mouseup", null).on("mouseleave", null);
      });
    });
  };

  // Shows every cluster, node and link again, for WebMCP's reveal_all. It
  // clears the node filters too, which hide nodes as well (#456).
  MT.revealAll = () => {
    settings.set("cluster-minimum-size", 1);
    const rules = (get("node-filters") || {}).rules;
    if (Array.isArray(rules) && rules.length) settings.set("node-filters", emptyFilters());
    MT.setClusterVisibility();
    MT.setNodeVisibility();
    MT.setLinkVisibility();
    MT.updateStatistics();
  };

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

  // The summary is one line along the bottom of the page, under every view
  // (#529). It shows (when it's set to) once there's a network, and the View
  // menu turns it on and off.
  const statistics = byId("network-statistics");
  const summaryToggle = byId("network-summary-toggle");
  MT.showStatistics = () => {
    const on = !!get("network-statistics-show");
    summaryToggle.setAttribute("aria-pressed", String(on));
    statistics.hidden = !(on && session.data.nodes.length > 0);
    fitBottom();
    if (!statistics.hidden) MT.updateStatistics();
  };
  settings.subscribe("network-statistics-show", MT.showStatistics, { reload: true });
  summaryToggle.addEventListener("click", () => settings.set("network-statistics-show", !get("network-statistics-show")));

  // Which figures it shows, chosen in its menu. A group with none shown goes,
  // with the dot before it; and the last figure shown can't be turned off, as
  // hiding the summary is the menu's first item.
  const summaryMenu = byId("network-statistics-context");
  const statItems = () => /** @type {HTMLElement[]} */ (Array.from(summaryMenu.querySelectorAll("[data-stat]")));
  const shownStats = () => {
    const chosen = get("network-statistics-items");
    return Array.isArray(chosen) ? chosen : MT.defaultWidgets["network-statistics-items"];
  };
  const showStatItems = () => {
    const shown = shownStats();
    statistics.querySelectorAll(".stat").forEach(stat => {
      /** @type {HTMLElement} */ (stat).hidden = !shown.includes(/** @type {HTMLElement} */ (stat).dataset.stat);
    });
    let firstGroup = true;
    statistics.querySelectorAll(".stat-group").forEach(group => {
      const stats = /** @type {HTMLElement[]} */ (Array.from(group.querySelectorAll(".stat:not([hidden])")));
      /** @type {HTMLElement} */ (group).hidden = !stats.length;
      // (No comma before a group's first figure, and no dot before the first group)
      stats.forEach((stat, i) => { /** @type {HTMLElement} */ (stat.querySelector(".stat-sep")).hidden = i === 0; });
      /** @type {HTMLElement} */ (group.querySelector(".group-sep")).hidden = firstGroup || !stats.length;
      if (stats.length) firstGroup = false;
    });
    const last = statItems().filter(item => shown.includes(item.dataset.stat || "")).length === 1;
    statItems().forEach(item => {
      const on = shown.includes(item.dataset.stat || "");
      item.setAttribute("aria-checked", String(on));
      item.toggleAttribute("disabled", on && last);
    });
  };
  settings.subscribe("network-statistics-items", showStatItems, { reload: true });
  showStatItems();
  // What it says, as text: the figures shown, with their commas and dots (for
  // the network's image export)
  MT.networkSummaryText = () => Array.from(statistics.querySelectorAll(".stat-group:not([hidden])"), group =>
    Array.from(group.querySelectorAll(".stat:not([hidden])"), stat => Array.from(stat.childNodes)
      .filter(part => !(part instanceof HTMLElement && part.classList.contains("stat-sep")))
      .map(part => part.textContent).join("").replace(/\s+/g, " ").trim()).join(", ")
  ).join(" \u00b7 ");

  // Its menu: right-click it, or press the menu key or Shift+F10 on it. The menu
  // takes the focus, the arrows move between its items, and Escape closes it and
  // gives the focus back. A figure's item turns it on or off and leaves the menu
  // open, to choose several.
  const menuItems = () => /** @type {HTMLElement[]} */ (Array.from(summaryMenu.querySelectorAll(".dropdown-item:not(:disabled)")));
  const closeSummaryMenu = (refocus = false) => {
    if (summaryMenu.style.display !== "block") return;
    summaryMenu.style.display = "none";
    if (refocus && !statistics.hidden) statistics.focus();
  };
  const openSummaryMenu = (x, y, focus) => {
    Object.assign(summaryMenu.style, { display: "block", position: "fixed", left: "0px", top: "0px", zIndex: "1060" });
    // At the point, or above it where it wouldn't fit below (the summary is at the
    // bottom of the page), and inside the window
    const box = summaryMenu.getBoundingClientRect();
    summaryMenu.style.left = Math.max(0, Math.min(x, innerWidth - box.width)) + "px";
    summaryMenu.style.top = Math.max(0, y + box.height > innerHeight ? y - box.height : y) + "px";
    if (focus) menuItems()[0]?.focus();
  };
  statistics.addEventListener("contextmenu", e => {
    e.preventDefault();
    openSummaryMenu(e.clientX, e.clientY, false);
  });
  statistics.addEventListener("keydown", e => {
    if (e.key !== "ContextMenu" && !(e.key === "F10" && e.shiftKey)) return;
    e.preventDefault();
    const box = statistics.getBoundingClientRect();
    openSummaryMenu(box.left, box.top, true);
  });
  // (Taken in the capture phase, before the keys of the page's menus and views)
  window.addEventListener("keydown", e => {
    if (!summaryMenu.contains(/** @type {Node} */ (e.target))) return;
    const list = menuItems(), at = list.indexOf(/** @type {HTMLElement} */ (document.activeElement));
    if (["ArrowDown", "ArrowUp", "Escape", "Tab"].includes(e.key)) e.stopPropagation();
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      list[(at + (e.key === "ArrowDown" ? 1 : list.length - 1)) % list.length].focus();
    } else if (e.key === "Escape" || e.key === "Tab") {
      if (e.key === "Escape") e.preventDefault();
      closeSummaryMenu(true);
    }
  }, true);
  document.addEventListener("click", e => { if (!summaryMenu.contains(/** @type {Node} */ (e.target))) closeSummaryMenu(); });
  summaryMenu.addEventListener("click", e => {
    const item = /** @type {HTMLElement | null} */ (/** @type {Element} */ (e.target).closest(".dropdown-item"));
    if (!item || item.matches(":disabled")) return;
    if (item.dataset.action === "hide") {
      closeSummaryMenu();
      settings.set("network-statistics-show", false);
      return;
    }
    const stat = item.dataset.stat;
    if (!stat) return;
    const shown = shownStats();
    // (Kept in the order the summary shows them)
    const next = statItems().map(i => i.dataset.stat || "").filter(s => s === stat ? !shown.includes(s) : shown.includes(s));
    settings.set("network-statistics-items", next);
  });
  // Selection changes are announced (with the search's count, when a search made
  // them, so one message says both)
  let searchNote = "", announcedSelection = 0;
  events.on("node-selected", () => {
    const selected = session.data.nodes.filter(d => d.selected).length;
    byId("numberOfSelectedNodes").textContent = intl.count(selected);
    const parts = [searchNote];
    if (selected !== announcedSelection || searchNote) {
      parts.push(selected ? `${intl.count(selected)} node${selected === 1 ? "" : "s"} selected` : "No nodes selected");
    }
    announcedSelection = selected;
    searchNote = "";
    const message = parts.filter(Boolean).join(". ");
    if (message) MT.announce(message);
  });

  // An SVG copy of a table, for exports, where the table sits over origin (the
  // element the SVG is a picture of). Cell values are written as text, never as
  // markup (they can come from loaded files); a value {swatch: color} makes a
  // color swatch, its color set through the style API, which ignores anything
  // that isn't a valid color.
  MT.tabulate = (data, columns, wrapper, container, origin) => {
    const box = wrapper.getBoundingClientRect(), at = origin.getBoundingClientRect();
    let foreignObj = d3.select(container).append("svg:foreignObject")
      .attr("x", box.left - at.left)
      .attr("y", box.top - at.top)
      .attr("width", box.width)
      .attr("height", box.height);
    let body = foreignObj
      .append("xhtml:body")
      .append("table")
      .style('position', 'absolute')
      .style('top', '0')
      .style('width', '100%')
      .style('height', '100%')
      .attr('cellpadding', '1px')
      .attr("class", "table-bordered");
    let thead = body.append("thead"),
        tbody = body.append("tbody");
    thead.append("tr")
      .selectAll("th")
      .data(columns)
      .enter()
      .append("th")
      .text(column => column);
    tbody.selectAll("tr")
      .data(data)
      .enter()
      .append("tr")
      .selectAll("td")
      .data(row => columns.map(column => ({ column: column, value: row[column.split(" ")[0]] })))
      .enter()
      .append("td")
      .each(function(d) {
        const cell = d3.select(this);
        if (d.value !== null && typeof d.value === "object" && "swatch" in d.value) {
          cell.append("div")
            .style("margin-left", "5px")
            .style("width", "40px")
            .style("height", "12px")
            .style("background", String(d.value.swatch));
        } else if (d.value !== undefined && d.value !== null) {
          cell.text(String(d.value));
        }
      });
    return foreignObj;
  };

  // The color tables ----------------------------------------------------------

  // The color table's heading row: the swatches' column, then Value and Count, which sort
  // it, and Frequency. The table's title is in its header (MT.floatingTable), where it can
  // be renamed and is kept for the variable (#295).
  function colorTableHeader(kind, header, counts, frequencies) {
    const widget = name => kind + "-color-table-" + name;
    // (Sorted by name and then by count, the count decides the order, so only its arrow shows)
    const bycount = counts && !!get(widget("counts-sort"));
    // The column it's sorted by flips; the other sorts ascending
    const sortBy = (key, other) => () => {
      const sorted = (key === "counts") === bycount;
      settings.set(widget(other + "-sort"), "");
      settings.set(widget(key + "-sort"), sorted && get(widget(key + "-sort")) === "ASC" ? "DESC" : "ASC");
      showColorTable(kind);
    };
    header.append(html`<th scope="col" class="legend-mark"><span class="visually-hidden">Color</span></th>`);
    header.append(MT.sortHeader("Value", bycount ? "" : get(widget("name-sort")), sortBy("name", "counts")));
    if (counts) header.append(MT.sortHeader("Count", get(widget("counts-sort")), sortBy("counts", "name")));
    if (frequencies) header.append(html`<th scope="col" class="legend-number">Frequency</th>`);
  }

  // The table's title: the variable's name, or the one it was renamed to (#295)
  function colorTableTitle(kind, variable) {
    const overwrite = session.style.overwrite || {};
    return overwrite[kind + "ColorHeaderVariable"] == variable ? overwrite[kind + "ColorHeaderTitle"] : (kind === "node" ? "Node " : "Link ") + MT.titleize(variable); // eslint-disable-line eqeqeq -- variable names may come from a saved session, where they may be stored as numbers
  }

  // Sorts values in place by name (as numbers, if they are), then by their
  // counts in aggregates, each "ASC", "DESC" or unsorted
  function sortColorValues(values, aggregates, nameSort, countSort) {
    if (isNaN(values[0])) { // String sorting
      if (nameSort === "ASC") values.sort();
      else if (nameSort === "DESC") values.sort((a, b) => a > b ? -1 : b > a ? 1 : 0);
    } else { // Number sorting
      if (nameSort === "ASC") values.sort((a, b) => a - b);
      else if (nameSort === "DESC") values.sort((a, b) => b - a);
    }
    if (countSort === "ASC") values.sort((a, b) => aggregates[a] - aggregates[b]);
    else if (countSort === "DESC") values.sort((a, b) => aggregates[b] - aggregates[a]);
  }

  // A value's new color, kept in the session's table for the variable (or the
  // timeline's copy of it, while the timeline is on)
  function setValueColor(kind, variable, value, color) {
    // The maps and their saved values: nodeColorMap, nodeColorsTable and so on
    const colorMap = kind + "ColorMap", savedColors = kind + "ColorsTable", savedKeys = kind + "ColorsTableKeys";
    // During the timeline the colors are kept separately (as linkColorsKeys, for links)
    const timelineColors = kind + "Color", timelineKeys = kind === "node" ? "nodeColorKeys" : "linkColorsKeys";
    const key = session.style[savedKeys][variable].findIndex(k => k === value);
    session.style[savedColors][variable].splice(key, 1, color);
    if (get("node-timeline-variable") === "None") {
      temp.style[colorMap] = MT.colorScale(session.style[savedColors][variable], session.style[savedKeys][variable]);
    } else {
      const timelineKey = temp.style[timelineKeys].findIndex(k => k === value);
      temp.style[timelineColors].splice(timelineKey, 1, color);
      temp.style[colorMap] = MT.colorScale(temp.style[timelineColors], temp.style[timelineKeys]);
    }
    events.emit(kind + "-color-change");
  }

  // The ith of values' new transparency
  function setValueAlpha(kind, values, i, alpha) {
    session.style[kind + "Alphas"].splice(i, 1, alpha);
    temp.style[kind + "AlphaMap"] = MT.colorScale(session.style[kind + "Alphas"], values);
    events.emit(kind + "-color-change");
  }

  // The color table's row for the ith of values: its swatch (which sets its color and
  // transparency), name, count and frequency; the name can be changed too
  function colorTableRow(kind, variable, values, i, { names, aggregates, total, counts, frequencies }) {
    const value = values[i];
    const row = document.createElement("tr");
    const mark = row.appendChild(document.createElement("td"));
    mark.className = "legend-mark";
    mark.append(MT.legendSwatch({
      value: names[value] || MT.valueLabel(value),
      color: () => temp.style[kind + "ColorMap"](value),
      alpha: () => temp.style[kind + "AlphaMap"](value),
      palette: () => session.style[kind + "Colors"] || MT.COLOR_BLIND_SAFE,
      onColor: color => setValueColor(kind, variable, value, color),
      onAlpha: alpha => setValueAlpha(kind, values, i, alpha)
    }));
    row.append(html`<td data-value="${value}">${names[value] || MT.valueLabel(value)}</td>`);
    if (counts) row.append(html`<td class="legend-number">${aggregates[value]}</td>`);
    if (frequencies) row.append(html`<td class="legend-number">${intl.count((aggregates[value] / total))}</td>`);
    MT.nameRow(row, names[value] || MT.valueLabel(value));
    // Double-click a value (or press F2 or Enter on it) to rename it
    const name = /** @type {HTMLElement} */ (row.querySelector("td[data-value]"));
    MT.renamable(name);
    name.addEventListener("focusout", () => {
      name.contentEditable = "false";
      names[value] = name.textContent;
      MT.nameRow(row, name.textContent);
    });
    return row;
  }

  // A table of the colors of each value of the node (or link) color variable,
  // in which each color, transparency and name can be changed
  function showColorTable(kind) {
    const variable = get(kind + "-color-variable");
    const table = byId(kind + "-color-table"), wrapper = byId(kind + "-color-table-wrapper");
    const widget = name => kind + "-color-table-" + name;
    if (variable === "None") {
      table.replaceChildren();
      wrapper.style.display = "none";
      events.emit(kind + "-color-change");
      return;
    }
    const counts = get(widget("counts")), frequencies = get(widget("frequencies"));
    table.replaceChildren(html`<thead><tr></tr></thead><tbody></tbody>`);
    colorTableHeader(kind, table.querySelector("tr"), counts, frequencies);

    const names = session.style[kind + "ValueNames"] = session.style[kind + "ValueNames"] || {};
    const aggregates = kind === "node" ? MT.createNodeColorMap() : MT.createLinkColorMap();
    const total = (kind === "node" ? MT.getVisibleNodes() : MT.getVisibleLinks()).length;
    const values = Object.keys(aggregates);
    sortColorValues(values, aggregates, get(widget("name-sort")), get(widget("counts-sort")));
    const body = table.querySelector("tbody");
    values.forEach((value, i) => {
      body.append(colorTableRow(kind, variable, values, i, { names, aggregates, total, counts, frequencies }));
    });
    MT.legendHead(wrapper, colorTableTitle(kind, variable), values.length);

    MT.sortableLegend(body);
    wrapper.style.display = get(widget("show")) ? "" : "none";
    events.emit(kind + "-color-change");
  }

  MT.showColorTable = showColorTable;

  ["node", "link"].forEach(kind => {
    const wrapper = byId(kind + "-color-table-wrapper");
    const toggle = key => () => {
      settings.set(key, !get(key));
      showColorTable(kind);
    };
    MT.floatingTable(wrapper, byId(kind + "-color-table-context"), {
      label: kind === "node" ? "Node color legend" : "Link color legend",
      onHide: () => settings.set(kind + "-color-table-show", false),
      onCounts: toggle(kind + "-color-table-counts"),
      onFrequencies: toggle(kind + "-color-table-frequencies"),
      checked: action => !!get(kind + "-color-table-" + action),
      onSelect: kind === "node" ? selectNodesOfRow : undefined,
      //#295
      onTitle: title => {
        session.style.overwrite[kind + "ColorHeaderVariable"] = get(kind + "-color-variable");
        session.style.overwrite[kind + "ColorHeaderTitle"] = title;
      }
    });
    settings.subscribe(kind + "-color-variable", () => showColorTable(kind));
    const showWrapper = () => {
      wrapper.style.display = get(kind + "-color-table-show") && get(kind + "-color-variable") !== "None" ? "" : "none";
    };
    settings.subscribe(kind + "-color-table-show", showWrapper, { reload: true });
    // And at startup: until then a table with no color variable showed as an empty sliver with
    // just its options button, and an export copied it (#387)
    showWrapper();
  });

  // Selects the visible nodes whose color value is a row's value, in place of
  // the selection (#295): the menu's Select These Nodes, for keyboard users too.
  // The selection's announcement comes from node-selected, as for any change.
  function selectNodesOfRow(cell) {
    if (!cell) return MT.announce("Choose a value in the table first.");
    const variable = get("node-color-variable"), value = cell.dataset.value;
    session.data.nodes.forEach(d => { d.selected = !!d.visible && String(d[variable]) === value; });
    events.emit("node-selected");
  }

  // A categorical node color with more values than a few is hard to tell apart
  // by color alone, so once per variable (#294) the page suggests showing it as
  // shapes too, in a toast the user can take or leave. Only when the variable is
  // chosen, not when a session that already has it is opened.
  const shapeSuggested = new Set();
  settings.subscribe("node-color-variable", variable => {
    if (variable === "None" || shapeSuggested.has(variable) || get("node-symbol-variable") !== "None") return;
    const values = new Set(session.data.nodes.filter(d => d.visible).map(d => String(d[variable]))).size;
    // (Up to six values, or seven with (Empty), are still told apart by color)
    if (values <= 6) return;
    shapeSuggested.add(variable);
    // (A toast is text, so the name needs no escaping, #398)
    const name = MT.titleize(variable);
    MT.toast.info(`${intl.count(values)} values of ${name} are hard to tell apart by color alone. Show ${name} as shapes too?`,
      taken => { if (taken && get("node-color-variable") === variable) settings.set("node-symbol-variable", variable); },
      { action: "Show as shapes" });
  });

  // The colors ----------------------------------------------------------------

  settings.subscribe("node-color", () => events.emit("node-color-change"));
  settings.subscribe("link-color", () => events.emit("link-color-change"));
  settings.subscribe("selected-color", color => {
    settings.set("selected-color-contrast", MT.contrastColor(color));
    events.emit("selected-color-change");
  });
  settings.subscribe("background-color", color => {
    // (The contrast of "auto" is worked out when read, from the theme)
    if (settings.raw("background-color") !== "auto") settings.set("background-color-contrast", MT.contrastColor(color));
    events.emit("background-color-change");
  });
  // "Auto" follows the theme, so redraw when the theme changes (#427)
  new MutationObserver(() => {
    if (settings.raw("background-color") === "auto") settings.notify("background-color");
  }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-bs-theme"] });
  // The active panel tab takes the drawing background and its text the contrast color, so it
  // joins the view under it (#543). The CSS reads these properties; the close button's icon is
  // black, so it is inverted only for a white (light) contrast color. This runs on a session
  // load too (reload), and when "auto" changes with the theme.
  const showViewColors = () => {
    const style = document.documentElement.style;
    const ink = settings.get("background-color-contrast");
    style.setProperty("--mt-view-bg", settings.get("background-color"));
    style.setProperty("--mt-view-ink", ink);
    style.setProperty("--mt-view-ink-filter", ink === "#ffffff" ? "invert(1)" : "none");
  };
  settings.subscribe(["background-color", "background-color-contrast"], showViewColors, { reload: true });
  showViewColors();
  setupBackgroundAndTheme();

  // The background's "Match the theme" box, and the interface theme (#427). The
  // theme is a display preference of this browser, not part of a session, so it
  // is kept in localStorage (and cleared by Delete everything, owned-storage.js);
  // src/theme.js, which runs in the head, applies it and hears of changes by event.
  function setupBackgroundAndTheme() {
    const auto = byId("background-color-auto"), theme = byId("theme-choice");
    const showAuto = () => { auto.checked = settings.raw("background-color") === "auto"; };
    showAuto();
    settings.subscribe("background-color", showAuto, { reload: true });
    auto.addEventListener("change", () => {
      // Unchecked keeps the color it showed, to edit from
      settings.set("background-color", auto.checked ? "auto" : MT.themeBackground());
    });
    try { theme.value = localStorage.getItem("microbetrace-theme") || "system"; } catch { /* storage unavailable */ }
    if (!theme.value) theme.value = "system";
    theme.addEventListener("change", () => {
      try {
        if (theme.value === "system") localStorage.removeItem("microbetrace-theme");
        else localStorage.setItem("microbetrace-theme", theme.value);
      } catch { /* storage unavailable: it applies for this visit only */ }
      // The look of the whole page changes at once, with nothing to measure,
      // so it crossfades (#491)
      transition(() => window.dispatchEvent(new CustomEvent("microbetrace-theme", { detail: theme.value })));
    });
  }

  // The global timeline -------------------------------------------------------

  // The timeline's bar sits below the views, which shrink to make room for it
  function showTimelineBar(open) {
    byId("global-timeline-wrapper").style.display = open ? "block" : "none";
    fitBottom();
  }

  // A new timeline variable starts over from the whole network, if the old one
  // had left part of it hidden
  function showWholeNetworkAgain() {
    if (MT.parseDate(session.state.timeEnd) < MT.parseDate(session.state.timeTarget)) {
      session.state.timeEnd = session.state.timeTarget;
      MT.setNodeVisibility(false);
      MT.setLinkVisibility(false);
      MT.updateStatistics();
    }
  }

  // Turns the timeline off: every node is shown again, and the nodes are
  // pinned or not as they were before the timeline pinned them
  function hideTimeline(pin) {
    byId("global-timeline-field").replaceChildren();
    settings.set("timeline-date-field", 'None');
    showTimelineBar(false);
    if (pin) pin.disabled = false;
    if(pin && !session.network.timelinePinned) {
      pin.click();
      MT.updatePinNodes(false);
    }
    session.network.timelineNodes = [];
    MT.setNodeVisibility(false);
    MT.setLinkVisibility(false);
    MT.updateStatistics();
  }

  // The nodes stay pinned while the timeline is on, so that they don't move as
  // it plays. Whether they were pinned already is kept for hideTimeline, unless
  // this is a saved session's timeline, which kept it itself.
  function pinForTimeline(pin, loadingJsonFile) {
    if (!pin || pin.disabled) return;
    if (!loadingJsonFile) {
      session.network.timelinePinned= session.network.allPinned;
      if(!session.network.allPinned) {
        MT.updatePinNodes(true);
        pin.click();
      }
      session.network.timelineNodes = MT.getNetworkNodes();
    }
    pin.disabled = true;
  }

  // The first and last dates of the timeline variable, or a span to show when
  // fewer than two nodes have one. (From the dates read once for the steps,
  // not from copies of the nodes.)
  function timelineDomain(field) {
    const dated = Array.from(MT.nodeTimes(field)).filter(time => !isNaN(time));
    if (dated.length < 2) return [+new Date(2000, 1, 1), +new Date()];
    return [dated.reduce((a, b) => Math.min(a, b)), dated.reduce((a, b) => Math.max(a, b))];
  }

  // The formats of the dates on the ticks and the handle: finer for shorter spans
  function timelineDateFormats(days) {
    var formatDateIntoYear = d3.timeFormat("%Y");
    var formatDateIntoMonthYear = d3.timeFormat("%b %y");
    var formatDateIntoMonth = d3.timeFormat("%b");
    var formatDateMonthYear = d3.timeFormat("%b %Y");
    var formatDateDateMonth = d3.timeFormat("%b %_d");
    return {
      // Each year named where it starts (or on the first tick)
      tick: (d, i) => {
        if (days<184) return formatDateDateMonth(d);
        else if (days<367) return d.getMonth() === 0 || i === 0 ? formatDateMonthYear(d) : formatDateIntoMonth(d);
        else if (days<367*5) return formatDateIntoMonthYear(d);
        else return formatDateIntoYear(d);
      },
      handle: d => {
        if (days<367) return formatDateDateMonth(d);
        else return formatDateMonthYear(d);
      }
    };
  }

  // Draws the timeline for the dates of field: its track, ticks, handle and
  // label. Returns what the functions below work on: the scale x, the handle's
  // place (current) and the end of the track (target).
  function drawTimeline(field) {
    const [startDate, endDate] = timelineDomain(field);
    const formats = timelineDateFormats(Math.floor((endDate - startDate) / 864e5));
    var margin = {top:50, right:50, bottom:0, left:50},
      network = document.querySelector(".network-view"),
      width = (((network && network.parentElement.clientWidth) || window.innerWidth) * 4 / 5) - margin.left - margin.right,
      height = 200 - margin.top - margin.bottom;
    var svgTimeline = d3.select("#global-timeline")
        .append("svg")
        .attr("width", width + margin.left + margin.right)
        .attr("height", 120);
    var playButton = d3.select("#timeline-play-button");
    if (playButton.text() === "Pause") playButton.text("Play");
    var x = d3.scaleTime()
        .domain([startDate, endDate])
        .range([0, width])
        .clamp(true)
        .nice();
    // The handle starts at the end, as the network does, showing every node
    const tl = { x, start: startDate, current: width, target: width, playButton, formatHandle: formats.handle };
    // (Centered, as wide on each side as its title)
    var slider = svgTimeline.append("g")
        .attr("class", "slider")
        .attr("transform", "translate(" + margin.left + "," + height/2 + ")");
    slider.append("line")
        .attr("class", "track")
        .attr("x1", x.range()[0])
        .attr("x2", x.range()[1])
      .select(function() { return this.parentNode.appendChild(this.cloneNode(true)); })
        .attr("class", "track-inset")
      .select(function() { return this.parentNode.appendChild(this.cloneNode(true)); })
        .attr("class", "track-overlay")
        .call(d3.drag()
            .on("start.interrupt", function() { slider.interrupt(); })
            .on("start drag", function(event) {
              tl.current = event.x;
              moveTimeline(tl, x.invert(tl.current));
              if (playButton.text() === "Pause") {
                playButton.text("Play");
                clearInterval(session.timeline);
              }
            })
        );
    slider.insert("g", ".track-overlay")
      .attr("class", "ticks")
      .attr("transform", "translate(0," + 18 + ")")
      .selectAll("text")
      .data(x.ticks(12))
      .enter()
      .append("text")
      .attr("x", x)
      .attr("y", 10)
      .attr("text-anchor", "middle")
      .text(function(d, i) { return formats.tick(d, i); });
    tl.handle = slider.insert("circle", ".track-overlay")
        .attr("class", "handle")
        .attr("r", 9)
        .attr("cx", width);
    tl.label = slider.append("text")
        .attr("class", "label")
        .attr("text-anchor", "middle")
        .attr("x", width)
        .text(formats.handle(endDate))
        .attr("transform", "translate(0," + (-20) + ")");
    return tl;
  }

  // Puts the timeline's handle and its label at date h
  function placeTimelineHandle(tl, h) {
    tl.handle.attr("cx", tl.x(h));
    tl.label
      .attr("x", tl.x(h))
      .text(tl.formatHandle(h));
  }

  // Moves the handle to date h, and shows the network as of that date
  function moveTimeline(tl, h) {
    placeTimelineHandle(tl, h);
    session.state.timeEnd = h;
    // The visible links don't depend on the date (only which of them have
    // both nodes shown), so they aren't worked out again at each step
    MT.setNodeVisibility(true);
    events.emitTogether(["node-visibility", "link-visibility"]);
    MT.updateStatistics();
  }

  // One step of playing: it stops once past the end of the track
  function stepTimeline(tl) {
    moveTimeline(tl, tl.x.invert(tl.current));
    if (tl.current > tl.target) {
      tl.current = 0;
      clearInterval(session.timeline);
      tl.playButton.text("Play");
      return;
    }
    tl.current = tl.current + (tl.target/151);
  }

  function toggleTimelinePlayback(tl) {
    if (tl.playButton.text() === "Pause") {
      tl.playButton.text("Play");
      clearInterval(session.timeline);
    } else {
      tl.playButton.text("Pause");
      // From the start again, once it's reached the end
      if (tl.current >= tl.target) tl.current = 0;
      session.timeline = setInterval(() => stepTimeline(tl), 200);
    }
  }

  // The global timeline: a slider over the dates of the timeline variable that
  // shows the network as of each date. Showing it again for the same variable
  // (previous == variable, as when a session is loaded) keeps its place.
  MT.showTimeline = (variable = get("node-timeline-variable"), previous = variable) => {
      d3.select('#global-timeline svg').remove();
      clearInterval(session.timeline);
      MT.scrubTimeline = null;
      MT.setTimelinePlaying = null;
      const pin = document.getElementById("pinbutton");
      let loadingJsonFile = previous === variable;
      if (previous !== 'None' && !loadingJsonFile) showWholeNetworkAgain();
      // Already stored when the change came from the setting itself, so this notifies
      // only when showTimeline is called directly with another variable
      settings.set("node-timeline-variable", variable);
      if (variable === "None") {
        hideTimeline(pin);
        return;
      }
      if(!temp.style.nodeColor) showColorTable("node");
      pinForTimeline(pin, loadingJsonFile);
      let globalTimelineField =  (session.style.overwrite && variable == session.style.overwrite.globalTimelineFieldVariable ? session.style.overwrite.globalTimelineField : MT.titleize(variable)); // eslint-disable-line eqeqeq -- variable names may come from a saved session, where they may be stored as numbers
      document.getElementById("global-timeline-field").textContent = globalTimelineField;

      const tl = drawTimeline(variable);
      tl.playButton.on("click", () => toggleTimelinePlayback(tl));
      // Plays or pauses the animation, as the Play button does (WebMCP's control_timeline_playback)
      MT.setTimelinePlaying = play => {
        if (play != (tl.playButton.text() === "Pause")) toggleTimelinePlayback(tl); // eslint-disable-line eqeqeq -- play may arrive from WebMCP as 1 or 0, which must match a boolean
      };
      session.state.timeStart = tl.start;
      session.state.timeTarget = tl.x.invert(tl.target);
      // After the times above, so that any redraw this causes sees them
      settings.set("timeline-date-field", variable);
      if (loadingJsonFile && MT.parseDate(session.state.timeEnd) < MT.parseDate(session.state.timeTarget)) {
        let t = MT.parseDate(session.state.timeEnd);
        tl.current = tl.x(t);
        placeTimelineHandle(tl, t);
      }
      showTimelineBar(true);
      // Moves the timeline's handle to a date (for scripts and agents)
      MT.scrubTimeline = date => {
        const h = MT.parseDate(date);
        tl.current = tl.x(h);
        moveTimeline(tl, h);
      };
  };

  // The timeline variable it last showed: a new choice starts it over
  let timelineVariable = get("node-timeline-variable");
  settings.subscribe("node-timeline-variable", variable => MT.showTimeline(variable, timelineVariable));
  // (after the above, so it sees the previous value; and when a session loads)
  settings.subscribe("node-timeline-variable", variable => { timelineVariable = variable; }, { reload: true });

  on("global-timeline-field", "focusout", e => {
    session.style.overwrite.globalTimelineFieldVariable = get("node-timeline-variable");
    session.style.overwrite.globalTimelineField = e.target.textContent;
  });

  // Search ----------------------------------------------------------------

  const search = byId("search"), results = byId("search-results");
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
    session.data.nodes.forEach(node => {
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
    events.emit("node-selected");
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
    const nodes = session.data.nodes;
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
      searchNote = count ? `${intl.count(count)} suggestion${count === 1 ? "" : "s"}` : "No matches";
    }
    events.emit("node-selected");
  }
  search.addEventListener("input", runSearch);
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
  };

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
  byId("FindButton").addEventListener("click", () => MT.showSearch());
  byId("search-close").addEventListener("click", () => MT.showSearch(false));

  // Keyboard shortcuts: Ctrl+F to search, Ctrl+S to save (⌘ on a Mac). The
  // menus show them in their .shortcut spans.
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  document.querySelectorAll(".shortcut").forEach(hint => {
    hint.textContent = (mac ? "⌘" : "Ctrl+") + /** @type {HTMLElement} */ (hint).dataset.key;
  });
  // Undo and redo (#457). Edit, Undo and Redo enable with what the history holds.
  const undoButton = byId("UndoButton"), redoButton = byId("RedoButton");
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
    if (dialog.classList.contains("show")) return open();
    dialog.addEventListener("dialog-shown", open, { once: true });
    modal("help-modal").show();
  });

  // The color tables follow what's visible
  events.on("node-visibility", () => {
    if (get("node-color-variable") !== "None") showColorTable("node");
  });
  events.on("link-visibility", () => {
    if (get("link-color-variable") !== "None") showColorTable("link");
    if (["cluster", "degree"].includes(get("node-color-variable"))) showColorTable("node");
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
  installThresholdSweepPanel(MT);
  MTBind(byId("search-form"), settings);
  showRows();
  if (navigator.onLine) MT.showOnline(document);

  if (location.hash === "#demo") {
    MT.loadDemo();
  } else {
    MT.launchView("files");
  }
});

