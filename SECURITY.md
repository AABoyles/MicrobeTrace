# Security Policy

MicrobeTrace began at the US Centers for Disease Control and Prevention (CDC). This copy, at
https://aaboyles.github.io/MicrobeTrace/ and https://github.com/AABoyles/MicrobeTrace, is maintained
independently. CDC does not operate, support or endorse it, so please do not send reports about it to CDC.

## Reporting a Vulnerability

If you discover a vulnerability in this version of MicrobeTrace, please 
[file a security advisory](https://github.com/aaboyles/MicrobeTrace/security/advisories)
or detail it in an email to aaboyles@gmail.com. Please **do not** file an
issue report on Github. We'll get back to you as soon as we've attempted to verify the
vulnerability you're reporting. If your report is confirmed, we'll write and release a patch as quickly as we possibly can.

## Deployment notes

* **Trusted Types** (the CSP's `require-trusted-types-for 'script'`, #486) is enforced only in
  Chromium-based browsers. Firefox and Safari ignore it and hand strings to the HTML and script
  sinks; there the only guard is the app's default policy in `src/trusted.js`, which refuses any
  string containing `<`. The CSP is stronger on Chromium than elsewhere.
* **`frame-ancestors`** is honoured only in an HTTP header. The GitHub Pages deploy cannot send
  headers, so it has no frame-ancestors restriction (clickjacking protection) that the server and
  Docker builds have. Deployers who need it should set the header at their host, or front the site
  with one that does.
* **Policy violations** are written to the loading log, shown in the loading dialog and kept in the
  analysis report. Nothing is sent to a server, and the log holds only the violated directive and
  the blocked source's kind or origin, never the path, query or loaded data (`src/csp-report.js`, #670).

## See Also

* [Privacy](README.md#privacy): what MicrobeTrace keeps in your browser and how to delete it
