// @ts-check
// Saving the whole app for offline use, and the menu bar's indicator of it (#531). The service
// worker precaches only the app shell when it installs (#343); once the page has started and is
// idle, it asks the worker to fetch the rest (scripts/sw.template.js, saveForOffline), so that
// every view opens offline, not only those opened once online. The indicator says where the app
// runs from: the network (U+1F5A7, three networked computers), part of it from this browser's
// cache (U+26C1, a white draughts king) or all of it (U+26C3, a black draughts king).

export const ICONS = { network: "\u{1F5A7}", partial: "⛁", complete: "⛃" };

/**
 * @typedef {{ saved: number, total: number, failed: number, done: boolean, newer: boolean }} OfflineStatus
 * @typedef {{ supported: boolean, fromCache: boolean, saveData: boolean, status: OfflineStatus | null }} OfflineState
 */

/**
 * The indicator's symbol and words for a state
 * @param {OfflineState} state
 * @returns {{ kind: "network" | "partial" | "complete", icon: string, label: string }}
 */
export function describeOffline({ supported, fromCache, saveData, status }) {
  const loaded = fromCache ? "Loaded from this browser's cache." : "Loaded from the network.";
  if (!supported) {
    return { kind: "network", icon: ICONS.network, label: loaded + " MicrobeTrace Classic can't be saved for offline use in this browser." };
  }
  if (status && status.total > 0 && status.saved >= status.total) {
    return { kind: "complete", icon: ICONS.complete, label: loaded + " Saved for offline use: every view opens without a network connection." };
  }
  // Before the worker has answered: from the cache, the shell at least is saved
  if (!status) {
    const kind = fromCache ? "partial" : "network";
    return { kind, icon: ICONS[kind], label: loaded + (saveData ? " Not saved for offline use while data saver is on." : " Saving MicrobeTrace Classic for offline use.") };
  }
  const parts = [loaded, "Saved for offline use: " + status.saved + " of " + status.total + " files."];
  if (status.newer) parts.push("A new version is waiting; it will save the rest.");
  else if (saveData) parts.push("The rest is not saved while data saver is on.");
  else if (status.done && status.failed) parts.push(status.failed + (status.failed === 1 ? " file" : " files") + " couldn't be fetched; MicrobeTrace Classic will try again when it is next online.");
  // (Saved, the shell is in the cache: the app loads offline, if not every view)
  return { kind: status.saved > 0 ? "partial" : "network", icon: status.saved > 0 ? ICONS.partial : ICONS.network, label: parts.join(" ") };
}

/** @param {HTMLElement} element @param {OfflineState} state */
function show(element, state) {
  const { kind, icon, label } = describeOffline(state);
  element.textContent = icon;
  element.dataset.state = kind;
  element.setAttribute("aria-label", label);
  element.title = label;
}

/** @param {() => void} callback */
const whenIdle = callback => typeof requestIdleCallback === "function"
  ? requestIdleCallback(callback, { timeout: 10000 })
  : setTimeout(callback, 2000);

/**
 * Shows the state in the indicator, and once the worker is ready and the page idle, asks it to
 * save the rest (or, with data saver on, only to say how much is saved). Asks again when the
 * browser comes back online, if something is still missing.
 * @param {HTMLElement} element
 * @param {{ registered: Promise<ServiceWorkerRegistration | undefined | void> | null, fromCache: boolean }} options
 */
export function watchOffline(element, { registered, fromCache }) {
  /** @type {OfflineState} */
  const state = {
    supported: !!registered,
    fromCache,
    saveData: !!(/** @type {any} */ (navigator).connection?.saveData),
    status: null
  };
  show(element, state);
  if (!registered) return;
  navigator.serviceWorker.addEventListener("message", event => {
    if (!event.data || event.data.type !== "OFFLINE_STATUS") return;
    const { saved, total, failed, done, newer } = event.data;
    state.status = { saved, total, failed, done, newer };
    show(element, state);
  });
  const ask = () => navigator.serviceWorker.ready.then(registration => {
    if (registration.active) registration.active.postMessage({ type: "SAVE_FOR_OFFLINE", fetch: !state.saveData });
  });
  registered.then(registration => {
    if (!registration) {
      state.supported = false;
      show(element, state);
      return;
    }
    whenIdle(ask);
  });
  addEventListener("online", () => {
    if (state.status && state.status.done && state.status.saved < state.status.total) ask();
  });
}

