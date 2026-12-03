// @ts-check
// The base pairs of the loading dialog's double helix (#514). The strands slide along the axis,
// one turn every 2 s, by a CSS animation (#393), which looks the same as the helix turning about
// its axis. Base pairs drawn on the strands would slide with them and give it away, so they are
// drawn here instead: each stays at its place along the axis, and only its ends move, up and
// down with the strands, as a base pair does when the helix turns. Each pair's two halves have
// the colors of a random base and its complement (those of the Sequences view), drawn afresh
// each time the dialog opens.
//
// A leaf module: it touches the document only when installHelix is called (index.js).

// The helix in the SVG's units (index.html): one turn is 120 long, the strands swing 24 either
// side of 35, and strand B is 48 behind strand A (the minor and major grooves). Ten pairs a turn
export const TURN = 120;
export const PAIRS = 30;
const AXIS = 35, SWING = 24, LAG = 48, SPACING = TURN / 10;

// Where the strands are at x, with the helix turned by phase (0 to 1, a whole turn)
export function strandHeights(x, phase) {
  const at = x + phase * TURN;
  return [AXIS - SWING * Math.cos(2 * Math.PI * at / TURN), AXIS - SWING * Math.cos(2 * Math.PI * (at - LAG) / TURN)];
}

export const COMPLEMENT = { A: 'T', T: 'A', C: 'G', G: 'C' };

// A random base for each pair, on strand A's side
export const randomBases = (count = PAIRS, r01 = Math.random) => Array.from({ length: count }, () => 'ACGT'[Math.floor(r01() * 4)]);

const SVG = 'http://www.w3.org/2000/svg';

// Draws the pairs in svg's .dna-bases group, and keeps them moving with the strands while the
// dialog is open
export function installHelix(dialog) {
  const svg = dialog && dialog.querySelector('svg.dna');
  const group = svg && svg.querySelector('.dna-bases');
  const strands = svg && svg.querySelector('.dna-helix');
  if (!group || !strands) return;
  const doc = svg.ownerDocument;
  const halves = [];
  for (let i = 0; i < PAIRS; i++) {
    const x = String(SPACING / 2 + i * SPACING);
    const pair = [0, 1].map(() => {
      const line = doc.createElementNS(SVG, 'line');
      line.setAttribute('x1', x);
      line.setAttribute('x2', x);
      group.append(line);
      return line;
    });
    halves.push(pair);
  }

  const color = () => randomBases().forEach((base, i) => {
    halves[i][0].setAttribute('class', 'dna-base-' + base.toLowerCase());
    halves[i][1].setAttribute('class', 'dna-base-' + COMPLEMENT[base].toLowerCase());
  });
  // How far the strands have turned: their animation's time, so the two stay together. With
  // reduced motion there is no animation, and the helix stands still
  const phase = () => {
    const animation = strands.getAnimations ? strands.getAnimations()[0] : null;
    const time = animation ? Number(animation.currentTime) : 0;
    const duration = animation && animation.effect ? Number(animation.effect.getComputedTiming().duration) : 0;
    return duration > 0 && Number.isFinite(time) ? (time % duration) / duration : 0;
  };
  const draw = () => {
    const turned = phase();
    halves.forEach(([a, b], i) => {
      const [top, bottom] = strandHeights(SPACING / 2 + i * SPACING, turned);
      const middle = String((top + bottom) / 2);
      a.setAttribute('y1', String(top));
      a.setAttribute('y2', middle);
      b.setAttribute('y1', middle);
      b.setAttribute('y2', String(bottom));
    });
  };

  let frame = 0;
  const loop = () => {
    draw();
    frame = strands.getAnimations && strands.getAnimations().length ? requestAnimationFrame(loop) : 0;
  };
  const stop = () => { cancelAnimationFrame(frame); frame = 0; };
  dialog.addEventListener('dialog-show', () => {
    color();
    stop();
    // (Once open: the animation starts when the helix is shown)
    requestAnimationFrame(loop);
  });
  dialog.addEventListener('dialog-hidden', stop);
  color();
  draw();
}
