// @ts-check
// The sequences view, loaded as an ES module by src/views.js (#339). Library globals (d3) stay
// globals; MT, the session and temp come from ctx.

import { MTBind } from '../src/binder.js';
import * as intl from '../src/format.js';
import { html } from '../src/trusted.js';
import { header as fastaHeader } from '../src/formats/fasta.js';
import { BASE_COLORS } from '../src/bases.js';
import { paintBackground } from '../src/view-background.js';

export function mount(root, ctx) {
  const { MT, settings, events } = ctx;

  const $ = selector => root.querySelector(selector);
  const panel = $('.sequences-panel');
  const pane = $('.left-pane');
  let canvas = null, labels = null, transform = d3.zoomIdentity;
  // The alignment is drawn in a worker (workers/render-alignment.js), shown in
  // the view while it is, with a Cancel (#293)
  const computing = MT.viewComputing(root, 'the alignment');

  const sequences = () => ctx.session.data.nodes.filter(d => d.seq);

  // A color for each base, distinct from the others under colour blindness
  // and light enough for its letter (#602); anything else (gaps, ambiguity
  // codes) is pale grey
  const colors = BASE_COLORS;
  // (Each swatch's color is set on the element, not in a style attribute, which
  // the CSP's style-src refuses, #488)
  $('.sequences-key').replaceChildren(...Object.entries(colors).map(([base, color]) => {
    const key = html`<span><i></i>${base === 'ambig' ? 'Other' : base}</span>`;
    /** @type {HTMLElement} */ (key.querySelector('i')).style.background = color;
    return key;
  }));
  // Letters only where they fit; smaller cells would turn them to hatching
  const lettersFit = (width, height) => width >= 7 && height >= 8;

  // The ids stay at the left as the alignment pans beneath them, and follow
  // it up and down and in zoom
  function place() {
    const x = Math.round(transform.x), y = Math.round(transform.y), k = transform.k;
    const offset = labels ? labels.width * k : 0;
    if (canvas) canvas.style.transform = `translate(${x + offset}px,${y}px) scale(${k})`;
    if (labels) labels.style.transform = `translate(0,${y}px) scale(${k})`;
  }

  // Each row's id, in a column as tall as the alignment
  function drawLabels(ids, height) {
    const column = document.createElement('canvas');
    const context = column.getContext('2d');
    const font = `${Math.max(1, height - 2)}px ${getComputedStyle(document.body).fontFamily}`;
    context.font = font;
    column.width = Math.ceil(Math.max(0, ...ids.map(id => context.measureText(id).width))) + 14;
    column.height = ids.length * height;
    context.fillStyle = settings.get('background-color');
    context.fillRect(0, 0, column.width, column.height);
    context.font = font;
    context.fillStyle = settings.get('background-color-contrast');
    context.textAlign = 'right';
    context.textBaseline = 'middle';
    ids.forEach((id, i) => context.fillText(id, column.width - 4, i * height + height / 2));
    column.className = 'sequence-ids';
    column.style.transformOrigin = '0 0';
    return column;
  }

  // Draws the alignment, replacing the last one when it's ready. The worker
  // gets copies of the sequences, so the nodes stay as they are.
  function draw() {
    const width = settings.get('sequences-cell-width'), height = settings.get('sequences-cell-height');
    if (!(width >= 1) || !(height >= 1)) return;
    const rows = sequences();
    const show = settings.get('sequences-show-chars');
    const showChar = show && lettersFit(width, height);
    $('.sequences-letters-note').hidden = !show || lettersFit(width, height);
    computing.run((scope, onProgress) => MT.runWorker('workers/render-alignment.js', {
      seqs: rows.map(d => d.seq.toUpperCase()),
      width: 0 | width,
      height: 0 | height,
      showChar,
      colors
    }, { name: 'The alignment', scope, onProgress }).then(response => {
      const c = document.createElement('canvas');
      if (response.image) {
        const { width, height, pixels } = response.image;
        c.width = width;
        c.height = height;
        const context = c.getContext('2d', { willReadFrequently: true }); // read back below (#606)
        // The worker sends pixels, painted with putImageData, a copy in memory: a
        // drawn ImageBitmap went through the GPU's path, which WebKit without a GPU
        // often dropped (#518). Under memory pressure the browser can still leave
        // the canvas transparent, with no error (#510). The worker's image is
        // opaque, so a transparent corner means the paint was lost: paint again,
        // and fail, so the view offers Retry, rather than show an empty alignment.
        const image = new ImageData(new Uint8ClampedArray(pixels), width, height);
        const drawn = () => context.getImageData(0, 0, 1, 1).data[3] > 0;
        let tries = 0;
        do context.putImageData(image, 0, 0); while (!drawn() && ++tries < 3);
        if (!drawn()) throw new Error('the browser could not draw it');
      }
      return c;
    }), c => {
      if (canvas) canvas.remove();
      if (labels) labels.remove();
      canvas = c;
      canvas.className = 'alignment';
      canvas.style.transformOrigin = '0 0';
      labels = drawLabels(rows.map(d => '' + d._id), 0 | height);
      panel.append(canvas, labels);
      place();
    });
  }

  const zoom = d3.zoom().scaleExtent([0.1, 8]).on('zoom', event => {
    transform = event.transform;
    place();
  });
  d3.select(panel).call(zoom);
  panel.addEventListener('mousedown', () => { panel.style.cursor = 'grabbing'; });
  panel.addEventListener('mouseup', () => { panel.style.cursor = 'grab'; });

  const setBackground = () => {
    paintBackground(panel, settings.get('background-color'), { property: 'background' });
    // (The ids are drawn on the background)
    if (canvas) draw();
  };

  // The ids and the alignment, side by side
  function image() {
    const out = document.createElement('canvas');
    out.width = labels.width + canvas.width;
    out.height = canvas.height;
    const context = out.getContext('2d');
    context.drawImage(labels, 0, 0);
    context.drawImage(canvas, labels.width, 0);
    return out;
  }

  // A FASTA header is the ID and the description the file came with (#412)
  const saveText = (prefix, extension, name) => filename => MT.saveAs(
    new Blob([sequences().map(d => prefix + name(d) + '\r\n' + d.seq).join('\r\n')]),
    filename + '.' + extension
  );

  // PHYLIP needs one length and names its readers take, so it says what it padded and renamed (#313)
  $('[name="export-filetype"]').addEventListener('change', e => { $('.phylip-options').hidden = e.target.value !== 'phylip'; });
  // (The writers load when an export runs, not with the view (Refs #421))
  const phylip = async filename => {
    const { writeAlignment, describeChanges } = await import('../src/formats/phylip-write.js');
    const strict = $('[name="phylip-names"]').value === 'strict';
    const out = writeAlignment(sequences().map(d => ({ id: d._id, seq: d.seq })), { strict });
    MT.exportBlob(out.text, 'text/plain', filename + '.phy');
    const notes = [describeChanges(out.changed, strict)];
    if (out.padded) notes.push(`${intl.count(out.padded)} sequence${out.padded === 1 ? ' was' : 's were'} shorter than the longest and padded with "-".`);
    const text = notes.filter(Boolean).join(' ');
    if (text) MT.toast.warning(text);
  };

  // TAXA and DATA blocks; like PHYLIP, Nexus needs one length, so short sequences are padded (#315)
  const nexus = async filename => {
    const { writeAlignment: nexusAlignment, describeChanges: nexusChanges } = await import('../src/formats/nexus.js');
    const out = nexusAlignment(sequences().map(d => ({ id: d._id, seq: d.seq })));
    MT.exportBlob(out.text, 'text/plain', filename + '.nex');
    const notes = [nexusChanges(out.changed)];
    if (out.padded) notes.push(`${intl.count(out.padded)} sequence${out.padded === 1 ? ' was' : 's were'} shorter than the longest and padded with "-".`);
    if (out.replaced) notes.push(`${intl.count(out.replaced)} character${out.replaced === 1 ? '' : 's'} Nexus would misread became "?".`);
    const text = notes.filter(Boolean).join(' ');
    if (text) MT.toast.warning(text);
  };

  MT.paneToggle($('.settings-toggle'), pane);
  MT.tableExport(root, {
    png: filename => canvas && image().toBlob(blob => MT.saveImage(blob, filename + '.png')),
    fasta: saveText('>', 'fasta', fastaHeader),
    // With the "#mega" header and a title, which MEGA and the Files view need to read it (#303)
    mega: async filename => {
      const { write: writeMega } = await import('../src/formats/mega.js');
      MT.saveAs(new Blob([writeMega(sequences().map(d => ({ id: d._id, seq: d.seq })), filename)]), filename + '.mega');
    },
    phylip,
    nexus
  });

  const stop = [
    MTBind(pane, settings),
    settings.subscribe(['sequences-cell-width', 'sequences-cell-height', 'sequences-show-chars'], draw),
    events.on('background-color-change', setBackground)
  ];
  draw();
  setBackground();

  return {
    destroy() {
      computing.destroy();
      stop.forEach(fn => fn());
      d3.select(panel).on('.zoom', null);
    }
  };
}
