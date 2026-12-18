// @ts-check
// Saving the session: the text a save writes, saving it to a file or in place, and the
// message when a save fails. Moved out of src/index.js (#614); installSessionSave puts
// the three functions on MT, as the page, WebMCP's save_session and the specs call them.
import { gzip } from './gzip.js';
import { canPickSave, pickSaveFile, writeHandle, mayWrite, rememberFile, fileOf } from './file-access.js';

/**
 * @param {any} MT
 * @param {any} env the page's `self`, which supplies the session
 * @returns {{ saveFailed: (error: any, compress: boolean) => void }} the failure message, which index.js shows when a save fails
 */
export function installSessionSave(MT, env) {
  /** @type {(id: string) => any} */
  const byId = id => document.getElementById(id);
  // The text a save writes, in one of the Save dialog's formats. It resolves to it: a large
  // added file's text is read again from its File (#502).
  MT.sessionText = async format => {
    if (format === "hivtrace") return MT.exportHIVTRACE();
    MT.syncLayout();
    return MT.sessionJSON();
  };

  // Saves data (by default the session in format) as name.format, or name.format.gz
  // when compress is on (the browser's own gzip, so nothing is loaded for it, #483). An
  // empty or hidden-file name, or a typed extension, is put right; with no name, the Save
  // dialog's file name is used. Resolves to the file's name. (WebMCP's save_session saves
  // through this too, and downloads.)
  // With pick, where the browser can (#493), the user chooses where it goes and it is written
  // there, and a session's file is remembered for File > Save (src/file-access.js); it
  // resolves to null if the user closes the picker. Elsewhere it downloads.
  /** @param {{ compress?: boolean, format?: string, pick?: boolean, name?: string, data?: any }} [options] */
  MT.saveSession = async ({ format = "microbetrace", name, compress = false, data, pick = false } = {}) => {
    // (The Save dialog is fetched the first time it opens, #663: before that there is no name in it)
    const field = byId("save-file-name");
    const file = MT.cleanFilename(name === undefined ? field && field.value : name, ["gz", "zip", "microbetrace", "hivtrace", "json"]);
    const fullName = file + "." + format + (compress ? ".gz" : "");
    const picking = pick && canPickSave(env);
    // (The picker first, while the click that asked for it still counts as the user's)
    const handle = picking ? await pickSaveFile(fullName) : null;
    if (picking && !handle) return null;
    const target = env.session;
    if (data === undefined) data = await MT.sessionText(format);
    const content = compress ? new Blob([/** @type {BlobPart} */ (await gzip(data))], { type: "application/gzip" }) : new Blob([data], { type: "application/json;charset=utf-8" });
    if (handle) {
      await writeHandle(handle, content);
      // (An HIV-TRACE file is an export: the session's own file stays the one File > Save writes)
      if (format === "microbetrace") rememberFile(target, handle);
      return handle.name;
    }
    MT.saveAs(content, fullName);
    return fullName;
  };

  // File > Save: writes the session over the file it was last saved to or opened from, with
  // no dialog (#493). Resolves to the file's name, or null when the session has no such file
  // (and the Save dialog is for it).
  MT.saveInPlace = async () => {
    const target = env.session, saved = fileOf(target);
    if (!saved) return null;
    // (Asked first, while the key or click still counts as the user's)
    if (!(await mayWrite(saved.handle))) throw Object.assign(new Error('MicrobeTrace Classic was not allowed to write to "' + saved.handle.name + '", so nothing was saved. Use File > Save As to choose a file.'), { forUser: true });
    const data = await MT.sessionText(saved.format);
    await writeHandle(saved.handle, saved.compress ? new Blob([/** @type {BlobPart} */ (await gzip(data))], { type: "application/gzip" }) : new Blob([data], { type: "application/json;charset=utf-8" }));
    return saved.handle.name;
  };

  const saveFailed = (error, compress) => {
    console.error(error);
    // (A session too large to save says so, and why, #414; so does a file that can't be read
    // again from the computer, #502, or written, #493)
    MT.toast.error(error && (error.tooLarge || error.forUser) ? error.message : compress ? "The file couldn't be compressed. Try again with \"Compress the file\" unticked." : "The file couldn't be saved.");
  };
  return { saveFailed };
}
