// @ts-check
// The colors: the settings that make the views redraw when a color changes, the drawing background
// the active panel tab takes, and the interface theme with its "Match the theme" box (#427).
// Moved out of src/index.js (#614).
import { transition } from './view-transition.js';

/** @param {any} MT */
export function installThemeColors(MT, _env) {
  /** @type {(id: string) => any} */
  const byId = id => document.getElementById(id);
  const settings = MT.settings, events = MT.events;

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
}
