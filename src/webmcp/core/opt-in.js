// @ts-check
// The user's opt-in (#667: split from src/webmcp.js): WebMCP is off until the user turns it on,
// the choice lasts for this tab (sessionStorage), only a user gesture turns it on (#405), and the
// switch in Settings > AI Agents shows and sets it. The core keeps whether it is on now.

const STORAGE_KEY = 'microbetrace-webmcp';
export const OFF = 'WebMCP is turned off in MicrobeTrace. The user can turn it on in Settings > AI Agents.';

// Whether this tab was left with WebMCP on
export function stored() {
  try { return !!self.sessionStorage && self.sessionStorage.getItem(STORAGE_KEY) === 'on'; } catch { return false; }
}

// Remembers the choice for this tab
export function store(on) {
  try {
    if (!self.sessionStorage) return;
    if (on) self.sessionStorage.setItem(STORAGE_KEY, 'on');
    else self.sessionStorage.removeItem(STORAGE_KEY);
  } catch { /* storage blocked: on for this page only */ }
}

// Turning WebMCP on needs a user gesture (#405): a script on the page must not switch it on by
// itself. Where the browser can say (navigator.userActivation), the page must have been clicked
// or typed in a moment ago; the switch's own click qualifies.
export function gestureActive() {
  const a = typeof navigator !== 'undefined' && navigator.userActivation;
  return !a || a.isActive;
}

/**
 * What the switch's status line says
 * @param {{ enabled: boolean, loaded: boolean, loadError: any, available: boolean, count: number }} state
 */
export function statusText({ enabled, loaded, loadError, available, count }) {
  if (!enabled && loadError) return 'The AI tools could not be loaded (' + (loadError.message || loadError) + '). Turn this on to try again.';
  if (!enabled) return 'Off: no tools are offered to agents.';
  if (!loaded) return 'On in this tab: the tools are loading.';
  return available ?
    'On in this tab: ' + count + ' tools are offered to AI agents in this browser.' :
    'On in this tab, but this browser has no WebMCP, so no agent can reach the tools.';
}

/**
 * The switch in Settings > AI Agents (index.html)
 * @param {{ enabled: () => boolean, setEnabled: (on: boolean) => boolean, onChange: (fn: Function) => any, status: () => string }} core
 */
export function bindSwitch({ enabled, setEnabled, onChange, status }) {
  const box = /** @type {HTMLInputElement | null} */ (document.getElementById('webmcp-enabled'));
  if (!box) return;
  const line = document.getElementById('webmcp-status');
  const show = () => {
    box.checked = enabled();
    if (line) line.textContent = status();
  };
  box.addEventListener('change', event => {
    // Only the user turns it on or off, not a script
    if (!event.isTrusted) { box.checked = enabled(); return; }
    setEnabled(box.checked);
    box.checked = enabled();
    if (enabled() && self.MT && self.MT.toast) {
      self.MT.toast.warning('AI agents can now use MicrobeTrace in this tab, and read the loaded data. You will be asked before an agent replaces, deletes, downloads or stores anything.', 10);
    }
  });
  onChange(show);
  show();
}
