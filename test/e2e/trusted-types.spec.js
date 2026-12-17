// Trusted Types (#486): the page's CSP has require-trusted-types-for 'script', so
// the browser itself refuses HTML and script URLs made from plain strings. The app
// makes its markup with src/trusted.js (its html tag puts values in as text), and
// the libraries' few strings pass only the narrow default policy there.
const { test, expect } = require('@playwright/test');
const { watchErrors, open } = require('./helpers');

test('the header and the meta tag both require Trusted Types, from the app\'s policies only', async ({ request }) => {
  const response = await request.get('/index.html');
  const header = response.headers()['content-security-policy'];
  const meta = (await response.text()).match(/http-equiv="Content-Security-Policy" content="([^"]*)"/)[1];
  for (const policy of [header, meta]) {
    const directives = policy.split(';').map(d => d.trim());
    expect(directives).toContain("require-trusted-types-for 'script'");
    expect(directives).toContain('trusted-types microbetrace default');
  }
});

test('a string assigned as HTML or as a script URL throws, and is reported', async ({ page }) => {
  const errors = watchErrors(page);
  await page.addInitScript(() => {
    window.cspViolations = [];
    document.addEventListener('securitypolicyviolation', e => window.cspViolations.push(e.violatedDirective + ' ' + e.sample));
  });
  await open(page);
  const result = await page.evaluate(() => {
    const attempt = fn => { try { fn(); return 'allowed'; } catch (error) { return error.name; } };
    const div = document.createElement('div');
    return {
      innerHTML: attempt(() => { div.innerHTML = '<img src=x onerror=alert(1)>'; }),
      insertAdjacentHTML: attempt(() => div.insertAdjacentHTML('beforeend', '<b>bold</b>')),
      outerHTML: attempt(() => { document.body.appendChild(div).outerHTML = '<i>x</i>'; }),
      domParser: attempt(() => new DOMParser().parseFromString('<p>x</p>', 'text/html')),
      scriptSrc: attempt(() => { document.createElement('script').src = '/src/mt.js'; }),
      worker: attempt(() => new Worker('/workers/parse-links.js', { type: 'module' })),
      // A policy that isn't the app's can't be made
      policy: attempt(() => window.trustedTypes.createPolicy('mine', { createHTML: s => s })),
      // What nothing was added for
      added: document.querySelectorAll('img[src="x"], b, i').length,
      // Text is still text: the default policy lets through strings that can make no element
      text: (() => { div.innerHTML = 'a &amp; b'; return div.textContent; })(),
      cleared: (() => { div.innerHTML = ''; return div.childNodes.length; })()
    };
  });
  expect(result).toEqual({
    innerHTML: 'TypeError', insertAdjacentHTML: 'TypeError', outerHTML: 'TypeError', domParser: 'TypeError',
    scriptSrc: 'TypeError', worker: 'TypeError', policy: 'TypeError',
    added: 0, text: 'a & b', cleared: 0
  });
  const violations = await page.evaluate(() => window.cspViolations);
  expect(violations.filter(v => v.startsWith('require-trusted-types-for')).length).toBeGreaterThanOrEqual(6);
  expect(violations.some(v => v.startsWith('trusted-types'))).toBe(true);
  // (The refusals above are the browser's console errors; nothing else is)
  expect(errors.filter(e => !/TrustedHTML|TrustedScriptURL|TrustedTypePolicy|Trusted Type/i.test(e))).toEqual([]);
});

