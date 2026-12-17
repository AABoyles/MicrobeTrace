// @ts-check
// The Files view's parsers (#614), moved out of components/files.js unchanged: each kind of file is
// read with its format module (src/formats) and merged into the session, with the log lines and
// failures that go with it. The load pipeline in the view calls parseFile for each file and
// computeProfiles once the files are in. What they need from the view comes in once, here.

import * as intl from '../../src/format.js';
import { thresholdCut, withinCut } from '../../src/threshold.js';
import { formatByName as formatDescriptor, isComposite } from '../../src/formats/index.js';
import { isSheet, loadModule, renamedNote } from '../../src/formats/shared.js';
import { asFasta, asMatrixCsv } from '../../src/formats/phylip.js';
import { sourceFor } from '../../src/file-source.js';

/**
 * @param {object} env
 * @param {any} env.app the view's ctx, whose session and temp are read when used
 * @param {any} env.MT
 * @param {any} env.settings
 * @param {any} env.log the loading log (load-log.js)
 */
export function createParsers({ app, MT, settings, log }) {
  const { shownName, message, fail, reportDistances } = log;
  const get = key => settings.get(key);
  // The format modules' shapes differ (some load a reader, some convert to text), so a format is
  // treated as dynamic here (#433).
  /** @param {string} name @returns {any} */
  const formatByName = name => formatDescriptor(name);

  // Files are read in the order their kinds need (LOAD_ORDER in src/formats/index.js: newick,
  // matrix, link, node, fasta, then MEGA files), but where they disagree about a node, the
  // values of the file nearest the top of the list win

  // ctx is what the files of one load share: whether to check for repeats, what
  // was merged, dropped or overwritten without a word (#219), the IDs from node
  // and sequence files (taken) and from files of links (linked), and idOf.
  async function parseFile(file, ctx) {
    const start = Date.now();
    const origin = [file.name];
    const source = MT.session.addSource(file.name, app.session.files.indexOf(file));

    // An empty file is said to be, not loaded as nothing (#222)
    const contents = file.contents;
    if (contents == null || (typeof contents === 'string' ? contents.trim() === '' : contents.byteLength === 0)) {
      fail(file, (formatByName(file.format) || {}).label || 'a network file', 'the file is empty');
      return false;
    }

    if (file.format === 'mega') {
      // A MEGA file holds sequences or a distance matrix, which the FASTA and matrix paths
      // read once it is turned into their text (#303)
      // (The reader loads now, not with the page (Refs #421))
      let mega, parsed;
      try {
        mega = await formatByName('mega').load();
        parsed = mega.parse(contents);
      } catch (error) {
        fail(file, formatByName('mega').label, error);
        return false;
      }
      if (parsed.problem) {
        fail(file, mega.label, parsed.problem);
        return false;
      }
      if (parsed.kind === 'matrix') return parseMatrixFile(Object.assign({}, file, { contents: parsed.csv, format: 'matrix', extension: 'csv', delimiter: ',' }), ctx, origin, source);
      return parseFastaFile(Object.assign({}, file, { contents: mega.toFasta(parsed.sequences), format: 'fasta' }), ctx, origin, source, start);
    }
    if (file.format === 'fasta') return parseFastaFile(file, ctx, origin, source, start);
    if (file.format === 'link') return parseLinkFile(file, ctx, origin, source, start);
    if (file.format === 'node') return parseNodeFile(file, ctx, origin, source, start);
    if (file.format === 'matrix') return parseMatrixFile(file, ctx, origin, source);
    if (file.format === 'profile') return parseProfileFile(file, ctx, origin, source, start);
    if (isComposite(file.format)) return parseCompositeFile(file, ctx, origin, source, start);
    return parseNewickFile(file, ctx, origin, source, start);
  }

  // A file of a composite format holds several kinds of data (see src/formats/index.js): its
  // format reads it into parts, and each part is merged as a file of its kind would be, in the
  // load order. Every part is merged under the file's own source, so the file's place in the
  // list ranks all the values it gives (#308, #309, #310, #316).
  async function parseCompositeFile(file, ctx, origin, source, start) {
    const format = formatByName(file.format);
    message(`Parsing ${shownName(file)} as ${format.label}...`);
    let parts;
    try {
      const metric = get('default-distance-metric');
      // `run` lets a format do its parsing in a worker (VCF does, #306)
      // (A worker is sent the File the text was read from, while it is still the whole text (#482))
      const run = (script, text) => MT.runWorker(script, sourceFor(file, text), { name: 'The ' + format.label + ' parser' });
      // (readParts and the format's reader load now, not with the page (Refs #421))
      const { readParts } = await loadModule(import('../../src/formats/composite.js'));
      parts = readParts(await format.parse(file.contents, { origin, metric, fileName: shownName(file), run, tree: file.tree }));
      // A format can suggest the distance metric that suits what it gives, if the user has not chosen one
      if (format.suggestedMetric && metric === 'tn93' && parts.sequences) {
        settings.set('default-distance-metric', format.suggestedMetric);
        message(` - ${shownName(file)}: distance metric set to ${format.suggestedMetric.toUpperCase()}, which suits ${format.label} files; change it in the settings if you prefer another.`);
      }
    } catch (error) {
      fail(file, format.label, error);
      return false;
    }
    parts.warnings.forEach(text => {
      message(` - ${shownName(file)}: ${text}`);
      MT.toast.warning(`${shownName(file)}: ${text}`);
    });
    // (The sequences are aligned and compared after the load, as a FASTA file's are)
    if (parts.sequences && parts.sequences.length || parts.nodes && parts.nodes.seq) app.session.meta.anySequences = true;
    // The parts as files of their kinds: text for the tree and matrix, rows for the others
    const as = changes => Object.assign({}, file, { extension: 'csv', delimiter: ',' }, changes);
    for (const kind of parts.kinds) {
      let done;
      if (kind === 'newick') done = await parseNewickFile(as({ contents: parts.tree, format: 'newick' }), ctx, origin, source, start);
      else if (kind === 'matrix') done = await parseMatrixFile(as({ contents: parts.matrix, format: 'matrix' }), ctx, origin, source);
      else if (kind === 'link') {
        done = await parseLinkFile(as({ format: 'link', field1: 'source', field2: 'target', field3: parts.links.distance ? 'distance' : 'None' }), ctx, origin, source, start, parts.links.rows);
      } else if (kind === 'node') {
        done = await parseNodeFile(as({ format: 'node', field1: '_id', field2: parts.nodes.seq ? 'seq' : 'None' }), ctx, origin, source, start, parts.nodes.rows);
      } else if (kind === 'profile') {
        done = mergeProfiles(file, ctx, origin, source, start, { loci: parts.profiles.loci, profiles: parts.profiles.rows });
      } else done = await parseFastaFile(file, ctx, origin, source, start, parts.sequences);
      if (!done) return false;
    }
    return true;
  }

  // An allele profile table (#305): read in a worker (a spreadsheet on the page), each row a
  // node, and its calls kept for the distances, computed once every file is read
  async function parseProfileFile(file, ctx, origin, source, start) {
    message(`Parsing ${shownName(file)} as Allele Profiles...`);
    const profileFormat = formatByName('profile');
    let parsed;
    try {
      parsed = isSheet(file.extension) ?
        await profileFormat.parse(file.contents, { field1: file.field1, origin, sheet: true, sheetName: file.sheet }) :
        await MT.runWorker('workers/parse-profiles.js', { text: sourceFor(file), delimiter: file.delimiter, idColumn: file.field1 }, { name: 'The allele profile parser' });
    } catch (error) {
      fail(file, profileFormat.label, error);
      return false;
    }
    if (!parsed.loci.length) {
      fail(file, profileFormat.label, 'no column holds allele calls');
      return false;
    }
    return mergeProfiles(file, ctx, origin, source, start, parsed);
  }

  // Merges allele profiles, { loci, profiles: [{ id, calls }], nodes?, fields? }, as nodes (with
  // their metadata, or else bare) and keeps the calls for the distances (#305). A composite
  // format's profiles part comes here too (see src/formats/index.js).
  function mergeProfiles(file, ctx, origin, source, start, parsed) {
    let nodes = parsed.nodes, fields = parsed.fields;
    if (!nodes) {
      // (idOf counts the blank and repeated IDs)
      const seen = new Set();
      nodes = [];
      parsed.profiles.forEach(p => {
        const id = ctx.idOf(p.id, seen);
        if (id !== null) nodes.push({ _id: id, origin });
      });
      fields = [];
      seen.forEach(id => ctx.taken.add(id));
    } else {
      nodes.forEach(node => { node.origin = origin; });
      tallyIds(ctx, parsed);
    }
    MT.session.addNodeField(...fields);
    const added = MT.session.addNodes(nodes, source);
    ctx.profiles.push({ loci: parsed.loci, profiles: parsed.profiles });
    MT.time('Allele Profile Parse', start);
    message(` - Parsed ${added} New, ${nodes.length} Total Nodes from ${intl.count(parsed.profiles.length)} allele profiles over ${intl.count(parsed.loci.length)} loci.`);
    return true;
  }

  // The links between the loaded allele profiles (#305). Several files' profiles are compared
  // over every locus any of them names; where two give the same isolate, the first read wins.
  async function computeProfiles(ctx) {
    if (!ctx.profiles.length) return;
    const loci = [], at = new Map();
    ctx.profiles.forEach(p => p.loci.forEach(name => { if (!at.has(name)) { at.set(name, loci.length); loci.push(name); } }));
    const rows = [], seen = new Set();
    ctx.profiles.forEach(p => {
      const columns = p.loci.map(name => at.get(name));
      p.profiles.forEach(({ id, calls }) => {
        const key = MT.cleanID(id);
        if (key === '' || seen.has(key)) return;
        seen.add(key);
        const aligned = new Array(loci.length).fill('');
        columns.forEach((c, k) => { aligned[c] = calls[k]; });
        rows.push({ id: key, calls: aligned });
      });
    });
    message('Comparing Allele Profiles...');
    log.step = 'comparing the allele profiles';
    const { encodeProfiles } = await loadModule(import('../../src/alleles.js'));
    const profile = encodeProfiles(rows, loci.length);
    const ids = rows.map(r => r.id);
    const k = await MT.computeProfileLinks(ids, profile);
    const metric = MT.metricsFrom('profiles')[0], threshold = parseFloat(get('link-threshold'));
    let within = 0;
    if (metric === get('link-sort-variable')) app.session.data.graph.forEachValue(metric, v => { if (withinCut(v, thresholdCut(threshold))) within++; });
    message(` - Compared ${intl.count(rows.length)} allele profiles over ${intl.count(loci.length)} loci: ${intl.count(k)} distances` +
      (metric === get('link-sort-variable') ? `; ${intl.count(within)} links are within the link threshold (${threshold}).` : '.'));
  }

  // The parsers below read a file with its format module (src/formats), which gives
  // plain data, and merge what it gives into the session: the side effects, and the
  // messages, are here (#337).

  // A file's repeated and blank IDs are counted for the report, and the IDs it gave
  // are those the links are checked against (#219)
  function tallyIds(ctx, parsed) {
    ctx.report.duplicates += parsed.duplicates;
    ctx.report.blanks += parsed.blanks;
    parsed.ids.forEach(id => ctx.taken.add(id));
  }

  // `records` are the sequences when a composite file's format has read them already
  async function parseFastaFile(file, ctx, origin, source, start, records) {
    if (!records) message(`Parsing ${shownName(file)} as FASTA...`);
    let newNodes = 0;
    try {
      // The sequences are read in a worker; what to make of them is the format's
      // (A PHYLIP alignment is turned into FASTA text first (#304))
      const text = typeof file.contents === 'string' ? asFasta(file.contents) : file.contents;
      // (The worker reads the File the text came from, unless it was PHYLIP (#482))
      const sequences = records || await MT.parseFASTA(sourceFor(file, text));
      const parsed = formatByName('fasta').parse(text, { sequences, origin });
      if (parsed.problem) {
        fail(file, 'FASTA', parsed.problem);
        return false;
      }
      MT.session.addNodeField(...parsed.fields);
      newNodes += MT.session.addNodes(parsed.nodes, source);
      tallyIds(ctx, parsed);
      MT.time('FASTA Merge', start);
      message(` - Parsed ${newNodes} New, ${parsed.total} Total Nodes from ${records ? 'its sequences' : 'FASTA'}.`);
      return true;
    } catch (error) {
      fail(file, 'FASTA', error);
      return false;
    }
  }

  // Says which of a file's columns were renamed because MicrobeTrace has fields of their names
  // (#581): in the log, and in a toast, since the columns are not where the file put them
  function reportRenamed(file, renamed) {
    if (!renamed || !renamed.length) return;
    const text = `${shownName(file)}: ${renamedNote(renamed)}`;
    message(' - ' + text);
    MT.toast.warning(text);
  }

  // `rows` are the links when a composite file's format has read them already
  async function parseLinkFile(file, ctx, origin, source, start, rows) {
    if (!rows) message(`Parsing ${shownName(file)} as Link List...`);
    const metric = get('default-distance-metric');
    MT.session.addLinkField(metric);
    const sheet = file.extension === 'xls' || file.extension === 'xlsx';
    const options = { field1: file.field1, field2: file.field2, field3: file.field3, metric, origin, delimiter: file.delimiter, sheet, sheetName: file.sheet };
    const linkFormat = formatByName('link');

    const mergeLinks = parsed => {
      let l = 0;
      MT.session.addLinkField(...parsed.fields);
      ctx.report.blanks += parsed.blanks;
      parsed.links.forEach(link => {
        const { source, target } = link;
        const added = MT.session.addLink(link, ctx.check);
        l += added;
        if (!added) ctx.report[source === target ? 'selfLinks' : 'repeatedLinks']++;
        ctx.linked.add(source).add(target);
      });
      return l;
    };
    const mergeNodes = parsed => MT.session.addNodes(parsed.nodes, source);

    if (sheet || rows) {
      const parsed = linkFormat.parse(file.contents, rows ? Object.assign(options, { rows }) : options);
      const what = rows ? 'its links' : 'Link Excel Table';
      const l = mergeLinks(parsed);
      message(` - Parsed ${l} New, ${parsed.total} Total Links from ${what}.`);
      reportRenamed(file, parsed.renamed);
      reportDistances(file, parsed.noColumn, parsed.missing, parsed.bad, parsed.badExample);
      const n = mergeNodes(parsed);
      MT.time(rows ? 'Link Parse' : 'Link Excel Parse', start);
      message(` - Parsed ${n} New, ${parsed.nodes.length} Total Nodes from ${what}.`);
      return true;
    }

    try {
      // The text is parsed in a worker, so a large list does not freeze the page
      // (It is sent the File the text was read from, which costs the page nothing (#482))
      const results = await MT.runWorker('workers/parse-links.js', { text: sourceFor(file), delimiter: file.delimiter, field1: file.field1, field2: file.field2 }, { name: 'The link list parser' });
      const parsed = linkFormat.parse(file.contents, Object.assign(options, { rows: results.rows, fields: results.fields }));
      const l = mergeLinks(parsed);
      message(` - Parsed ${l} New, ${parsed.total} Total Links from Link CSV.`);
      reportRenamed(file, parsed.renamed);
      reportDistances(file, parsed.noColumn, parsed.missing, parsed.bad, parsed.badExample);
      const newNodes = mergeNodes(parsed);
      MT.time('Link CSV Parse', start);
      message(` - Parsed ${newNodes} New, ${parsed.nodes.length} Total Nodes from Link CSV.`);
      return true;
    } catch (error) {
      fail(file, 'a link list', error);
      return false;
    }
  }

  // `rows` are the nodes when a composite file's format has read them already
  async function parseNodeFile(file, ctx, origin, source, start, rows) {
    if (!rows) message(`Parsing ${shownName(file)} as Node List...`);
    const sheet = file.extension === 'xls' || file.extension === 'xlsx';
    const parsed = formatByName('node').parse(file.contents, { field1: file.field1, field2: file.field2, delimiter: file.delimiter, origin, sheet, sheetName: file.sheet, rows });
    // A CSV used to be read through a promise, so the other files' parsers got to
    // start before this one went on; their messages stay in the order of the list
    if (!sheet && !rows) await null;
    let m = 0;
    // (The columns chosen as the ID and sequence are not among the fields)
    MT.session.addNodeField(...parsed.fields);
    m += MT.session.addNodes(parsed.nodes, source);
    tallyIds(ctx, parsed);
    MT.time(sheet ? 'Node Excel Parse' : 'Node CSV Parse', start);
    message(` - Parsed ${m} New, ${parsed.total} Total Nodes from ${rows ? 'its nodes' : 'Node ' + (sheet ? 'Excel Table' : 'CSV')}.`);
    reportRenamed(file, parsed.renamed);
    return true;
  }

  async function parseMatrixFile(file, ctx, origin, source) {
    message(`Parsing ${shownName(file)} as Distance Matrix...`);

    // Excel sheets are read as CSV text by the same parser as CSV files, which
    // finds the shape (square, or either triangle) from the first row
    let matrixFile = file, nodeOrigin;
    if (file.extension === 'xls' || file.extension === 'xlsx') {
      try {
        matrixFile = Object.assign({}, file, { contents: formatByName('matrix').toText(file.contents, file.sheet) });
        nodeOrigin = origin;
      } catch (error) {
        fail(file, 'a distance matrix', error);
        return false;
      }
    }
    // A PHYLIP matrix is turned into the CSV text the parser reads (#304)
    if (typeof file.contents === 'string') {
      try {
        const csv = asMatrixCsv(file.contents);
        if (csv !== file.contents) matrixFile = Object.assign({}, file, { contents: csv });
      } catch (error) {
        fail(file, 'a PHYLIP distance matrix', error);
        return false;
      }
    }
    let o;
    try {
      o = await MT.parseCSVMatrix(matrixFile, source, nodeOrigin);
    } catch (error) { // (only the parse is caught: a throw below fails the whole load)
      fail(file, 'a distance matrix', error);
      return false;
    }
    o.ids.forEach(id => ctx.linked.add(MT.cleanID(id)));
    message(` - Parsed ${o.nn} New, ${o.tn} Total Nodes from Distance Matrix.`);
    message(` - Parsed ${o.nl} New, ${o.tl} Total Links from Distance Matrix.`);
    if (o.unparseable) {
      const text = `${shownName(file)}: ${intl.count(o.unparseable)} matrix cell${o.unparseable === 1 ? ' is' : 's are'} not numbers (for example "${o.example}") and ${o.unparseable === 1 ? 'was' : 'were'} skipped.`;
      message(' - ' + text);
      MT.toast.warning(text);
    }
    if (o.asymmetric) {
      const x = o.asymmetricExample;
      const text = `${shownName(file)}: ${intl.count(o.asymmetric)} pair${o.asymmetric === 1 ? ' is' : 's are'} given two different distances, one for each direction (for example "${x.source}" and "${x.target}": ${x.first} and ${x.second}). The smaller distance was used.`;
      message(' - ' + text);
      MT.toast.warning(text);
    }
    return true;
  }

  // (A tree is parsed in place, so this is async only to match the others)
  async function parseNewickFile(file, ctx, origin, source, start) {
    const metric = get('default-distance-metric');
    MT.session.addLinkField(metric);
    let newLinks = 0;
    let newNodes = 0;
    await MT.loadLibrary('tree'); // patristic, which parsing a Newick tree needs, comes with it (#324)
    let parsed;
    try {
      parsed = formatByName('newick').parse(file.contents, { origin, metric });
    } catch (error) {
      fail(file, 'a Newick tree', error);
      return false;
    }
    parsed.warnings.forEach(text => {
      message(` - ${shownName(file)}: ${text}`);
      MT.toast.warning(`${shownName(file)}: ${text}`);
    });
    app.temp.tree = parsed.tree;
    // Each node is added before its links, as the pairs are met
    parsed.nodes.forEach((node, i) => {
      // The node's provenance is the tree file, not its label: a label there made
      // a tree loaded with a FASTA fail on their shared IDs
      newNodes += MT.session.addNode(node, ctx.check, source);
      for (const link of parsed.linksOf(i)) newLinks += MT.session.addLink(link, ctx.check);
    });
    MT.time('Newick Tree Parse', start);
    message(` - Parsed ${newNodes} New, ${parsed.labels.length} Total Nodes from Newick Tree.`);
    message(` - Parsed ${newLinks} New, ${parsed.linkCount} Total Links from Newick Tree.`);
    parsed.labels.forEach(id => ctx.linked.add(MT.cleanID(id)));
    return true;
  }

  return { parseFile, computeProfiles };
}
