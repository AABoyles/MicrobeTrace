// @ts-check
// Who reloads when a new version takes over (#438). Accepting the update in one
// tab makes the new worker take control of every tab, but only the tab that
// asked should reload; the others (which may hold unsaved work) get a notice.
// Returns "reload", "notify" or "ignore".
export function onControllerChange({ hadController, reloading, requestedHere }) {
  if (reloading || !hadController) return 'ignore';
  return requestedHere ? 'reload' : 'notify';
}
