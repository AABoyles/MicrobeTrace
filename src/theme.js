// The interface is light or dark as the system is, and follows it when it
// changes (the views draw in their own colors). This runs in the head, before
// first paint, so the page doesn't flash the wrong theme.
(() => {
  const dark = matchMedia('(prefers-color-scheme: dark)');
  const apply = () => document.documentElement.setAttribute('data-bs-theme', dark.matches ? 'dark' : 'light');
  apply();
  dark.addEventListener('change', apply);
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
  text.textContent = 'MicrobeTrace does not run inside another site\'s page, to keep your data safe.';
  const link = document.createElement('a');
  link.href = location.href;
  link.target = '_blank';
  link.rel = 'noopener';
  link.textContent = 'Open MicrobeTrace in its own tab';
  body.append(text, link);
  document.documentElement.appendChild(body);
})();
