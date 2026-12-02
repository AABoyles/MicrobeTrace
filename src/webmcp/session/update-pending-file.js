// @ts-check
import { fail } from '../core.js';
import { obj, str } from '../schema.js';
import { FORMATS, filesView, fieldProps, fieldsFor, withoutUndefined, pending } from './helpers.js';

export default {
  name: 'update_pending_file',
  title: 'Change how a pending file is read',
  description: 'Changes a pending file\'s sheet (for a workbook with several: list_pending_files gives its sheets; choosing one reads the file again from it, re-guessing the format and columns), format (link/node/matrix/fasta/newick) and/or its column choices. Changing the format re-guesses the columns, then any columns you give are applied. Columns are checked against the file\'s headers (an error lists them). Returns the pending files.',
  inputSchema: obj(Object.assign({
    name: str('The pending file\'s name'),
    sheet: str('An Excel workbook\'s sheet to read (by name)'),
    format: { type: 'string', enum: FORMATS, description: 'How to read the file' }
  }, fieldProps), ['name']),
  execute: async (args) => {
    const view = await filesView();
    let file = view.list().find(f => f.name === self.MT.escape(args.name));
    if (!file) fail('No pending file is named ' + args.name + '. Pending: ' + JSON.stringify(view.list().map(f => f.name)));
    // Another sheet is another table, so its columns are known only once it is read (#307)
    if (args.sheet !== undefined && args.sheet !== file.sheet) {
      if (!file.sheets.includes(args.sheet)) fail('No sheet ' + JSON.stringify(args.sheet) + ' to choose. Sheets: ' + JSON.stringify(file.sheets));
      file = view.update(file.name, { sheet: args.sheet });
    }
    const format = args.format || file.format;
    const fields = fieldsFor(args, format, file.headers);
    view.update(file.name, Object.assign({ format: args.format }, withoutUndefined(fields)));
    return Object.assign({ updated: view.list().find(f => f.name === file.name) }, pending(view));
  }
};
