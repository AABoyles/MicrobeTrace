// @ts-check
// The Files view's generated sequences (#614), moved out of components/files.js unchanged: the
// count check, the checkboxes' data and the worker that makes the files, shared by the
// Generate button and the generate_sequences tool. The view passes in its ctx (whose session is
// read when used), MT, the settings and the Generate button.

import * as intl from '../../src/format.js';

/**
 * @param {object} env
 * @param {any} env.app
 * @param {any} env.MT
 * @param {any} env.settings
 * @param {HTMLButtonElement} env.generateButton
 */
export function createGenerator({ app, MT, settings, generateButton }) {
  const get = key => settings.get(key);

  // Generated sequences go in FASTA files of up to about 200 million characters
  // each: one file of hundreds of thousands of sequences is longer than the
  // longest string a browser can hold (#301)
  // (Both the Generate button and the generate_sequences tool.) A count that
  // isn't a whole number from 1 to MT.maxGeneratedSequences is refused
  const generateCountError = count => Number.isInteger(count) && count >= 1 && count <= MT.maxGeneratedSequences ? null :
    `Generate makes from 1 to ${intl.count(MT.maxGeneratedSequences)} sequences. Enter a whole number in that range.`;
  // (The names before #549 too, so generating again replaces what an older session generated)
  const isGenerated = name => /^generated(Sequences(-\d+)?\.fasta|(Nodes(-\d+)?|Data)\.csv)$/.test(name);
  // What Generate makes up to go with the sequences, as its checkboxes say (#513)
  const generatedData = () => ({ demographics: !!get('generate-demographics'), places: !!get('generate-places'), dates: !!get('generate-dates') });
  // Resolves [{name, blob}]: the generated sequences as FASTA, then their node list as CSV (#549).
  // They are made in a worker (#473), and the Generate button shows how far it
  // has got and can't be pressed again until they are done.
  const generatedFiles = async (count, data = generatedData()) => {
    generateButton.disabled = true;
    generateButton.setAttribute('aria-busy', 'true');
    const progress = fraction => { generateButton.textContent = `Generating (${Math.round(100 * fraction)}%)`; };
    progress(0);
    try {
      return await MT.generateSeqs('gen-' + app.session.meta.readyTime + '-', count, { onProgress: progress, data });
    } finally {
      generateButton.disabled = false;
      generateButton.removeAttribute('aria-busy');
      generateButton.textContent = 'Sequences';
    }
  };

  return { generateCountError, isGenerated, generatedData, generatedFiles };
}
