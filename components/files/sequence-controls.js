// @ts-check
// The Files view's sequence controls (#667, after #614), moved out of components/files.js: the
// aligner's scores, the reference's source and file, the alignment preview and the audit. The
// view passes in its ctx (whose session is read when used), MT, the settings, its queries and
// its show(elements, visible).

import { MTAlignerScoring } from '../../src/aligner.js';
import { html } from '../../src/trusted.js';
import { auditSequences, logAudit } from './audit.js';
import { createPreview } from './preview.js';

// The reference source is three settings, one per choice
const REFERENCE_SOURCES = ['file', 'first', 'consensus'];

/**
 * Where the reference comes from: the first of the three settings that is on, or a consensus.
 * @param {(key: string) => any} get a setting
 */
export const referenceSourceOf = get => REFERENCE_SOURCES.find(s => get('reference-source-' + s)) || 'consensus';

// The aligner's scores' inputs, by score
/** @type {Record<string, string>} */
export const ALIGNER_INPUTS = { match: '.aligner-match', mismatch: '.aligner-mismatch', gapOpen: '.aligner-gap-open', gapExtend: '.aligner-gap-extend', band: '.aligner-band' };

/**
 * @param {object} env
 * @param {any} env.app the view's ctx
 * @param {any} env.MT
 * @param {any} env.settings
 * @param {(selector: string) => any} env.$ a query in the view
 * @param {(selector: string) => any[]} env.$$
 * @param {(elements: any, visible: boolean) => void} env.show
 */
export function createSequenceControls({ app, MT, settings, $, $$, show }) {
  const get = key => settings.get(key);
  const number = selector => parseFloat($(selector).value);
  const alignerCosts = () => Object.fromEntries(Object.keys(ALIGNER_INPUTS).map(k => [k, number(ALIGNER_INPUTS[k])]));
  // The aligner's {match, gap} scores; the preview and the launch both use these
  const alignerScoring = () => MTAlignerScoring(/** @type {any} */ (alignerCosts()));

  const modal = $('#sequence-controls-modal');
  const preview = $('.alignment-preview');
  const referenceSelect = $('.reference-sequence');

  const referenceSource = () => referenceSourceOf(get);
  function showAlignmentRows() {
    show($$('.align-config-row'), get('align-sw'));
    show($('.reference-file-row'), get('align-sw') && referenceSource() === 'file');
  }
  const { readFastas, showPreview, refreshPreview } = createPreview({ app, MT, settings, preview, referenceSource, alignerScoring });

  // The reference source's buttons show the settings
  const showReferenceSource = () => $$('input[name="reference-source"]').forEach(input => {
    input.checked = input.value === referenceSource();
    input.closest('.btn').classList.toggle('active', input.checked);
  });
  showReferenceSource();
  $$('input[name="reference-source"]').forEach(input => {
    input.addEventListener('change', () => {
      if (!input.checked) return;
      REFERENCE_SOURCES.forEach(s => settings.set('reference-source-' + s, s === input.value));
      // (Even when no file is loaded: a reference left from another source
      // must not be used as though it had been loaded)
      if (input.value === 'file') MT.session.setReference(referenceSelect.value);
      showAlignmentRows();
      if (get('align-sw')) refreshPreview();
    });
  });

  $('.reference-file').addEventListener('change', e => {
    const file = e.target.files[0];
    if (!file) return;
    // (The worker reads the File itself (#482))
    MT.parseFASTA(file).then(nodes => {
      if (!nodes.length) return MT.toast.error(`${file.name} holds no sequences, so it can't be the reference.`);
      referenceSelect.replaceChildren(...nodes.map(d => html`<option value="${d.seq}">${d.id}</option>`));
      referenceSelect.selectedIndex = 0;
      referenceSelect.dispatchEvent(new Event('change'));
    }).catch(error => MT.toast.error(`Could not read ${file.name} as FASTA: ${(error && error.message) || '' + error}.`));
    $('.reference-file-name').textContent = file.name;
  });

  referenceSelect.addEventListener('change', () => {
    MT.session.setReference(referenceSelect.value);
    if (get('align-sw') && referenceSource() === 'file') refreshPreview();
  });
  // New scores align the preview again (#550)
  Object.values(ALIGNER_INPUTS).forEach(selector => $(selector).addEventListener('change', () => { if (get('align-sw')) refreshPreview(); }));

  // Opening the controls (or clicking the preview) previews the sequences
  $('.sequence-controls-button').addEventListener('click', showPreview);
  preview.addEventListener('click', showPreview);

  // The audit: sequences that look wrong, each of which can be excluded
  const audited = $('.audited-sequences');
  $('.audit-launcher').addEventListener('click', () => readFastas().then(data => {
    const start = Date.now();
    const check = name => modal.querySelector(`[name="audit-${name}"]`).checked;
    audited.replaceChildren();
    auditSequences(data, check).forEach(({ id, type }) => logAudit(MT, audited, id, type));
    MT.time('Sequence Auditing', start);
  }));
  $('.audit-toggle-all').addEventListener('click', () => $$('.audit-exclude').forEach(b => b.click()));

  // The alignment scores {match, mismatch, gapOpen, gapExtend, band}, after setting any given
  // (band null: no band), for scripts and agents (MT.filesView.aligner)
  function aligner(values) {
    Object.keys(ALIGNER_INPUTS).forEach(k => { if (values && values[k] !== undefined) $(ALIGNER_INPUTS[k]).value = values[k]; });
    // A blank band is NaN, which JSON (the agent's answer) would turn into null anyway
    const costs = alignerCosts();
    if (!Number.isFinite(costs.band)) costs.band = null;
    return costs;
  }

  // Turning alignment on or off shows its rows and previews again
  function alignChanged() {
    settings.set('align-none', !get('align-sw'));
    showAlignmentRows();
    refreshPreview();
  }

  return { modal, referenceSource, alignerScoring, aligner, readFastas, showAlignmentRows, showReferenceSource, alignChanged };
}
