// Unit tests for src/bases.js, the colors of the Sequences view's bases (#602). Each pair of
// the four bases, and each base against the grey of gaps and ambiguity codes, must stay apart
// under the common colour-vision deficiencies, simulated here with Machado, Oliveira and
// Fernandes (2009) at full severity on linear RGB, and distances are CIE76 in CIELAB.
// Each base is also checked against the black letter drawn on it.
// Run with: npm test
import test from 'node:test';
import assert from 'node:assert';
import { BASE_COLORS } from '../../src/bases.js';

// Machado et al. 2009, severity 1.0, as 3x3 matrices on linear RGB
const SIMULATIONS = {
  normal: null,
  protanopia: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deuteranopia: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.011820, 0.042940, 0.968881]],
  tritanopia: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.303900]]
};

// The smallest CIE76 distance a pair may have under any of the simulations. The Okabe-Ito
// palette the Sequences view had before (#602) fell to 7 under deuteranopia.
const MIN_DISTANCE = 15;
// WCAG contrast a base needs against the black letter drawn on it
const MIN_CONTRAST = 4.5;

const toLinear = c => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const fromHex = hex => [1, 3, 5].map(i => toLinear(parseInt(hex.slice(i, i + 2), 16)));

// The color as a colour-blind viewer sees it, on linear RGB clamped to the gamut
function simulate(hex, kind) {
  const rgb = fromHex(hex);
  const m = SIMULATIONS[kind];
  if (!m) return rgb;
  return m.map(row => Math.min(1, Math.max(0, row[0] * rgb[0] + row[1] * rgb[1] + row[2] * rgb[2])));
}

function toLab([r, g, b]) {
  const x = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047;
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883;
  const f = t => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(x), fy = f(y), fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

const distance = (a, b) => {
  const la = toLab(a), lb = toLab(b);
  return Math.hypot(la[0] - lb[0], la[1] - lb[1], la[2] - lb[2]);
};

const luminance = rgb => 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (hi + 0.05) / (lo + 0.05);
};

// The four bases, then the grey for everything else
const paints = Object.entries(BASE_COLORS);

test('every pair of bases stays apart under each colour-vision deficiency', () => {
  for (const kind of Object.keys(SIMULATIONS)) {
    for (let i = 0; i < paints.length; i++) {
      for (let j = i + 1; j < paints.length; j++) {
        const [nameA, hexA] = paints[i], [nameB, hexB] = paints[j];
        const d = distance(simulate(hexA, kind), simulate(hexB, kind));
        assert.ok(d >= MIN_DISTANCE, `${nameA} and ${nameB} are ${d.toFixed(1)} apart under ${kind}`);
      }
    }
  }
});

test('each base is drawn light enough for its black letter', () => {
  for (const base of ['A', 'C', 'G', 'T']) {
    const c = contrast(fromHex(BASE_COLORS[base]), [0, 0, 0]);
    assert.ok(c >= MIN_CONTRAST, `${base} is ${c.toFixed(2)}:1 against black`);
  }
});

test('the bases are the four Okabe-Ito colours the rest of the app uses, with one pale grey for other characters', () => {
  assert.deepStrictEqual(Object.keys(BASE_COLORS), ['A', 'C', 'G', 'T', 'ambig']);
  const okabeIto = ['#0072b2', '#e69f00', '#009e73', '#cc79a7', '#56b4e9', '#d55e00', '#f0e442', '#999999'];
  for (const base of ['A', 'C', 'G', 'T']) assert.ok(okabeIto.includes(BASE_COLORS[base]), `${base} is not Okabe-Ito`);
  assert.strictEqual(BASE_COLORS.ambig, '#ececec');
});
