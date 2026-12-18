// @ts-check
// Launching the Files view's files (#667, after #614), moved out of components/files.js: the
// Launch button opens the loading dialog and runs the load, and the dialog's Cancel stops it.
// The view passes in its ctx (whose session and temp are read when used), MT, the Launch button,
// the load and its failure (see load.js and load-log.js), and its checkLaunch.

import { html } from '../../src/trusted.js';

// How long the loading dialog may take to open before the load is given up
const MODAL_WAIT_MS = 5000;

/**
 * @param {object} env
 * @param {any} env.app the view's ctx
 * @param {any} env.MT
 * @param {HTMLButtonElement} env.launchButton
 * @param {() => Promise<any>} env.load
 * @param {(error: any) => void} env.loadFailed
 * @param {() => void} env.checkLaunch
 */
export function bindLaunch({ app, MT, launchButton, load, loadFailed, checkLaunch }) {
  // The loading dialog, opened before the load starts so that the progress has
  // somewhere to show. Resolves when it is shown, rejects if it is not within
  // MODAL_WAIT_MS.
  const openLoadingDialog = (loading, information) => new Promise((resolve, reject) => {
    loading.addEventListener('dialog-shown', () => {
      app.session.messages = [];
      information.replaceChildren();
      resolve('done');
    }, { once: true });
    MT.dialog(loading, { keyboard: false }).show();
    setTimeout(() => reject(new Error('Problem loading information modal!')), MODAL_WAIT_MS);
  });

  launchButton.addEventListener('click', async () => {
    app.session.meta.startTime = Date.now();
    launchButton.disabled = true;
    MT.startWork();
    document.getElementById('loading-progress').hidden = true;
    const information = document.getElementById('loading-information');
    information.replaceChildren(html`<p>Processing file(s)...</p>`);
    const loading = document.getElementById('loading-information-modal');
    const n = app.session.files.length;
    document.getElementById('loading-title').textContent = `Loading ${n} file${n === 1 ? '' : 's'}`;
    try {
      await openLoadingDialog(loading, information);
    } catch (error) { // the information dialog didn't open
      console.error(error);
      MT.toast.error('The information window did not open, so the files are loading anyway. If anything looks wrong, reload the page and try again.');
    }
    launch();
  });

  // Whatever the load throws ends in loadFailed (a file that cannot be read has already said so, in fail)
  async function launch() {
    try {
      await load();
    } catch (error) {
      loadFailed(error);
    }
  }

  // Cancel stops the work (the workers are terminated), drops what the load
  // had read so far and goes back to the files, which stay listed. The dialog
  // has no Close: the work never goes on without it.
  // The button is the page's, not the view's, so the listener is kept and removed in destroy:
  // each mount would otherwise add another, and a cancel would run them all (#681).
  const cancelButton = document.getElementById('loading-cancel');
  const onCancel = () => {
    MT.cancelWork();
    clearTimeout(app.temp.messageTimeout);
    MT.session.discardData();
    app.temp.tree = null;
    app.session.messages = [];
    MT.progressDone();
    MT.hideModal('loading-information-modal');
    checkLaunch();
    MT.toast.info('Loading was cancelled. Your files are still listed.', 8);
  };
  cancelButton.addEventListener('click', onCancel);
  return { destroy: () => cancelButton.removeEventListener('click', onCancel) };
}
