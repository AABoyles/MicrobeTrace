// @ts-check
// The colors the Sequences view draws each base in (#602). They are four of the
// Okabe-Ito colours the rest of the app uses (src/colors.js, #183), chosen so that
// no two of the bases, nor a base and the grey of gaps and ambiguity codes ("ambig"),
// look alike under deuteranopia, protanopia or tritanopia (test/unit/base-colors.test.mjs
// checks this numerically). Each is light enough for the black letter drawn on it.
// The cells are painted in these colors whatever the theme, so the palette is the same
// in light and dark themes.
export const BASE_COLORS = Object.freeze({
  A: '#56b4e9',
  C: '#f0e442',
  G: '#d55e00',
  T: '#cc79a7',
  ambig: '#ececec'
});
