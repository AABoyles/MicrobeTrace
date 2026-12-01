// Library globals that the bundles (dist/, vendor/) set on `self`. The type-checked modules
// (those starting with // @ts-check) use them without importing; none is typed beyond `any`,
// since the libraries ship no declarations the app loads (#346).
declare const Papa: any;
declare const XLSX: any;
declare const patristic: any;
declare const d3: any;

// More libraries from the bundles, loaded on first use through MT.loadLibrary or set by the
// vendor scripts (#433).
declare const bootstrap: any;
declare const JSZip: any;
declare const Tabulator: any;
declare const TomSelect: any;
declare const TidyTree: any;
declare const Cosmos: any;
declare const d3Sankey: any;
declare const sortable: any;
declare const goldenLayout: any;
declare const alignmentViewer: any;

// The page globals (#433): `MT` (the core, built by createMT), `session` (what gets saved),
// `temp` (rebuilt on load) and `layout`. They are `any` because the core is large and its shape
// is built up at run time by the installX functions; a real interface would churn with every
// change. Declared as vars so `self.MT` and a bare `MT` both type-check.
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
