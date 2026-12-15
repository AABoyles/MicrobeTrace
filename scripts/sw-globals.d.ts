// The names that scripts/build-sw.js writes into sw.js (in its generated block, between the
// BEGIN and END markers of sw.template.js), so that the template type-checks without them (#433).
// The template is never run as it is: `npm run cache` replaces the block first.
declare const CACHE: string;
declare const PRECACHE: string[];
declare const BACKGROUND: string[];
declare const BUNDLES: string[];
declare const VIEWS: Record<string, string[]>;