// Offline, the View menu turns away the views it can't open (#532): those whose files the service
// worker hasn't saved, unless the page has loaded the view already. They stay in the menu, marked
// unavailable (aria-disabled, so they keep their hover text, which a disabled button may not show).
// A button can be unavailable for a reason of its own too, given in data-unavailable (the
// Conflicts view, with no disagreements to show): it keeps that when it is available offline.
export const VIEW_OFFLINE_TITLE = "Not available offline: this view isn't saved in this browser yet. Connect to the internet to open it.";

/**
 * The views that can't open: none online; offline, those neither loaded nor saved
 * @param {string[]} views
 * @param {{ online: boolean, saved: Record<string, boolean> | null, loaded: (view: string) => boolean }} state
 */
export function unavailableViews(views, { online, saved, loaded }) {
  if (online) return [];
  return views.filter(view => !loaded(view) && !(saved && saved[view]));
}

// How long to wait for the worker's answer before marking the views without it
const ANSWER_WAIT = 300;

/**
 * Marks a View menu button for its own reason to be unavailable (data-unavailable), or else as
 * available; one unavailable offline stays so until it's back online
 * @param {HTMLElement} button
 */
export function markUnavailable(button) {
  if (button.classList.contains("unavailable-offline")) return;
  const reason = button.dataset.unavailable;
  button.classList.toggle("unavailable", !!reason);
  if (reason) {
    button.setAttribute("aria-disabled", "true");
    button.title = reason;
  } else if (button.hasAttribute("aria-disabled")) {
    button.removeAttribute("aria-disabled");
    button.removeAttribute("title");
  }
}

/**
 * Keeps the View menu's buttons marked: when the browser goes offline or online, and each time
 * the menu opens while offline (the worker may have saved more since).
 * @param {HTMLElement[]} buttons the menu's view buttons, each naming its view in data-href
 * @param {{ menu: Element | null, registered: Promise<ServiceWorkerRegistration | undefined | void> | null, loaded: (view: string) => boolean }} options
 */
export function watchViewMenu(buttons, { menu, registered, loaded }) {
  const views = buttons.map(button => button.dataset.href || "");
  /** @type {Record<string, boolean> | null} */
  let saved = null;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let waiting;
  const mark = () => {
    clearTimeout(waiting);
    const off = new Set(unavailableViews(views, { online: navigator.onLine, saved, loaded }));
    buttons.forEach((button, i) => {
      const unavailable = off.has(views[i]);
      button.classList.toggle("unavailable-offline", unavailable);
      if (unavailable) {
        button.setAttribute("aria-disabled", "true");
        button.title = VIEW_OFFLINE_TITLE;
      } else markUnavailable(button);
    });
  };
  const check = () => {
    if (navigator.onLine || !registered) return mark();
    // (Marked at once from what the worker said last; on its first answer, after it or a short wait)
    if (saved) mark();
    else waiting = setTimeout(mark, ANSWER_WAIT);
    registered.then(registration => {
      if (registration && registration.active) registration.active.postMessage({ type: "VIEWS_SAVED" });
      else mark();
    });
  };
  if (registered) {
    navigator.serviceWorker.addEventListener("message", event => {
      if (!event.data || event.data.type !== "VIEWS_SAVED") return;
      saved = event.data.saved;
      mark();
    });
  }
  addEventListener("offline", check);
  addEventListener("online", mark);
  if (menu) menu.addEventListener("show.bs.dropdown", check);
  if (!navigator.onLine) check();
}
