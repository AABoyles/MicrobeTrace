# Security Tests

## Running the tests

The automated check (this is what CI runs, as part of `npm run test:e2e`):

```sh
npx playwright test test/e2e/injection.spec.js
```

It starts its own server (on a port taken from the checkout's path; set `E2E_PORT` to change it), so
nothing needs to be running first.

## What is here

This directory contains a single script (pwn.js) which alerts the user that
their box has been pwned.

It also contains a variety of files which attempt XSS attacks by injecting
script tags through the various sources of input to the DOM.

To compensate for these, MicrobeTrace scrubs all inputs of anything matching a
set of dumb regexes that browsers will interpret as tags. Accordingly, any files
which contain tag-like syntax (e.g. a CSV with a field populated by HTML or XML
values) will not be loaded completely and correctly.
THIS IS A FEATURE, NOT A BUG.

Script tags inserted through `innerHTML` never run, so those files only catch
leaks into markup that is parsed some other way. `sessionInjection.microbetrace`
(a session, via File > Open) and `hivtraceInjection.json` (HIV-TRACE output)
use `<img src=x onerror=...>`, which does run through `innerHTML`, in field
names, values, node IDs and (in the session) a color. Unlike CSV and Excel
files, sessions and HIV-TRACE/GHOST output aren't escaped as they load, so
every place their names and values are shown has to treat them as text (#204).
Since #218 no loader escapes what it reads: values are stored as loaded and
escaped (or set as text) where they are shown. `test/e2e/injection.spec.js`
loads every file here, opens the views that show IDs, names and values, and
fails if a script runs, a request is made or an element appears.
`test/unit/menus.test.js` loads the session and HIV-TRACE files through
MicrobeTrace's loaders.
`sessionViewInjection.microbetrace` is a session whose layout names panes that aren't views
(a path to a module, `constructor`, `__proto__`, markup). Each is dropped with a warning and
none is fetched or imported (#597).

The format files (#600) hold the same kind of payload as the rest, in every place a format
carries IDs, names and values: GEXF, GML, Newick, Nexus, VCF, MEGA, GenBank, Auspice JSON,
Microreact, an .xlsx workbook (its header and cells) and a .zip holding a session. Each has markup
(`<img src=x onerror=...>`), a formula (`=HYPERLINK(...)`), `__proto__` and a long value. Where a
format's syntax needs it, the payload is quoted or escaped. `injection.spec.js` loads each one,
opens the views, and checks the same things as for the others; it also checks the NETWORK view saved
as SVG (its labels are the hostile IDs) and the node table saved as CSV loads back with the same IDs.
`sessionInZipInjection.zip` holds `sessionInjection.microbetrace`.

`bombWorkbook.xlsx` is a small real workbook whose parts all declare 1 GB unzipped
(#596). It is refused before it is read, so it is not an injection file: the spec
checks the refusal (a toast, a file row not added, no script, no request) instead.
It was made by writing a one-sheet workbook with SheetJS and patching the declared
sizes in its central directory and local headers to 1 GB.

## Trying the files by hand

To try the files yourself, launch the MicrobeTrace webserver:

```sh
npm start
```

Then, with the server running, [launch MicrobeTrace](http://localhost:5000) and
load any of the files in this directory. If you receive an alert that
"ya been pwned", it means that somewhere in the program, an unsanitized user
input has been leaked into the DOM. This is a security bug.

## Reporting

Please report it as described in [SECURITY.md](../../SECURITY.md), with a description of how you got the
message (which file you were using and what part of the program you were
interacting with). Please do NOT post this as an issue on Github.

Thank you!
