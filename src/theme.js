// @ts-check
// The interface is light or dark as the user chose in Settings (Light, Dark, or
// System, the default), and with System follows the operating system as it
// changes (#427). The views' background follows it too (src/common.js). The
// choice is a display preference of this browser, so it is kept in localStorage
// and not in sessions. This runs in the head, before first paint, so the page
// doesn't flash the wrong theme.
(() => {
  const KEY = 'microbetrace-theme';
  const dark = matchMedia('(prefers-color-scheme: dark)');
  let choice = 'system';
  try { choice = localStorage.getItem(KEY) || 'system'; } catch { /* storage unavailable */ }
  const apply = () => {
    const theme = choice === 'light' || choice === 'dark' ? choice : dark.matches ? 'dark' : 'light';
    document.documentElement.setAttribute('data-bs-theme', theme);
  };
  apply();
  dark.addEventListener('change', apply);
  // Settings tells us of a new choice (it can't be read back if storage is blocked)
  window.addEventListener('microbetrace-theme', e => { choice = /** @type {CustomEvent} */ (e).detail; apply(); });
})();

// On GitHub Pages we can't send a frame-ancestors header, so any site could
// frame the app and, on this shared origin, sit between the user and their
// data (#401). When a different origin is the parent, stop loading and offer
// the app in a tab of its own instead. A same-origin parent (our own tests,
// the demo embeds) is allowed.
(() => {
  if (window.top === window.self) return;
  let crossOrigin = false;
  try { void window.parent.location.href; } catch { crossOrigin = true; }
  if (!crossOrigin) return;
  window.stop();
  const body = document.createElement('body');
  body.id = 'framed-notice';
  body.style.cssText = 'font-family: system-ui, sans-serif; padding: 2rem; text-align: center;';
  const text = document.createElement('p');
  text.textContent = 'MicrobeTrace Classic does not run inside another site\'s page, to keep your data safe.';
  const link = document.createElement('a');
  link.href = location.href;
  link.target = '_blank';
  link.rel = 'noopener';
  link.textContent = 'Open MicrobeTrace Classic in its own tab';
  body.append(text, link);
  document.documentElement.appendChild(body);
})();
