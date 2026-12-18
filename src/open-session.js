// @ts-check
// Opening session files: File > Open (through the browser's file picker where it has one,
// #493), the file input, and files the installed app is given from the desktop. A session
// replaces the current one once the user agrees. Moved out of src/index.js (#614).
import { zipProblem } from './zip-limits.js';
import { isGzipFile, readGzipSession } from './session-file.js';
import { canPickOpen, pickOpenFile, rememberFile } from './file-access.js';

/**
 * @param {any} MT
 * @param {any} env the page's `self`, which supplies the session and the launch queue
 */
export function installOpenSession(MT, env) {
  /** @type {(id: string) => any} */
  const byId = id => document.getElementById(id);
  const on = (id, type, fn) => byId(id).addEventListener(type, fn);

  // File > Open: a button (it can take focus) that opens the browser's file picker, which
  // gives the file to save to again (#493), or else the file input's
  on("open-button", "click", () => {
    if (!canPickOpen(env)) return byId("open-tab").click();
    pickOpenFile().then(picked => { if (picked) openSessionFile(picked.file, picked.handle); }, error => {
      console.error(error);
      MT.toast.error("The file couldn't be opened: " + (error && error.message ? error.message : error));
    });
  });
  on("open-tab", "change", e => {
    const [file] = e.target.files;
    // (So choosing the same file again, after cancelling, is a change)
    e.target.value = "";
    if (file) openSessionFile(file);
  });

  // Opens a session file (from File > Open, or the desktop), replacing the current session
  // once the user agrees. `handle`, when the browser gave one, is remembered as the file
  // File > Save writes to, if it held a MicrobeTrace session that opened (#493).
  function openSessionFile(file, handle = null) {
    const extension = file.name.split(".").pop().toLowerCase();
    // The opened session is a new session object; the file is remembered for it
    const opened = (text, inner) => {
      const before = env.session;
      MT.processJSON(text, inner);
      if (handle && inner === "microbetrace" && env.session !== before) rememberFile(env.session, handle);
    };
    MT.confirmReplace(async () => {
      // A gzip (File > Save's compressed file) is told by its first bytes, not its name (#483)
      if (await isGzipFile(file).catch(() => false)) {
        return readGzipSession(file).then(({ text, extension: inner }) => opened(text, inner), error => {
          // (A refusal with a reason, not a fault: it is told to the user and warned about)
          console.warn(error);
          MT.toast.error(error.message);
        });
      }
      if (extension === "zip") {
        // Read with the browser's own deflate, without the spreadsheet bundle (#564)
        const cannot = error => {
          console.warn(error);
          MT.toast.error('"' + file.name + '" could not be opened: ' + (error && error.forUser ? error.message : 'it is not a readable zip file') + '.');
        };
        import("./zip.js").then(({ readZip }) => readZip(file)).then(({ entries: all }) => {
          const entries = all.filter(entry => !entry.dir && /\.(microbetrace|hivtrace|json)$/i.test(entry.name));
          const tooBig = zipProblem(file.name, entries);
          if (tooBig) return MT.toast.error(tooBig);
          if (!entries.length) return MT.toast.error('"' + file.name + '" has no MicrobeTrace session in it. Open a .zip made by File > Save, or open the .microbetrace file itself.');
          entries.forEach(entry => entry.text().then(text => MT.processJSON(text, entry.name.split(".").pop().toLowerCase()), cannot));
        }, cannot);
      } else {
        file.text().then(text => opened(text, extension));
      }
    });
  }

  // Files opened from the desktop with the installed app (manifest.json's file_handlers, #493):
  // a session opens as File > Open opens it (and is saved back to its file), and data files
  // are added to the Files view, as if dropped there.
  if ("launchQueue" in env && /** @type {any} */ (env).launchQueue && typeof /** @type {any} */ (env).launchQueue.setConsumer === "function") {
    /** @type {any} */ (env).launchQueue.setConsumer(async params => {
      const handles = Array.from(params && params.files || []).filter(h => h && h.kind === "file");
      if (!handles.length) return;
      try {
        const files = await Promise.all(handles.map(h => h.getFile()));
        const isSession = f => /\.(microbetrace|hivtrace|zip)$|\.(microbetrace|hivtrace)\.gz$/i.test(f.name);
        if (files.length === 1 && isSession(files[0])) return openSessionFile(files[0], handles[0]);
        MT.launchView("files");
        // (The Files view sets MT.filesView once it has opened)
        for (let i = 0; i < 100 && !MT.filesView; i++) await new Promise(resolve => setTimeout(resolve, 100));
        if (!MT.filesView) throw new Error("the Files view did not open");
        MT.filesView.addFiles(files);
      } catch (error) {
        console.error(error);
        MT.toast.error("The files couldn't be opened: " + (error && error.message ? error.message : error));
      }
    });
  }
}
