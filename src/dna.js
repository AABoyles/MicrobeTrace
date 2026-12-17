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

// Steps a turn is drawn in: a pair's ends move in straight lines between them, at most 0.05
// units from the curve
export const STEPS = 60;

// Where a pair's two halves are over a whole turn, as transform keyframes: each half is a line
// from 0 to 1, moved down to its strand and stretched to the middle of the pair (#527)
export function pairKeyframes(x) {
  const halves = [[], []];
  for (let k = 0; k <= STEPS; k++) {
    // (The last step is the first again, exactly, so the loop has no seam)
    const [top, bottom] = strandHeights(x, (k % STEPS) / STEPS);
    const middle = (top + bottom) / 2;
    const offset = k / STEPS;
    halves[0].push({ offset, transform: `translateY(${top}px) scaleY(${middle - top})` });
    halves[1].push({ offset, transform: `translateY(${middle}px) scaleY(${bottom - middle})` });
  }
  return halves;
}

const SVG = 'http://www.w3.org/2000/svg';

// Draws the pairs in svg's .dna-bases group, and keeps them moving with the strands while the
// dialog is open. They move by animations of their own, timed to the strands' animation, and not
// by drawing each frame: the strands' animation runs off the page's main thread, so while the
// page was busy (computing distances, say) the strands turned on while pairs drawn by script
// froze, and caught up in a jump when it was free (#527).
// The one setup function that is not (MT, env, deps) (#615): it decorates the one dialog it is given
// and never touches MT, so it takes that element.
export function installHelix(dialog) {
  const svg = dialog && dialog.querySelector('svg.dna');
  const group = svg && svg.querySelector('.dna-bases');
  const strands = svg && svg.querySelector('.dna-helix');
  if (!group || !strands) return;
  const doc = svg.ownerDocument;
  const halves = [];
  const frames = [];
  for (let i = 0; i < PAIRS; i++) {
    const x = SPACING / 2 + i * SPACING;
    const pair = [0, 1].map(() => {
      const line = doc.createElementNS(SVG, 'line');
      line.setAttribute('x1', String(x));
      line.setAttribute('x2', String(x));
      line.setAttribute('y1', '0');
      line.setAttribute('y2', '1');
      group.append(line);
      return line;
    });
    halves.push(pair);
    frames.push(pairKeyframes(x));
  }

  const color = () => randomBases().forEach((base, i) => {
    halves[i][0].setAttribute('class', 'dna-base-' + base.toLowerCase());
    halves[i][1].setAttribute('class', 'dna-base-' + COMPLEMENT[base].toLowerCase());
  });

  /** @type {Animation[]} */
  let moving = [];
  const stop = () => { moving.forEach(animation => animation.cancel()); moving = []; };
  // The pairs' animations, started when the strands' did, so the two turn together. With reduced
  // motion (or the dialog hidden) the strands have no animation, and the pairs stand still where
  // a turn starts: set, not animated, as an animation that never ends would keep anything that
  // waits for the page's animations waiting
  const start = () => {
    stop();
    const turn = strands.getAnimations ? strands.getAnimations()[0] : null;
    const duration = turn && turn.effect ? Number(turn.effect.getComputedTiming().duration) : 0;
    halves.forEach((pair, i) => pair.forEach((line, side) => {
      line.style.transform = frames[i][side][0].transform;
      if (!turn || !(duration > 0)) return;
      const animation = line.animate(frames[i][side], { duration, iterations: Infinity, easing: 'linear' });
      animation.startTime = turn.startTime;
      moving.push(animation);
    }));
  };
  dialog.addEventListener('dialog-show', () => {
    color();
    stop();
    // (Once open: the strands' animation starts when the helix is shown, and has its start time
    // once it is ready)
    requestAnimationFrame(() => {
      const turn = strands.getAnimations ? strands.getAnimations()[0] : null;
      if (turn && turn.startTime === null) turn.ready.then(start, () => {});
      else start();
    });
  });
  dialog.addEventListener('dialog-hidden', stop);
  color();
  start();
}
