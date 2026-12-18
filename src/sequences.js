// @ts-check
// Sequences: generating them for the Generate button, and aligning them to the reference.
// fitToReference and lengthWarnings are plain functions, so the unit tests run them in Node (#667).
//
// installSequences(MT, env) adds these to MT: r01, generatedFileChars, maxGeneratedSequences,
// generatedSeedLength, generatedSubstitutionRate, generateSeqs, fitToReference, lengthWarnings,
// alignSequences and align. installLoading (src/loading.js) calls it. It uses MT.runWorker,
// MT.time, MT.session and MT.settings at run time, and reads the session from env.
/** @template {string} S @typedef {import('../workers/messages.js').WorkerReply<S>} Reply */
import * as intl from './format.js';
import { plural } from './format.js';

/**
 * Puts aligned sequences (nodes with _seq and _padding) on the reference's
 * length: leading gaps for the padding, then cut or padded with gaps at the
 * end. Returns how many had no sequence, lost bases off the end (cut here,
 * or by the aligner, which drops what overhangs the reference; originals
 * are the sequences as they were before alignment, to tell), or were padded
 * with trailing gaps.
 * @param {any[]} nodes changed in place
 * @param {number} referenceLength
 * @param {number} [minPadding]
 * @param {string[]} [originals]
 */
export function fitToReference(nodes, referenceLength, minPadding = 0, originals = []) {
  const fit = { empty: 0, truncated: 0, padded: 0, referenceLength };
  const bases = q => q.replace(/-/g, "").length;
  nodes.forEach((d, i) => {
    if (!d._seq) fit.empty++;
    d._seq = "-".repeat((d._padding || 0) - minPadding) + (d._seq || "");
    let cut = false;
    if (d._seq.length > referenceLength) {
      d._seq = d._seq.substring(0, referenceLength);
      cut = true;
    } else {
      d._seq = d._seq.padEnd(referenceLength, "-");
    }
    if (originals[i] && bases(originals[i]) > bases(d._seq)) cut = true;
    if (cut) fit.truncated++;
    else if (/-$/.test(d._seq) && bases(d._seq) > 0) fit.padded++;
  });
  return fit;
}

/**
 * Plain-text warnings for what fitToReference reports, or for sequences
 * of differing lengths when nothing aligned them (unaligned: array of lengths)
 * @param {{ truncated: number, padded: number } | null | undefined} fit
 * @param {number[] | null} [unaligned]
 * @returns {string[]}
 */
export function lengthWarnings(fit, unaligned) {
  const warnings = [];
  if (fit) {
    if (fit.truncated) warnings.push(`${plural(fit.truncated, 'sequence')} extended past the end of the reference and had the excess cut off before distances were computed.`);
    if (fit.padded) warnings.push(`${plural(fit.padded, 'sequence')} did not reach the end of the reference; ${fit.padded === 1 ? 'its' : 'their'} end was filled with gaps.`);
  }
  if (unaligned && unaligned.length) {
    // (A loop: spreading hundreds of thousands of lengths into Math.min overflows the stack, #302)
    let min = Infinity, max = -Infinity;
    for (const length of unaligned) {
      if (length < min) min = length;
      if (length > max) max = length;
    }
    if (min !== max) warnings.push(`Alignment is off but the sequences differ in length (${intl.count(min)} to ${intl.count(max)}). Positions will not correspond between sequences, so distances may be wrong. Turn on alignment or align them beforehand.`);
  }
  return warnings;
}

/**
 * @param {any} MT
 * @param {any} env
 */
