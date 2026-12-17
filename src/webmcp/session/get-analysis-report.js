// @ts-check
import { ctx } from '../context.js';
import { obj, str, bool } from '../schema.js';
import { quote } from './helpers.js';
import { buildReport } from '../../report.js';

// The analysis report (#453): what the Save dialog's "Analysis report" writes, as facts an
// agent can read, and the page itself to download
export default {
  name: 'get_analysis_report',
  title: 'Get the analysis report',
  description: 'Returns how the current network was produced, as the Save dialog\'s Analysis report gives it: the data files (name, kind, size in bytes, SHA-256 of the contents as read), the parameters (metric, ambiguity strategy, alignment, link threshold, pruning, cluster size, exclusions, timeline), the MicrobeTrace and bx-distance-models versions, counts (nodes, links, clusters, singletons, unplaced, undated) and the analysis log (each launch, session opened and parameter change, saved with the session). ' +
    'With download true it also downloads the report as <filename>.html, a self-contained page with figures of the views on screen. returnHTML true returns that page\'s text too (it can be large). For node values by file use get_provenance.',
  inputSchema: obj({
    download: bool('Download the report as an HTML file in the browser', false),
    filename: str('File name without extension (default: a default name from the app)'),
    returnHTML: bool('Return the report page\'s HTML text in the result', false)
  }),
  annotations: { consequentialHint: true },
  confirm: args => args.download ? 'Download the analysis report as a file' + (args.filename ? ' named ' + quote(args.filename) : '') + ' to this computer.' : null,
  execute: async (args) => {
    const MT = ctx.MT;
    const facts = await MT.reportFacts({ figures: !!(args.download || args.returnHTML) });
    const html = args.download || args.returnHTML ? buildReport(facts) : null;
    const { figures, ...rest } = facts;
    const result = Object.assign(rest, { figures: figures.map(f => f.title) });
    if (args.download) result.downloaded = await MT.saveReport({ name: args.filename, html });
    if (args.returnHTML) result.html = html;
    return result;
  }
};
