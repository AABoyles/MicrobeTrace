// @ts-check
// An esbuild plugin that patches TidyTree as the tree bundle is built (#177).
//
// TidyTree sizes its ruler's background with `calc(100% - ...)` in a <rect>'s width or
// height attribute. SVG attributes take plain lengths, so WebKit reports "Invalid value for
// <rect> attribute" as a console error (it draws the rect all the same). As a CSS property
// the same length is valid in every browser and still follows the tree's size. Each branch
// clears the style the other one sets, so switching the tree's layout leaves no stale length
// over the plain 25px attribute.
const fs = require('fs');

const FILE = /[\\/]tidytree[\\/]src[\\/]main\.ts$/;
const PATCHES = [
  ['.attr("width", `calc(100% - ${this.margin[1] + this.margin[3] - 15}px)`)',
    '.style("height", null).style("width", `calc(100% - ${this.margin[1] + this.margin[3] - 15}px)`)'],
  ['.attr("height", `calc(100% - ${this.margin[0] + this.margin[2] - 15}px)`)',
    '.style("width", null).style("height", `calc(100% - ${this.margin[0] + this.margin[2] - 15}px)`)']
];

// The patched source, failing the build if TidyTree has changed so that a patch no longer
// applies (it is then to be checked again, or dropped)
function patchTidyTree(source) {
  for (const [from, to] of PATCHES) {
    const at = source.indexOf(from);
    if (at < 0 || source.indexOf(from, at + 1) >= 0) {
      throw new Error('scripts/patch-tidytree.js: TidyTree\'s ruler background is not where the patch expects it (#177)');
    }
    source = source.replace(from, () => to);
  }
  return source;
}

const tidyTreePlugin = {
  name: 'patch-tidytree',
  setup(build) {
    build.onLoad({ filter: FILE }, args => ({ contents: patchTidyTree(fs.readFileSync(args.path, 'utf8')), loader: 'ts' }));
  }
};

module.exports = { patchTidyTree, tidyTreePlugin };
