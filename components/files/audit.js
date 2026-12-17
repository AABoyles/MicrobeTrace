// @ts-check
// The Files view's sequence audit (#614), moved out of components/files.js unchanged: what looks
// wrong with each sequence, and the warning row, with its Exclude button, for each. The view
// passes in the MT it uses and the element the rows go in.

import * as intl from '../../src/format.js';
import { html } from '../../src/trusted.js';

export function logAudit(MT, audited, id, type) {
  const row = document.createElement('div');
  row.className = 'alert alert-warning w-100 d-flex justify-content-between';
  row.setAttribute('role', 'alert');
  row.append(html`<span></span><button type="button" class="btn btn-warning btn-sm audit-exclude">Exclude</button>`);
  row.querySelector('span').textContent = `${id} appears to be ${type}.`;
  const button = row.querySelector('button');
  button.addEventListener('click', () => {
    if (button.textContent === 'Exclude') {
      MT.session.excludeNodes(id);
      button.classList.replace('btn-warning', 'btn-success');
      button.textContent = 'Include';
    } else {
      MT.session.includeNodes(id);
      button.classList.replace('btn-success', 'btn-warning');
      button.textContent = 'Exclude';
    }
  });
  audited.append(row);
}

// What looks wrong with each sequence, as [{id, type}]: check(name) says
// whether to look for each of the Audit tab's problems (empty, gaps, RNA,
// amino-acids, CIGAR, malformed)
export function auditSequences(data, check) {
  const isGaps = /^-+$/;
  const isRNA = /^[ACGURYMKWSBDHVN-]+$/;
  const isAA = /^[ARNDCQEGHILKMFPSTWYVBZN]+$/;
  const isDNA = /^[ACGTRYMKWSBDHVN-]+$/;
  const isCIGAR = /^[0-9MIDNSHP=X]+$/;
  const isMalformed = /[^ACGTURYMKWSBDHVNQEILFPZX0-9-]+/;
  const found = [];
  const log = (id, type) => found.push({ id, type });
  // The length of most sequences, to find ones far from it
  const lengths = data.map(d => d.seq.replace(/-/g, '').length).sort((a, b) => a - b);
  const median = lengths[Math.floor(lengths.length / 2)];
  data.forEach(({ seq, id }) => {
    if (check('empty') && seq === '') log(id, 'empty');
    if (check('gaps') && isGaps.test(seq)) log(id, 'all gaps');
    if (check('RNA') && isRNA.test(seq) && !isGaps.test(seq) && /U/.test(seq)) log(id, 'RNA');
    if (check('amino-acids') && isAA.test(seq) && !isDNA.test(seq)) log(id, 'amino acids');
    if (check('CIGAR') && isCIGAR.test(seq)) log(id, 'a CIGAR');
    if (check('malformed') && isMalformed.test(seq)) log(id, 'malformed');
    if (check('length') && data.length >= 10 && seq && !isGaps.test(seq) && Math.abs(seq.replace(/-/g, '').length - median) > median * 0.2) log(id, 'an outlier in length (median ' + intl.count(median) + ')');
  });
  return found;
}