test('the html tag puts values in as text and attribute values, never as markup', async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async () => {
    const { html } = await import('/src/trusted.js');
    const hostile = '<img src=x onerror=alert(1)>';
    const fragment = html`<p class="a" title="${hostile}">${hostile}<b>${['one', document.createElement('br'), 'two']}</b></p>`;
    const p = fragment.firstElementChild;
    const attempt = fn => { try { fn(); return 'allowed'; } catch (error) { return error.name; } };
    return {
      text: p.textContent,
      title: p.title,
      elements: Array.from(p.querySelectorAll('*'), e => e.localName),
      // A value can't go in an attribute that runs code or loads a URL, or name one
      handler: attempt(() => html`<a onclick="${'alert(1)'}">x</a>`),
      href: attempt(() => html`<a href="${'javascript:alert(1)'}">x</a>`),
      style: attempt(() => html`<a style="${'color: red'}">x</a>`),
      // Only a template literal is accepted, not a string made to look like one
      fake: attempt(() => html(/** @type {any} */ ([hostile]))),
      frozenFake: attempt(() => html(/** @type {any} */ (Object.freeze(Object.assign([hostile], { raw: [hostile] })))))
    };
  });
  expect(result.text).toBe('<img src=x onerror=alert(1)>onetwo');
  expect(result.title).toBe('<img src=x onerror=alert(1)>');
  expect(result.elements).toEqual(['b', 'br']);
  expect(result.handler).toBe('TypeError');
  expect(result.href).toBe('TypeError');
  expect(result.style).toBe('TypeError');
  expect(result.fake).toBe('TypeError');
  // (A frozen array with a raw copy passes the check: only code can make one, and
  // what the app's code passes is reviewed; the tag is not a sanitizer)
  expect(result.frozenFake).toBe('allowed');
});

test('a hostile file still loads, and its values show as text, with Trusted Types enforced', async ({ page }) => {
  const errors = watchErrors(page);
  await page.addInitScript(() => {
    window.cspViolations = [];
    document.addEventListener('securitypolicyviolation', e => window.cspViolations.push(e.violatedDirective + ' ' + e.sourceFile + ':' + e.lineNumber + ' ' + e.sample));
  });
  await open(page);
  const csv = 'id,note\n"<img src=x onerror=alert(1)>","<b>bold</b>"\nB,plain\n';
  await page.setInputFiles('#data-files', { name: 'nodes.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await page.waitForFunction(() => document.querySelectorAll('#file-table .file-table-row').length >= 1);
  await page.click('#launch');
  await page.waitForFunction(() => session.data.nodes.length === 2, null, { timeout: 60000 });
  await page.evaluate(() => MT.settings.set('node-color-variable', 'note'));
  const table = page.locator('#node-color-table');
  await expect(table).toContainText('<b>bold</b>');
  expect(await table.locator('b, img').count()).toBe(0);
  expect(await page.evaluate(() => window.cspViolations)).toEqual([]);
  expect(errors).toEqual([]);
});

// SVG animation elements name the attribute they change and the value they give it, so a value
// put in either (or in the to, from, values or by of an animation) could make an href a
// javascript: URL. The html tag refuses them, as it refuses href itself (#599).
test('a value can\'t go in an SVG animation attribute that could set a link (#599)', async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async () => {
    const { html } = await import('/src/trusted.js');
    const attempt = fn => { try { fn(); return 'allowed'; } catch (error) { return error.name; } };
    const js = 'javascript:alert(1)';
    return {
      attributeName: attempt(() => html`<svg><a><set attributeName="${'href'}" to="x"></set></a></svg>`),
      to: attempt(() => html`<svg><a><set attributeName="href" to="${js}"></set></a></svg>`),
      from: attempt(() => html`<svg><a><animate attributeName="href" from="${js}" to="x"></animate></a></svg>`),
      values: attempt(() => html`<svg><a><animate attributeName="href" values="${js}"></animate></a></svg>`),
      by: attempt(() => html`<svg><a><animate attributeName="href" by="${js}"></animate></a></svg>`),
      // Static markup is the app's own, and a value elsewhere is still fine
      staticAnimation: attempt(() => html`<svg><a><set attributeName="fill" to="red"></set></a></svg>`),
      valueInText: attempt(() => html`<svg><text x="${js}">${js}</text></svg>`),
      added: document.querySelectorAll('set, animate').length
    };
  });
  expect(result).toEqual({
    attributeName: 'TypeError', to: 'TypeError', from: 'TypeError', values: 'TypeError', by: 'TypeError',
    staticAnimation: 'allowed', valueInText: 'allowed', added: 0
  });
});
