// @ts-check
import { ctx } from '../context.js';
import { fail } from '../core.js';
import { obj, bool } from '../schema.js';
import { timeoutSchema, dataLoaded, filesView, loading, summary, pending } from './helpers.js';

export default {
  name: 'generate_sequences',
  title: 'Generate random sequences',
  description: 'Adds randomly generated sequences that evolve from one another (as the Files view\'s Generate button does): the sequences as FASTA in generatedSequences.fasta, or in generatedSequences-1.fasta, -2 and so on when there are too many for one file, and a node list, generatedNodes.csv, naming each one\'s true parent and generation (replacing those generated before). Useful for trying MicrobeTrace without data. Link distances are then computed from the sequences at launch; hundreds of thousands take minutes. ' +
    'demographics, places and dates add columns to generatedNodes.csv, made-up data about each case that follows the genealogy (cases mostly live where the case that infected them does, and are exposed after them); each defaults to the Files view\'s checkbox. ' +
    'With launch true, launches immediately and returns the network summary; otherwise returns the pending files.',
  inputSchema: obj({
    count: { type: 'integer', minimum: 1, maximum: ctx.MT.maxGeneratedSequences, default: 100, description: 'How many sequences to generate (at most ' + ctx.MT.maxGeneratedSequences.toLocaleString('en-US') + ', as the Generate button)' },
    demographics: { type: 'boolean', description: 'Also make up age, sex, gender, race/ethnicity, region, transmission category and care' },
    places: { type: 'boolean', description: 'Also make up a city, state, latitude and longitude, mostly that of the case that infected them' },
    dates: { type: 'boolean', description: 'Also make up the dates risk began, of exposure (after the case that infected them), interview, treatment and risk ending' },
    launch: bool('Launch right after adding', false),
    timeoutMs: timeoutSchema(300000)
  }),
  annotations: { consequentialHint: true },
  confirm: args => args.launch && dataLoaded() ? 'Generate random sequences and launch them, replacing the network loaded now.' : null,
  execute: async (args) => {
    const view = await filesView();
    try {
      const data = Object.fromEntries(['demographics', 'places', 'dates'].filter(k => typeof args[k] === 'boolean').map(k => [k, args[k]]));
      await view.generate(args.count == null ? 100 : args.count, data);
    } catch (e) {
      fail(e.message);
    }
    if (!args.launch) return pending(view);
    const problems = view.problems();
    if (problems.length) fail('Fix these files before launching: ' + problems.map(p => p.name + ': ' + p.problem).join(' | '));
    await loading(() => view.launch(), args.timeoutMs || 300000);
    return summary();
  }
};
