// The port the end-to-end tests serve the app on. E2E_PORT wins; otherwise the port comes
// from this checkout's path, so each clone and worktree gets its own and two branches tested
// side by side never share a server. A fixed default (5057) let a run outside CI quietly
// reuse a server another checkout had started, and test that branch instead of this one.
// The range stays below Linux's ephemeral ports (32768 and up).
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const root = fs.realpathSync(path.resolve(__dirname, '..', '..'));
const hash = crypto.createHash('sha1').update(root).digest().readUInt32BE(0);

module.exports = Number(process.env.E2E_PORT) || 20000 + (hash % 10000);
