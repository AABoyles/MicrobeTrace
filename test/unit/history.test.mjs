// Unit tests for src/history.js and its use by src/settings.js (#457). Run with: npm test
import test from 'node:test';
import assert from 'node:assert';
import { MTHistory } from '../../src/history.js';
import { MTSettings } from '../../src/settings.js';

// A settings store whose history undoes onto it, with a clock and an input event the test controls
function setup(options = {}) {
  const widgets = { size: 1, color: 'red' };
  const settings = new MTSettings(() => widgets);
  const clock = { time: 0, event: { id: 0 }, user: true };
  settings.history = new MTHistory({
    apply: (entry, value) => settings.set(entry.key, value, { record: false }),
    gesture: () => clock.user,
    source: () => clock.event,
    now: () => clock.time,
    ...options
  });
  return { widgets, settings, history: settings.history, clock };
}
// Moves on to the next gesture
const next = clock => { clock.time += 5000; clock.event = { id: clock.event.id + 1 }; };

test('a set is a step, undone and redone', () => {
  const { widgets, settings, history } = setup();
  settings.set('size', 5);
  assert.ok(history.canUndo && !history.canRedo);
  assert.ok(history.undo());
  assert.strictEqual(widgets.size, 1);
  assert.ok(!history.canUndo && history.canRedo);
  assert.ok(history.redo());
  assert.strictEqual(widgets.size, 5);
  assert.ok(!new MTHistory({ apply() {} }).undo());
});

test('undo tells subscribers, and is not itself recorded', () => {
  const { settings, history, clock } = setup();
  const heard = [];
  settings.subscribe('size', v => heard.push(v));
  settings.set('size', 2);
  next(clock);
  settings.set('size', 3);
  history.undo();
  history.undo();
  assert.deepStrictEqual(heard, [2, 3, 2, 1]);
  assert.strictEqual(history.undos.length, 0);
  assert.strictEqual(history.redos.length, 2);
});

test('a new change drops what could be redone', () => {
  const { settings, history, clock } = setup();
  settings.set('size', 2);
  history.undo();
  next(clock);
  settings.set('color', 'blue');
  assert.ok(!history.canRedo);
});

test('sets for one key within the window are one step (a slider drag)', () => {
  const { widgets, settings, history, clock } = setup();
  for (let i = 2; i <= 20; i++) {
    clock.time += 20;
    clock.event = { id: i }; // each input event is its own
    settings.set('size', i);
  }
  assert.strictEqual(history.undos.length, 1);
  history.undo();
  assert.strictEqual(widgets.size, 1);
});

test('sets for one key far apart are separate steps', () => {
  const { widgets, settings, history, clock } = setup();
  settings.set('size', 2);
  next(clock);
  settings.set('size', 3);
  assert.strictEqual(history.undos.length, 2);
  history.undo();
  assert.strictEqual(widgets.size, 2);
});

test('different keys set by one input event are one step, by different events two', () => {
  const { widgets, settings, history, clock } = setup();
  settings.set('color', 'blue');
  settings.set('size', 4); // the same event, within the window
  assert.strictEqual(history.undos.length, 1);
  history.undo();
  assert.deepStrictEqual(widgets, { size: 1, color: 'red' });
  next(clock);
  settings.set('color', 'green');
  clock.time += 10;
  clock.event = { id: 99 };
  settings.set('size', 9);
  assert.strictEqual(history.undos.length, 2);
});

test('a step undone is not joined by the next change', () => {
  const { settings, history, clock } = setup();
  settings.set('size', 2);
  history.undo();
  clock.time += 10;
  settings.set('size', 3);
  assert.strictEqual(history.undos.length, 1);
  assert.strictEqual(history.undos[0].entries[0].before, 1);
});

test('a drag that comes back to where it began leaves no step', () => {
  const { settings, history, clock } = setup();
  settings.set('size', 2);
  clock.time += 10;
  settings.set('size', 1);
  assert.ok(!history.canUndo);
});

test('code that is not answering a person is not recorded', () => {
  const { settings, history, clock } = setup();
  clock.user = false;
  settings.set('size', 2);
  assert.ok(!history.canUndo);
  clock.user = true;
  settings.set('size', 3, { record: false });
  assert.ok(!history.canUndo);
  // A setting that has no value yet is being initialised
  settings.set('brand-new', 1);
  assert.ok(!history.canUndo);
  settings.set('size', 4);
  assert.ok(history.canUndo);
});

test('reload (a load or reset) clears the history', () => {
  const { settings, history } = setup();
  settings.set('size', 2);
  history.undo();
  settings.set('size', 3);
  settings.reload();
  assert.ok(!history.canUndo && !history.canRedo);
});

test('history is capped, dropping the oldest', () => {
  const { widgets, settings, history, clock } = setup({ limit: 3 });
  for (let i = 2; i <= 6; i++) { next(clock); settings.set('size', i); }
  assert.strictEqual(history.undos.length, 3);
  while (history.undo());
  assert.strictEqual(widgets.size, 3);
});

test('selection entries undo through apply, and listeners hear the changes', () => {
  const applied = [];
  const history = new MTHistory({ apply: (entry, value) => applied.push([entry.kind, value]) });
  let changes = 0;
  history.onChange(() => changes++);
  history.record('selection', 'selection', [], ['a', 'b']);
  history.undo();
  history.redo();
  assert.deepStrictEqual(applied, [['selection', []], ['selection', ['a', 'b']]]);
  assert.strictEqual(changes, 3);
});
