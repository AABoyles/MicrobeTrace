// @ts-check
// Copyright notices for the third-party code in a built file (#439). The licences of D3 (ISC),
// Tabulator (MIT), d3-sankey (BSD-3-Clause), TidyTree, alignment-viewer, patristic and bioseq
// (Apache-2.0) ask that the notice travel with every copy. Their sources keep it in a LICENSE
// file and in `//` comments, which esbuild drops (only `/*!` and `@license` comments count as
// legal comments), so each built file ends with a block that names every package inside it,
// its licence and the copyright line from its LICENSE file.
const fs = require('fs');
const path = require('path');

const LICENSE_FILE = /^(licen[cs]e|copying|notice)(\..*)?$/i;

// The package directory for a path inside node_modules (the last node_modules segment wins,
// so a nested copy is its own package), or null for the app's own files
function packageDir(file) {
  const parts = file.split(/[\\/]/);
  const at = parts.lastIndexOf('node_modules');
  if (at < 0 || at + 1 >= parts.length) return null;
  const length = parts[at + 1].startsWith('@') ? at + 3 : at + 2;
  return parts.slice(0, length).join('/');
}

// The package directories of the inputs in an esbuild metafile, sorted
function packagesIn(metafile) {
  const dirs = new Set();
  for (const file of Object.keys(metafile.inputs)) {
    const dir = packageDir(file);
    if (dir) dirs.add(dir);
  }
  return [...dirs].sort();
}

// "name version (licence): copyright line" for one package directory
function noticeFor(dir) {
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  const lines = [];
  for (const entry of fs.readdirSync(dir).filter(name => LICENSE_FILE.test(name))) {
    const full = path.join(dir, entry);
    if (!fs.statSync(full).isFile()) continue;
    for (const line of fs.readFileSync(full, 'utf8').split(/\r?\n/)) {
      if (/copyright/i.test(line) && /\d{4}|\(c\)|©/i.test(line)) lines.push(line.trim().replace(/\s+/g, ' '));
    }
  }
  const author = typeof manifest.author === 'string' ? manifest.author : manifest.author && manifest.author.name;
  const copyright = [...new Set(lines)].slice(0, 3).join('; ') || 'Copyright ' + (author || 'its authors') + ' (no copyright line in its package)';
  const license = typeof manifest.license === 'string' ? manifest.license : 'see its package';
  return manifest.name + ' ' + manifest.version + ' (' + license + '): ' + copyright;
}

// The comment block for a list of package directories. "*/" can't end it early.
function noticeBlock(dirs) {
  const body = dirs.map(noticeFor).map(line => ' * ' + line.replace(/\*\//g, '* /')).join('\n');
  return '\n/*! Third-party notices (THIRD_PARTY_NOTICES.md has the full list)\n' + body + '\n */\n';
}

module.exports = { packageDir, packagesIn, noticeFor, noticeBlock };