export function installSequences(MT, env) {
  MT.r01 = Math.random;

  // Random sequences for the Generate button, which evolve from one another
  // (#472), made in a worker (workers/spawn-sequences.js) so the page stays
  // responsive (#473).
  // The most characters the Generate button puts in one node file (#301): a
  // browser's longest string is about 500 million, and each is read whole
  MT.generatedFileChars = 2e8;
  // The most sequences the Generate button makes: 250,000 load in a few minutes;
  // 300,000 and more run out of memory computing distances, as each distance
  // worker gets its own copy of the sequences (#301)
  MT.maxGeneratedSequences = 250000;

  // How long generated sequences are, when no seed or reference is given
  MT.generatedSeedLength = 2100;

  // The mean number of substitutions a generation, per site (#472): about 9 in
  // 2,100 bases, so that generated networks look much as they did when each
  // sequence was up to 19 changes from another
  MT.generatedSubstitutionRate = 0.0045;

  // Resolves the generated files, [{ name, blob }]: count sequences, the first the
  // reference (or a random sequence when there is none) and each of the others a
  // descendant of one before it. The sequences are FASTA, generatedSequences.fasta (or
  // generatedSequences-1.fasta, -2 and so on when there are too many for one file, #301),
  // and the rest about each node is a CSV node list, generatedNodes.csv: its parent and
  // generation, the true genealogy, and with data ({ demographics, places, dates }) made-up
  // data about each case that follows the genealogy (#513). So the files look like what a
  // person loads (#549). The worker's seed is drawn from MT.r01, so seeding that fixes the
  // output. onProgress(fraction) hears how far it has got.
  MT.generateSeqs = async (idPrefix, count, { onProgress, data } = /** @type {any} */ ({})) => {
    const start = Date.now();
    const reference = typeof env.session.data.reference === "string" ? env.session.data.reference : "";
    const length = reference.length || MT.generatedSeedLength;
    const perFile = Math.max(1, Math.floor(MT.generatedFileChars / (length + 50)));
    const message = {
      idPrefix, count, reference, length, perFile,
      rate: MT.generatedSubstitutionRate,
      seed: Math.floor(MT.r01() * 4294967296) | 0,
      data: data || null
    };
    const { files, nodes } = await MT.runWorker("workers/spawn-sequences.js", message, { name: "The sequence generator", onProgress });
    MT.time('Sequence spawn', start);
    const out = files.map((blob, i) => ({ name: files.length === 1 ? "generatedSequences.fasta" : `generatedSequences-${i + 1}.fasta`, blob }));
    return [...out, { name: "generatedNodes.csv", blob: nodes }];
  };

  MT.fitToReference = fitToReference;
  MT.lengthWarnings = lengthWarnings;

  // Aligns the nodes' sequences to the reference, in place: each node's seq becomes
  // its aligned sequence, and it gets the aligner's _score, _padding and _cigar.
  // scoring is the aligner's {match, gap, band}. Resolves to what MT.fitToReference
  // reported, for MT.lengthWarnings.
  MT.alignSequences = async (nodes, reference, scoring) => {
    const output = await MT.align({ reference, isLocal: false, ...scoring, nodes });
    const start = Date.now();
    for (let j = 0; j < nodes.length; j++) Object.assign(nodes[j], output[j]);
    MT.time('Alignment Merge', start);
    return output.fit;
  };

  MT.align = params => {
    return new Promise((resolve, reject) => {
      if (params.aligner === "none") {
        return resolve(params.nodes);
      }
      let n = params.nodes.length;
      let referenceLength = params.reference.length;
      const originals = params.nodes.map(d => d.seq || "");
      MT.runWorker("workers/align-sw.js", params, { name: "The aligner" }).then(/** @param {Reply<'workers/align-sw.js'>} response */ response => {
        let subset = response.nodes;
        MT.time('Alignment transit', response.start);
        let start = Date.now();
        let minPadding = Infinity,
        d = null;
        for (let i = 0; i < n; i++) {
          d = subset[i];
          if (!d._seq) d._seq = "";
          if (minPadding > d._padding) minPadding = d._padding;
        }
        const fit = MT.fitToReference(subset, referenceLength, minPadding, originals);
        // The aligned sequence becomes the sequence: the distances, the consensus, the
        // tree, the Sequences view and FASTA export all read seq, and a load re-reads
        // the files, so nothing needs the sequence as it was loaded (#462)
        for (let i = 0; i < n; i++) {
          subset[i].seq = subset[i]._seq;
          delete subset[i]._seq;
        }
        MT.session.addNodeField('_score', '_padding', '_cigar');
        MT.time('Alignment Padding', start);
        subset.fit = fit;
        resolve(subset);
      }).catch(reject);
    });
  };
}
