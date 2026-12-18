// @ts-check
// Content-Security-Policy violations, written to the loading log (#670).
//
// A static host can't take report-to, and the policy is enforced in Chromium only for Trusted
// Types, so a break of the policy in Firefox or Safari would otherwise be silent. This listens for
// securitypolicyviolation and writes one line per violation to the loading log (session.messages,
// shown in the loading dialog and kept in the analysis report). It makes no network request.
//
// What a line holds is the violated directive and where the blocked source came from: a keyword
// the browser gives (inline, eval), a URL's scheme (data:, blob:) or its origin. Never the path or
// query, and never a loaded value (a file name, a field, a sequence), which can be in those. Lines
// are capped, so a page that breaks the policy in a loop can't fill the log.

/** Most lines one page load writes (a loop of violations must not fill the log, #670) */
const MAX_REPORTS = 20;

/** The keywords a browser reports in blockedURI, which name no source (not a URL) */
const KEYWORDS = new Set(['inline', 'eval', 'wasm-eval', 'trusted-types-sink', 'trusted-types-policy']);

/**
 * What a blocked source is, without anything a load could have put in it.
 * @param {string} blockedURI
 * @returns {string}
 */
export function blockedSourceKind(blockedURI) {
  if (!blockedURI) return 'an unnamed source';
  if (KEYWORDS.has(blockedURI)) return blockedURI;
  try {
    const url = new URL(blockedURI);
    // data: and blob: have origin 'null', so their scheme says what they are
    return url.origin === 'null' ? url.protocol.replace(/:$/, '') + ' URL' : url.origin;
  } catch {
    return 'an unparsed source';
  }
}

/**
 * The loading-log line for one violation. Takes only the fields it names, so a test can pass a
 * plain object.
 * @param {{ violatedDirective: string, blockedURI: string }} violation
 * @returns {string}
 */
export function cspViolationText({ violatedDirective, blockedURI }) {
  return `Blocked by the content security policy: ${violatedDirective || 'an unnamed directive'} for ${blockedSourceKind(blockedURI)}. The page is unchanged; this is a report, not a request.`;
}

/**
 * Starts writing violations to the log.
 * @param {(line: string) => void} log takes one line of text (never parsed as HTML)
 * @returns {() => void} stops listening (for tests)
 */
export function installCspReport(log) {
  let reports = 0;
  /** @param {SecurityPolicyViolationEvent} event */
  const onViolation = event => {
    if (reports++ >= MAX_REPORTS) return;
    log(cspViolationText(event));
    if (reports === MAX_REPORTS) log('Further policy violations are not logged.');
  };
  document.addEventListener('securitypolicyviolation', onViolation);
  return () => document.removeEventListener('securitypolicyviolation', onViolation);
}
