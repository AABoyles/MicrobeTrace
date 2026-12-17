// Runs once after Playwright's webServer is up. With reuseExistingServer, whatever
// answers on the E2E port is used outside CI, which may be another app (#443), or
// MicrobeTrace served from another checkout or from this one before its files changed:
// make sure it serves this checkout's code as it is now, or refuse with a message that
// says what to do.
const fs = require('fs');
const path = require('path');

const repo = path.resolve(__dirname, '..', '..');

// The app's own code, as server.js serves it: the files the published site holds, from the
// repository, or with E2E_SITE from the build in _site/ (its scripts minified, so compared with those).
// _site/ also holds the .br and .gz copies build-site.js writes beside its text files: the server
// sends one of those when a request asks for /file (fetch undoes the encoding), and nothing asks
// for file.br itself, so compare the file and leave its copies out (#648).
function appFiles(root) {
  const app = file => /^(src|components|workers)\//.test(file);
  if (!process.env.E2E_SITE) return require('../../scripts/build-site.js').siteFiles().filter(app);
  const files = fs.readdirSync(root, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => path.relative(root, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'))
    .filter(app);
  const listed = new Set(files);
  return files.filter(file => !/\.(br|gz)$/.test(file) || !listed.has(file.replace(/\.(br|gz)$/, '')));
}

module.exports = async config => {
  const base = config.projects[0].use.baseURL;
  const fail = why => {
    throw new Error(`The server at ${base} is not MicrobeTrace's server.js (${why}). `
      + 'Stop whatever is using that port, or run with E2E_PORT=<a free port>.');
  };
  let health;
  try {
    const res = await fetch(`${base}/health`);
    if (!res.ok) fail(`/health answered ${res.status}`);
    health = await res.json();
  } catch (e) {
    if (/not MicrobeTrace/.test(e.message)) throw e;
    fail(`/health did not answer with JSON: ${e.message}`);
  }
  if (!health || health.status !== 'ok') fail('/health did not answer {"status":"ok"}');
  const page = await (await fetch(`${base}/index.html`)).text();
  if (!/MicrobeTrace/.test(page)) fail('/index.html is not the app');

  const root = process.env.E2E_SITE ? path.join(repo, '_site') : repo;
  const files = appFiles(root);
  /** @type {string[]} */
  const stale = [];
  for (let i = 0; i < files.length; i += 32) {
    await Promise.all(files.slice(i, i + 32).map(async file => {
      const res = await fetch(`${base}/${file}`);
      const served = res.ok ? Buffer.from(await res.arrayBuffer()) : null;
      if (!served || !served.equals(fs.readFileSync(path.join(root, file)))) stale.push(file);
    }));
  }
  if (stale.length) {
    stale.sort();
    throw new Error(`The server at ${base} is MicrobeTrace, but not this checkout as it is now: `
      + `${stale.length} of its ${files.length} app files differ or are missing (${stale.slice(0, 3).join(', ')}`
      + `${stale.length > 3 ? ', ...' : ''}). It was started from another checkout, or before these files `
      + 'were added. Stop it and run again, or run with E2E_PORT=<a free port>.');
  }
};
