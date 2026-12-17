// @ts-check
// The Files view's load pipeline (#614), moved out of components/files.js unchanged: load() starts
// every file's parser, reports what merged and then processes the sequences (reference, alignment,
// consensus, distances) and the links. The view's own pieces come in once, here: the ctx (whose
// session and temp are read when used), MT, the settings, the loading log, the parsers, and the
// two reads of the sequence controls (the reference's source and the aligner's scores).

import * as intl from '../../src/format.js';
import { plural } from '../../src/format.js';
import { thresholdCut, withinCut } from '../../src/threshold.js';
import { loadRank } from '../../src/formats/index.js';
import { restoreTexts } from '../../src/file-source.js';
import { checkLinkCount } from './link-count.js';

// How long a long read goes before it says it is still working
const STILL_WORKING_MS = 20000;

/**
 * @param {object} env
 * @param {any} env.app
 * @param {any} env.MT
 * @param {any} env.settings
 * @param {any} env.log the loading log (load-log.js)
 * @param {{ parseFile: Function, computeProfiles: Function }} env.parsers
 * @param {() => string} env.referenceSource
 * @param {() => any} env.alignerScoring
 */
export function createLoader({ app, MT, settings, log, parsers, referenceSource, alignerScoring }) {
  const { message, reportLengths } = log;
  const { parseFile, computeProfiles } = parsers;
  const get = key => settings.get(key);

  async function load() {
    log.step = 'reading the files';
    MT.progress('Reading the files');
    app.temp.messageTimeout = setTimeout(() => {
      MT.toast.info('Still working. Large sets of sequences can take several minutes to align and compare. Cancel in the loading dialog stops the work and keeps your files listed.', 15);
    }, STILL_WORKING_MS);

    // A large file's text, let go after the last launch, is read again from its File (#502)
    await restoreTexts(app.session.files);
    const files = app.session.files.slice().sort((a, b) => loadRank(a.format) - loadRank(b.format));
    MT.session.resetSources();

    app.session.meta.anySequences = app.session.files.some(file => (file.format === "fasta") || (file.format === "mega" && !/datatype\s*=\s*distance/i.test(file.contents)) || (file.format === "node" && file.field2 !== "None"));

    const report = { duplicates: 0, blanks: 0, selfLinks: 0, repeatedLinks: 0 };
    const ctx = {
      check: app.session.files.length > 1,
      // Allele profiles read, compared once every file is (#305)
      profiles: [],
      report,
      taken: new Set(), linked: new Set(),
      // A node's ID as it is kept; a repeat within its file is counted, and a blank one is not a node
      idOf: (value, seen) => {
        const id = MT.cleanID(value);
        if (id === '') { report.blanks++; return null; }
        if (seen.has(id)) report.duplicates++;
        seen.add(id);
        return id;
      }
    };

    // Parsers finish in any order (FASTA and matrix parsing is asynchronous), so
    // processing waits for every file, not for the last one in the list (#212).
    // Each parser runs up to its first wait before the next one starts, which
    // keeps the files' messages in the order of the list. A parser that throws
    // fails the load only once the others have settled, so none of them is still
    // merging into the session after the user is told the load failed (#240).
    const settled = await Promise.allSettled(files.map(file => parseFile(file, ctx)));
    const thrown = settled.find(result => result.status === 'rejected');
    if (thrown) throw thrown.reason;
    if (settled.some(result => result.status === 'fulfilled' && result.value === false)) return; // a file failed and said so
    if (MT.workCancelled()) throw Object.assign(new Error('it was cancelled'), { cancelled: true });
    reportMerges(ctx);
    return processSequences(ctx);
  }

  // Merged, dropped and overwritten rows are said, not silent (#219)
  function reportMerges({ report, taken, linked }) {
    const missing = taken.size ? Array.from(linked).filter(id => !taken.has(id)) : [];
    const unmatched = missing.length;
    const notes = [];
    if (report.duplicates) notes.push(`${plural(report.duplicates, 'repeated ID was', 'repeated IDs were')} merged into the node with the same ID (the first row's values are kept, and later rows fill in its blanks)`);
    if (report.blanks) notes.push(`${plural(report.blanks, 'row with a blank ID was', 'rows with a blank ID were')} skipped`);
    if (report.selfLinks) notes.push(`${plural(report.selfLinks, 'link from a node to itself was', 'links from a node to itself were')} dropped`);
    if (report.repeatedLinks) notes.push(`${plural(report.repeatedLinks, 'link repeated', 'links repeated')} a pair of nodes already linked (in either direction), so overwrote its values`);
    // (The Files view's data check lists them all before Launch, #582)
    if (unmatched) notes.push(`${plural(unmatched, 'node in the links is', 'nodes in the links are')} not in the node or sequence files (for example ${missing.slice(0, 3).map(id => '"' + id + '"').join(', ')}), so ${unmatched === 1 ? 'it has' : 'they have'} no node values`);
    notes.forEach(note => message(' - ' + note[0].toUpperCase() + note.slice(1) + '.'));
    if (notes.length) MT.toast.warning(notes.map(note => note[0].toUpperCase() + note.slice(1)).join('. ') + '. See the loading log for details.', 15);
  }

  // Sets the reference the sequences are aligned to, from the chosen source
  async function chooseReference(subset) {
    const source = referenceSource();
    if (source === 'consensus') {
      message('Building a consensus reference from the sequences...');
      log.step = 'building the consensus reference';
      MT.progress('Building a consensus reference');
      MT.session.setReference(await MT.consensusReference(subset, alignerScoring()));
    } else if (source === 'first') {
      MT.session.setReference(subset.length ? subset[0].seq : '');
    }
    if (!app.session.data.reference) {
      throw new Error(source === 'file' ?
        'no reference sequence was loaded: load one from a FASTA file, or use the consensus or the first sequence as the reference' :
        'no reference sequence could be made from the sequences');
    }
  }

  async function processSequences(ctx) {
    if (!app.session.data.nodes.length) throw new Error('no nodes were found in the files (are they empty, or the wrong kind of file?)');
    if (!ctx.profiles.length && app.session.meta.anySequences && MT.metricSource(get('default-distance-metric')) === 'profiles') {
      throw new Error('the distance metric is computed from allele profiles, and no allele profile table was loaded: choose a sequence metric in the Files settings, or add the profiles');
    }
    // Where files disagree about nodes, say so (the top file's values are used)
    const differ = Array.from(MT.nodeConflicts().values()).reduce((n, ids) => n + ids.length, 0);
    if (differ) message(` - ${intl.count(differ)} node value${differ === 1 ? '' : 's'} differ between files; the top file's are used.`);
    if (!app.session.meta.anySequences) {
      await computeProfiles(ctx);
      await checkLinkCount({ app, MT, settings, message });
      return MT.runHamsters();
    }
    MT.session.addNodeField('seq');
    const nodes = app.session.data.nodes;
    // A sequence of nothing but gaps is no sequence: it is what a node without one is given below,
    // so a node table exported with those gaps reads back as it went out, rather than as a node
    // whose every distance is unknown (#180)
    for (const d of nodes) if (d.seq && !/[^-]/.test(d.seq)) d.seq = '';
    const subset = nodes.filter(d => d.seq);
    const align = get('align-sw');
    if (align) await chooseReference(subset);
    // Nodes without a sequence get only gaps, as long as the aligned
    // sequences (the reference) or, unaligned, the longest sequence
    let width = 0;
    if (align) width = app.session.data.reference.length;
    else for (const d of subset) if (d.seq.length > width) width = d.seq.length;
    const gapString = '-'.repeat(width);
    for (const d of nodes) if (!d.seq) d.seq = gapString;
    if (align){
      message('Aligning Sequences...');
      log.step = 'aligning the sequences';
      const fit = await MT.alignSequences(subset, app.session.data.reference, alignerScoring());
      reportLengths(MT.lengthWarnings(fit));
    } else {
      reportLengths(MT.lengthWarnings(null, subset.map(d => d.seq.length)));
    }
    // Nodes without a sequence hold only gaps; they are left out of the consensus
    log.step = 'computing the consensus sequence';
    MT.progress('Computing the consensus sequence');
    MT.session.setConsensus(await MT.computeConsensus(subset));
    await MT.computeConsensusDistances();
    subset.sort((a, b) => a['_diff'] - b['_diff']);
    if(get('ambiguity-resolution-strategy')){
      await MT.computeAmbiguityCounts();
    }
    const blank = MT.uninformativeSequences(subset, get('ambiguity-resolution-strategy'));
    if (blank.length) {
      const text = `${intl.count(blank.length)} sequence${blank.length === 1 ? ' has' : 's have'} fewer than ${MT.minUnambiguousFraction * 100}% unambiguous sites (for example "${blank[0]}"). With resolve ambiguity, ${blank.length === 1 ? 'it is' : 'they are'} close to every sequence and may join every cluster. Remove ${blank.length === 1 ? 'it' : 'them'} or choose another ambiguity strategy.`;
      message(' - ' + text);
      MT.toast.warning(text, 15);
    }
    message('Computing Links based on Genomic Proximity...');
    log.step = 'computing the links';
    MT.progress('Computing distances');
    const k = await MT.computeLinks(subset);
    // Every pair has a distance; the network shows those within the threshold
    const threshold = parseFloat(get('link-threshold'));
    let within = 0;
    app.session.data.graph.forEachValue(get('default-distance-metric'), v => { if (withinCut(v, thresholdCut(threshold))) within++; });
    message(` - Computed ${intl.count(k)} distances between sequences; ${intl.count(within)} links are within the link threshold (${threshold}).`);
    const also = MT.computedMetrics().slice(1);
    if (also.length) message(` - Also computed ${also.map(m => MT.distanceMetrics[m].label).join(', ')}, to filter links on in Settings.`);
    // (After the sequences', so that profiles of other nodes are kept as links beside them)
    await computeProfiles(ctx);
    await checkLinkCount({ app, MT, settings, message });
    log.step = 'drawing the network';
    MT.progress('Drawing the network');
    return MT.runHamsters();
  }

  return { load };
}
