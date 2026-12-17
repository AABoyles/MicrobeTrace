// @ts-check
// The Files view's loading log (#614), moved out of components/files.js unchanged: the lines the
// loading dialog shows, and the ways a load stops. `app` is the view's ctx, whose session and temp
// are read when used (loading a session replaces both); checkLaunch is the view's.

import * as intl from '../../src/format.js';

/**
 * @param {any} app the view's ctx
 * @param {any} MT
 * @param {() => void} checkLaunch
 */
export function createLoadLog(app, MT, checkLaunch) {
  // The name as the user gave it: files from sessions saved before rawName existed only have the escaped name
  const shownName = file => file.rawName ?? file.name;

  // Log lines are plain text (file names included), so they are never parsed as HTML
  function message(msg) {
    app.session.messages.push(msg);
    // A line that starts a step (not a detail of one) is the dialog's progress text
    if (!msg.startsWith(' - ')) MT.progress(msg.replace(/\.+$/, ''));
    const information = document.getElementById('loading-information');
    information.replaceChildren();
    app.session.messages.forEach((text, i) => {
      if (i) information.appendChild(document.createElement('br'));
      information.appendChild(document.createTextNode(text));
    });
  }

  // Sequence length problems go in the log and in a warning
  function reportLengths(warnings) {
    warnings.forEach(w => { message(' - Warning: ' + w); MT.toast.warning(w, 20); });
  }

  // What the load is doing, for the message when it fails (#222)

  // Whatever goes wrong in the load stops it with a message: the dialog is
  // closed and the user told what failed, not left to close it by hand.
  // (fail, below, is for one file; this is for anything else, such as a
  // worker that throws.)
  const loadFailed = error => {
    MT.progressDone();
    if (error && error.cancelled) return; // the user cancelled; the cancel said so
    const reason = (error && error.message) || error;
    console.error(error);
    const text = `The load failed while ${log.step}: ${'' + reason}.`;
    message(text);
    MT.toast.error(text, 20);
    clearTimeout(app.temp.messageTimeout);
    MT.hideModal('loading-information-modal');
    checkLaunch();
    MT.events.emit('session-load-failed', text);
  };

  // Says (in the log and a warning) how many links a file gave without a usable distance (#220)
  function reportDistances(file, noColumn, missing, bad, example) {
    const name = shownName(file);
    if (noColumn) {
      const text = `${name}: no distance column was chosen, so its ${intl.count(noColumn)} link${noColumn === 1 ? ' has' : 's have'} no distance and ${noColumn === 1 ? 'is' : 'are'} shown at any link threshold.`;
      message(' - ' + text);
      // A note beside the link threshold keeps this, which a toast did not (#426)
      MT.settings.set('unmeasured-note-dismissed', false);
    }
    const parts = [];
    if (missing) parts.push(`${intl.count(missing)} link${missing === 1 ? ' has' : 's have'} an empty distance`);
    if (bad) parts.push(`${intl.count(bad)} distance${bad === 1 ? ' is' : 's are'} not numbers (for example "${example}")`);
    if (!parts.length) return;
    message(` - ${name}: ${parts.join('; ')}. Such links are kept without a distance and are not shown by the link threshold.`);
    MT.toast.warning(`${name}: ${parts.join('; ')}. Such links are not shown by the link threshold; fix the values and load the file again.`);
  }

  // A file that cannot be read stops the load, with the reason (the dialog is not left up)
  function fail(file, kind, error) {
    if (error && error.cancelled) return; // the user cancelled; the cancel said so
    const reason = (error && error.message) || error;
    console.error(error);
    const text = `Could not read ${shownName(file)} as ${kind}: ${'' + reason}.`;
    message(text);
    MT.toast.error(text);
    clearTimeout(app.temp.messageTimeout);
    MT.progressDone();
    MT.hideModal('loading-information-modal');
    checkLaunch();
  }

  // What the load is doing, for the message when it fails (#222): the load sets log.step
  const log = { step: 'reading the files', shownName, message, reportLengths, loadFailed, reportDistances, fail };
  return log;
}
