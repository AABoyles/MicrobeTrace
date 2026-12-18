// @ts-check
// The dialogs over the sessions kept in this browser: File > Stash, Recall from Browser (with its
// undoable delete), the confirmation before a session is replaced (MT.confirmReplace), and the
// offer to restore an autostashed session at startup. Moved out of src/index.js (#614). Their
// markup is in src/fragments/, fetched the first time each opens (#663): the code that wires
// their controls waits for them (whenDialog).
import { db, onStashesChanged } from './db.js';
import * as intl from './format.js';
import { html } from './trusted.js';
import { openDialog, loadDialog, whenDialog } from './dialogs.js';

/**
 * @param {any} MT
 * @param {any} env the page's `self`, which supplies the session
 * @param {{ modal: (id: string, options?: any) => any }} page the page's dialog opener
 */
export function installStashDialogs(MT, env, { modal }) {
  /** @type {(id: string) => any} */
  const byId = id => document.getElementById(id);
  const on = (id, type, fn) => byId(id).addEventListener(type, fn);

  // The stash store (src/stashes.js, and the OPFS store under it) loads when it is first used,
  // not with the page (Refs #421)
  const stashStore = () => import("./stashes.js").then(module => module.stashes);

  const stashSession = name => {
    MT.syncLayout();
    // (In the promise, so a session too large to stash is reported as a failed write, #414.
    // Its sequences are kept apart, once for all stashes, where the browser can, #469.)
    return stashStore().then(store => store.save("stash-" + Date.now() + "-" + name, env.session, MT.sessionJSON))
      .then(() => MT.toast.success("Stashed in this browser"), error => {
        console.error(error);
        MT.toast.error("Couldn't stash the session: " + db.describeError(error), 15);
        throw error;
      });
  };
  whenDialog("session-stash-modal", () => on("stash-data", "click", () => stashSession(byId("stash-name").value)));

  // Replacing the session (Open, Recall, a dropped session file) asks first,
  // when there is something to lose. There is no tracking of unsaved changes,
  // so that is any data loaded: a session with none has nothing to lose.
  // `cancelled` is told when the answer is no.
  MT.confirmReplace = (replace, cancelled) => {
    if (!env.session.data.nodes.length) return replace();
    let answer = "cancel";
    const choose = choice => () => { answer = choice; };
    // (Escape and the backdrop dismiss it: Cancel)
    openDialog("replace-modal", { backdrop: true, keyboard: true }, dialog => {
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
    });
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
      if (!env.session.data.nodes.length) return load();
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

  on("recall-data-tab", "click", e => {
    e.preventDefault();
    // (Its list is drawn once the dialog is in the page)
    loadDialog("session-recall-modal").then(() => updateStashes()).catch(error => {
      console.error(error);
      MT.toast.error("The list of stashed sessions couldn't be loaded. Check your connection and try again.");
    });
    modal("session-recall-modal").show();
  });

  whenDialog("session-recall-modal", () => on("recall-load-stash", "click", () => {
    const stash = selectedStash();
    if (stash) recall(stash);
  }));

  // Deleting can be undone, for a while
  whenDialog("session-recall-modal", () => on("recall-delete-stash", "click", () => {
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
  }));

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
    // (Filled in and wired once it is in the page, #663)
    openDialog("recover-modal", { backdrop: "static", keyboard: true }, dialog => {
      byId("recover-restore").addEventListener("click", restore);
      byId("recover-discard").addEventListener("click", discard);
      byId("recover-when").textContent = intl.dateTime(stashOf(newest).time);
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
    });
  }).catch(error => console.error("Couldn't look for a recovery copy:", error));
  // Sequences no stash uses any more, left by a deletion that was interrupted (#469)
  setTimeout(() => stashStore().then(store => store.cleanup()).catch(error => console.warn("Couldn't remove sequences no stash uses:", error)), 5000);
  // (After the license agreement: the two dialogs would stack)
  db.getItem("licenseAccepted").then(accepted => {
    if (accepted) return offerRecovery();
    byId("license-agreement").addEventListener("dialog-hidden", offerRecovery, { once: true });
  });
}
