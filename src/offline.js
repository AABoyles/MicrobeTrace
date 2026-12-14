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
    return { kind: "network", icon: ICONS.network, label: loaded + " MicrobeTrace can't be saved for offline use in this browser." };
  }
  if (status && status.total > 0 && status.saved >= status.total) {
    return { kind: "complete", icon: ICONS.complete, label: loaded + " Saved for offline use: every view opens without a network connection." };
  }
  // Before the worker has answered: from the cache, the shell at least is saved
  if (!status) {
    const kind = fromCache ? "partial" : "network";
    return { kind, icon: ICONS[kind], label: loaded + (saveData ? " Not saved for offline use while data saver is on." : " Saving MicrobeTrace for offline use.") };
  }
  const parts = [loaded, "Saved for offline use: " + status.saved + " of " + status.total + " files."];
  if (status.newer) parts.push("A new version is waiting; it will save the rest.");
  else if (saveData) parts.push("The rest is not saved while data saver is on.");
  else if (status.done && status.failed) parts.push(status.failed + (status.failed === 1 ? " file" : " files") + " couldn't be fetched; MicrobeTrace will try again when it is next online.");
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
