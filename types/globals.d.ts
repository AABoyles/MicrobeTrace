// Library globals that the bundles (dist/, vendor/) set on `self`. The type-checked modules
// (those starting with // @ts-check) use them without importing; none is typed beyond `any`,
// since the libraries ship no declarations the app loads (#346).
declare var Papa: any;
declare var XLSX: any;
declare var patristic: any;
declare var d3: any;

// More libraries from the bundles, loaded on first use through MT.loadLibrary or set by the
// vendor scripts (#433).
declare var bootstrap: any;
declare var JSZip: any;
declare var Tabulator: any;
declare var TomSelect: any;
declare var TidyTree: any;
declare var Cosmos: any;
declare var d3Sankey: any;
declare var sortable: any;
declare var goldenLayout: any;
declare var alignmentViewer: any;

// The page globals (#433): `MT` (the core, built by createMT), `session` (what gets saved),
// `temp` (rebuilt on load) and `layout`. They are `any` because the core is large and its shape
// is built up at run time by the installX functions; a real interface would churn with every
// change. Declared as vars, like the libraries above, so `self.MT` and a bare `MT` both type-check.
declare var MT: any;
declare var session: any;
declare var temp: any;
declare var layout: any;
interface Window {
  MT: any;
  session: any;
  temp: any;
  layout: any;
}
