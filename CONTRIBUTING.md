# Contributing to MicrobeTrace
Thank you for contributing to MicrobeTrace! If you have any
questions or doubts, don't be afraid to send them our way. We appreciate all
contributions, and we are looking forward to fostering an open, transparent, and
collaborative environment.

## Requesting Changes
Our pull request/merging process is designed to give the maintainers
and other contributors an opportunity to consider and discuss any suggested
changes. All users are expected to abide by it.

## Open an issue in the repository
If you don't have specific language to submit but would like to suggest a change
or have something addressed, you can [open an issue in this repository](http://github.com/aaboyles/MicrobeTrace/issues).
Team members will respond to the issue as soon as possible.

## Submit a pull request
If you would like to contribute code, please read [AGENTS.md](AGENTS.md) for how
the code is laid out and written, then submit a pull request to `master`. Before
you open it, run these checks:
* `npm test`: the unit tests.
* `npm run lint`: ESLint, with no errors and no warnings.
* `npm run typecheck`: tsc over every file marked `// @ts-check` (all of them, #433), with three configs:
  `tsconfig.json` (the page and workers), `tsconfig.node.json` (scripts and the server) and
  `tsconfig.sw.json` (the service worker).
* The end-to-end specs for what you changed, with `npm run test:e2e -- test/e2e/NAME.spec.js`.
  Behaviour changes need tests: unit tests for logic that runs in Node, and an
  E2E spec for the UI. A new spec gets a row in [test/e2e/README.md](test/e2e/README.md).

Give each commit a subject in the imperative that says what changed for users,
ending with the issue it fixes or refers to, such as `(Fixes #252)`. The body
says why.

## Questions
MicrobeTrace began at the US Centers for Disease Control and Prevention (CDC) but this copy is
maintained independently, and CDC does not operate or endorse it. For questions not answered by
this repository, [open an issue](https://github.com/AABoyles/MicrobeTrace/issues). Report security
problems as described in [SECURITY.md](SECURITY.md).

## Dialog conventions

Two kinds of dialog, and no others. Both are a `<dialog class="modal fade">` holding
Bootstrap's `.modal-dialog` markup, opened and closed by `src/dialogs.js` (#490): a
`data-bs-toggle="modal"` button with `data-bs-target` opens one, `data-bs-dismiss="modal"`
closes it, and code calls `MT.showModal(id)`, `MT.hideModal(id)` or `MT.dialog(element)`
and listens for `dialog-show`, `dialog-shown`, `dialog-hide` and `dialog-hidden`.

- Settings dialogs (Settings, Sequence Settings) apply changes live. They are
  non-blocking (`data-nonmodal`: opened with `show()`, so the page stays in use; draggable),
  say "Changes apply immediately." and have one primary "Close" button.
- Action dialogs (Save, Stash, Recall, exports, the exit and replace prompts) are
  modal (`showModal()`: the browser dims the page with `::backdrop`, makes the rest of it
  inert and keeps the focus inside; a view's export dialogs, which live inside the view, do
  the same). Escape or a click on the dimmed page cancels. The primary action is the
  rightmost button, with Cancel
  beside it on its left. A destructive primary action is `btn-danger`; a
  destructive side action (Recall's Delete) is `btn-outline-danger` on the far left
  (`me-auto`). Every input has a visible label, not only a placeholder.

Closing a dialog gives the focus back to what opened it. Menus are `data-bs-toggle="dropdown"`
buttons with a `.dropdown-menu` beside them, which `src/dialogs.js` opens as popovers.

Bootstrap's JavaScript is gone (#490): the `data-bs-*` attributes above are not Bootstrap's code
reading them, they are the app's own dialogs and menus (`src/dialogs.js`) reading the attribute
names Bootstrap used, so the markup and the views keep the same vocabulary.

## License
This project is licensed under the [Apache License, Version 2.0](LICENSE).
Unless you explicitly state otherwise, any contribution you intentionally submit
for inclusion in this project is licensed under Apache-2.0, without any
additional terms or conditions, as described in section 5 of the license. By
submitting a pull request you agree to these terms.
