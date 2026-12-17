// @ts-check
// The Files view's alignment preview (#614), moved out of components/files.js: the
// FASTA sequences the files hold and how they look aligned, drawn into the preview box. The view
// passes in its ctx (whose session is read when used), MT, the settings, the box, and the two
// reads of the sequence controls (the reference's source and the aligner's scores).

import { html } from '../../src/trusted.js';
import { asFasta } from '../../src/formats/phylip.js';
import { restoreTexts, sourceFor } from '../../src/file-source.js';

/**
 * @param {object} env
 * @param {any} env.app
 * @param {any} env.MT
 * @param {any} env.settings
 * @param {HTMLElement} env.preview
 * @param {() => string} env.referenceSource
 * @param {() => any} env.alignerScoring
 */
export function createPreview({ app, MT, settings, preview, referenceSource, alignerScoring }) {
  const get = key => settings.get(key);

  async function readFastas() {
    let data = [];
    await restoreTexts(app.session.files); // (#502)
    // (A PHYLIP alignment is read as FASTA too (#304))
    for (const fasta of app.session.files.filter(f => f.extension.includes('fas') || f.format === 'fasta')) {
      data = data.concat(await MT.parseFASTA(typeof fasta.contents === 'string' ? sourceFor(fasta, asFasta(fasta.contents)) : fasta.contents));
    }
    return data;
  }

  function previewFailed(error) {
    console.error(error);
    preview.replaceChildren();
    MT.toast.error(`The sequences could not be previewed: ${(error && error.message) || '' + error}.`);
  }

  // The reference the preview aligns to. A consensus is kept for the same
  // sequences and scores, so reopening the preview doesn't rebuild it; the
  // load builds its own, from every sequence (not only the FASTA files').
  let previewConsensus = { key: null, reference: '' };
  async function previewReference(data) {
    const source = referenceSource();
    if (source === 'first') return data.length ? data[0].seq : '';
    if (source === 'file') return app.session.data.reference;
    const scoring = alignerScoring();
    const key = JSON.stringify(scoring) + '|' + data.map(d => d.id + ':' + d.seq.length).join(',');
    if (previewConsensus.key !== key) {
      previewConsensus = { key, reference: await MT.consensusReference(data, scoring) };
    }
    return previewConsensus.reference;
  }

  // Each draw has a number, and only the latest one writes to the box: aligning takes a while, and
  // a slower draw for settings since changed must not replace the newer one (#550)
  let drawing = 0;
  async function updatePreview(data, draw) {
    const current = () => draw === drawing;
    preview.replaceChildren(html`<div class="spinner-border" role="status"><span class="visually-hidden">Loading...</span></div>`);
    if (get('align-sw')) {
      const reference = await previewReference(data);
      if (!current()) return;
      if (!reference) {
        preview.textContent = referenceSource() === 'file' ? 'Load a reference from a FASTA file to preview the alignment.' : 'No reference could be made from these sequences.';
        return;
      }
      data = await MT.align({
        nodes: data,
        reference,
        ...alignerScoring()
      });
      if (!current()) return;
    }
    await MT.loadLibrary('alignment');
    // Drawn on the page: the library's own worker comes from a blob: URL, which the CSP forbids
    const canvas = await alignmentViewer(data, { worker: false });
    if (current()) preview.replaceChildren(canvas);
  }

  const showPreview = () => {
    const draw = ++drawing;
    return readFastas().then(data => updatePreview(data, draw)).catch(error => { if (draw === drawing) previewFailed(error); });
  };

  // A change to how the sequences are aligned draws the preview again while the dialog is open.
  // Before, turning alignment on emptied the box and nothing drew it until it was clicked, so the
  // preview looked broken (#550). With the dialog closed it is only emptied: opening it draws it.
  const refreshPreview = () => {
    const dialog = /** @type {HTMLDialogElement | null} */ (preview.closest('dialog'));
    if (dialog && dialog.open) return showPreview();
    drawing++;
    preview.replaceChildren();
    return Promise.resolve();
  };

  return { readFastas, showPreview, refreshPreview };
}
