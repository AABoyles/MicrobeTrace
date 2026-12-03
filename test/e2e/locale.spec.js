// Numbers shown on screen follow the browser's language, while saved data
// stays the same in every language (#492).
const { test, expect } = require('@playwright/test');
const { watchErrors, loadNetwork } = require('./helpers');

async function run(browser, locale) {
  const context = await browser.newContext({ locale });
  const page = await context.newPage();
  const errors = watchErrors(page);
  await loadNetwork(page);
  const shown = await page.evaluate(async () => {
    const intl = await import('/src/format.js');
    const { linkCountText } = await import('/src/link-limit.js');
    const saved = await MT.sessionJSON();
    return {
      count: intl.count(1234567),
      distance: intl.distance(0.0123456789),
      percent: intl.percent(0.256),
      plural: intl.plural(1234, 'node'),
      limit: linkCountText(245000),
      saved: JSON.stringify(JSON.parse(saved).data.nodes.slice(0, 50).map(n => [n._id, n.seq])),
      links: JSON.stringify(JSON.parse(saved).data.links.slice(0, 50).map(l => [l.source, l.target, l.distance])),
    };
  });
  expect(errors).toEqual([]);
  await context.close();
  return shown;
}

test('English shows commas and a point', async ({ browser }) => {
  const s = await run(browser, 'en-US');
  expect(s.count).toBe('1,234,567');
  expect(s.distance).toBe('0.012346');
  expect(s.percent).toBe('25.6%');
  expect(s.plural).toBe('1,234 nodes');
  expect(s.limit).toBe('245,000');
});

test('German shows its own marks, and saved data does not change', async ({ browser }) => {
  const en = await run(browser, 'en-US');
  const de = await run(browser, 'de-DE');
  expect(de.count).toBe('1.234.567');
  expect(de.distance).toBe('0,012346');
  expect(de.percent.replace(/\s/g, '')).toBe('25,6%');
  expect(de.plural).toBe('1.234 nodes');
  expect(de.limit).toBe('245.000');
  expect(de.saved).toBe(en.saved);
  expect(de.links).toBe(en.links);
});
