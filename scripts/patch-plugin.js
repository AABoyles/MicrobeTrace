// @ts-check
// The esbuild plugin behind each scripts/patch-*.js. It rewrites the dependency files whose
// path matches `filter` with `patch`, and remembers which files it rewrote. A patch finds its
// file by path, so a dependency that moves the file would otherwise leave the patch silently
// unapplied (the unit tests of the built output skip without node_modules): bundle.js calls
// assertApplied() once every build is done, and the build fails if the patch matched no file (#610).
const fs = require('fs');

/**
 * @param {string} name the patch's file name in scripts/, without .js, for the error
 * @param {RegExp} filter the path of the file to patch
 * @param {'js' | 'ts'} loader how esbuild reads the patched source
 * @param {(source: string) => string} patch the patched source; throws where the patch doesn't apply
 */
function patchPlugin(name, filter, loader, patch) {
  /** @type {Set<string>} */
  const patched = new Set();
  // esbuild refuses a plugin with keys of its own, so the plugin and its check are returned side by side
  return {
    /** @type {import('esbuild').Plugin} */
    plugin: {
      name,
      setup(build) {
        build.onLoad({ filter }, args => {
          patched.add(args.path);
          return { contents: patch(fs.readFileSync(args.path, 'utf8')), loader };
        });
      }
    },
    patched,
    // Throws unless a build with this plugin loaded a file it patches
    assertApplied() {
      if (!patched.size) {
        throw new Error(`scripts/${name}.js matched no file (${filter}): the dependency has moved or renamed it, so check the patch again or drop it`);
      }
    }
  };
}

module.exports = { patchPlugin };
