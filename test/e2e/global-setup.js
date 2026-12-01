// Runs once after Playwright's webServer is up. With reuseExistingServer, whatever
// answers on the E2E port is used outside CI, which may be another app (#443): make
// sure it is this one, or refuse with a message that says what to do.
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
};
