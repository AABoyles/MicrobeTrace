// @ts-check
// The Bootstrap Icons the app draws (#353): the names scripts/bundle.js keeps in the icon
// stylesheet and font. It is its own module so scripts/inputs-hash.js can hash the names too
// (#420): a new bi-* name in the app's files changes the built CSS and font, so it must make
// dist/ out of date, while an edit that adds no icon must not.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const ICON_SOURCES = ['index.html', 'src', 'components'];
// Icons that no scan of the markup finds. src/css/components/panes.css draws the section arrow by its code point
// (content: "\F282", which is bi-chevron-down), not by class name. geo_map.js swaps the
// play and pause classes of one button when it runs, so a helper could name either one; the
// scan finds both literals today, and they are listed so the font keeps them if that changes.
const RUNTIME_ICONS = ['chevron-down', 'play-fill', 'pause-fill'];

// Every file under a directory (or the file itself), relative to the repo root
function listFiles(rel, root = ROOT) {
  const full = path.join(root, rel);
  if (fs.statSync(full).isFile()) return [rel];
  return fs.readdirSync(full, { withFileTypes: true }).flatMap(entry => listFiles(rel + '/' + entry.name, root));
}

// The names of the icons the app uses: each bi-* name in ICON_SOURCES, and RUNTIME_ICONS.
// The lookbehind stops a match inside a longer word, and "bi-" alone (as in the
// [class*="bi-"] selector in src/ui.js) names nothing.
function usedIconNames(root = ROOT) {
  const names = new Set(RUNTIME_ICONS);
  for (const source of ICON_SOURCES) {
    for (const file of listFiles(source, root)) {
      const text = fs.readFileSync(path.join(root, file), 'utf8');
      for (const m of text.matchAll(/(?<![\w-])bi-([a-z0-9]+(?:-[a-z0-9]+)*)/g)) names.add(m[1]);
    }
  }
  return names;
}

module.exports = { ICON_SOURCES, RUNTIME_ICONS, usedIconNames };
