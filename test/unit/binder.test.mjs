// @ts-check
// Unit tests for src/binder.js (#616): MTBind connects the form controls in a view to the settings
// store, and MTBind.read and MTBind.write convert a control's value to and from the setting's type.
// The DOM is a small stand-in: a control with a type, a checked state, a dataset, and the event
// listeners it records so that a test can dispatch to them; the color label is made with a fake
// document.createElement. The real MTSettings store is used, so the subscriptions are checked too.
import test from 'node:test';
import assert from 'node:assert';
import { MTBind } from '../../src/binder.js';
import { MTSettings } from '../../src/settings.js';

class FakeControl {
  constructor(tag, type, { setting, on, value = '', checked = false, className = '' } = {}) {
    this.tagName = tag;
    this.type = type;
    this.value = value;
    this.checked = checked;
    this.dataset = { setting, settingOn: on };
    this.className = className;
    this.textContent = '';
    this.nextElementSibling = null;
    this.listeners = new Map();
  }
  get classList() { return { contains: c => this.className.split(' ').includes(c) }; }
  after(node) { this.nextElementSibling = node; }
  addEventListener(type, fn) { if (!this.listeners.has(type)) this.listeners.set(type, new Set()); this.listeners.get(type).add(fn); }
  removeEventListener(type, fn) { this.listeners.get(type)?.delete(fn); }
  count(type) { return this.listeners.get(type)?.size ?? 0; }
  dispatch(type) { for (const fn of this.listeners.get(type) ?? []) fn({ type, target: this }); }
}

// document.createElement is used only for the label beside a color input
globalThis.document = /** @type {any} */ ({ createElement: () => new FakeControl('CODE', 'code', { className: '' }) });

const root = els => /** @type {any} */ ({ querySelectorAll: () => els });
const store = (widgets = {}) => new MTSettings(() => widgets);

test('read gives a checkbox a boolean, a number or range a number (null when empty), and a radio its typed value', () => {
  assert.strictEqual(MTBind.read(new FakeControl('INPUT', 'checkbox', { checked: true })), true);
  assert.strictEqual(MTBind.read(new FakeControl('INPUT', 'number', { value: '3.5' })), 3.5);
  assert.strictEqual(MTBind.read(new FakeControl('INPUT', 'range', { value: '0' })), 0);
  assert.strictEqual(MTBind.read(new FakeControl('INPUT', 'number', { value: '' })), null);
  assert.strictEqual(MTBind.read(new FakeControl('INPUT', 'radio', { value: 'false' })), false);
  assert.strictEqual(MTBind.read(new FakeControl('INPUT', 'radio', { value: 'true' })), true);
  assert.strictEqual(MTBind.read(new FakeControl('INPUT', 'radio', { value: 'cluster' })), 'cluster');
  assert.strictEqual(MTBind.read(new FakeControl('SELECT', 'select-one', { value: 'Country' })), 'Country');
});

test('write shows a plain value as text, and an object or empty value as an empty control', () => {
  const text = new FakeControl('INPUT', 'text');
  MTBind.write(text, 'Kenya');
  assert.strictEqual(text.value, 'Kenya');
  MTBind.write(text, 12);
  assert.strictEqual(text.value, '12');
  MTBind.write(text, false);
  assert.strictEqual(text.value, 'false');
  MTBind.write(text, null);
  assert.strictEqual(text.value, '');
  // A setting from a session file is hostile: an object, even one whose toString throws, must not
  // throw and must not be shown
  const hostile = { toString() { throw new Error('no'); } };
  MTBind.write(text, hostile);
  assert.strictEqual(text.value, '');
  MTBind.write(text, ['a']);
  assert.strictEqual(text.value, '');
});

test('write checks a checkbox by truth, and a radio only when its value is the stored one', () => {
  const box = new FakeControl('INPUT', 'checkbox');
  MTBind.write(box, 1);
  assert.strictEqual(box.checked, true);
  MTBind.write(box, '');
  assert.strictEqual(box.checked, false);
  const yes = new FakeControl('INPUT', 'radio', { value: 'true' });
  const no = new FakeControl('INPUT', 'radio', { value: 'false' });
  MTBind.write(yes, true);
  MTBind.write(no, true);
  assert.strictEqual(yes.checked, true);
  assert.strictEqual(no.checked, false);
});

test('a setting with no stored value takes the checked control\'s value, and is left alone with none checked', () => {
  const widgets = {};
  const settings = store(widgets);
  const yes = new FakeControl('INPUT', 'radio', { setting: 'axis', value: 'true', checked: true });
  const no = new FakeControl('INPUT', 'radio', { setting: 'axis', value: 'false' });
  MTBind(root([yes, no]), settings);
  assert.strictEqual(widgets.axis, true);
  assert.strictEqual(yes.checked, true);

  const other = store({});
  const unchecked = new FakeControl('INPUT', 'radio', { setting: 'mode', value: 'a' });
  MTBind(root([unchecked]), other);
  assert.strictEqual(other.get('mode'), undefined, 'no checked radio means no starting value to store');
});

test('a stored value is shown in the control, over the markup', () => {
  const settings = store({ 'node-radius': 7, 'polygons-show': false, label: 'Saved' });
  const radius = new FakeControl('INPUT', 'range', { setting: 'node-radius', value: '3' });
  const box = new FakeControl('INPUT', 'checkbox', { setting: 'polygons-show', checked: true });
  const label = new FakeControl('INPUT', 'text', { setting: 'label', value: 'Default' });
  MTBind(root([radius, box, label]), settings);
  assert.strictEqual(radius.value, '7');
  assert.strictEqual(box.checked, false);
  assert.strictEqual(label.value, 'Saved');
});

test('a range or number control stores each edit as it is made, a checkbox on change, and a text on input', () => {
  const widgets = { r: 1, c: false, t: '' };
  const settings = store(widgets);
  const range = new FakeControl('INPUT', 'range', { setting: 'r', value: '1' });
  const box = new FakeControl('INPUT', 'checkbox', { setting: 'c' });
  const text = new FakeControl('INPUT', 'text', { setting: 't' });
  MTBind(root([range, box, text]), settings);
  range.value = '42';
  range.dispatch('input');
  assert.strictEqual(widgets.r, 42, 'a range stores a number');
  box.checked = true;
  box.dispatch('input');
  assert.strictEqual(widgets.c, false, 'a checkbox does not listen for input');
  box.dispatch('change');
  assert.strictEqual(widgets.c, true);
  text.value = 'Kenya';
  text.dispatch('input');
  assert.strictEqual(widgets.t, 'Kenya');
});

test('data-setting-on="change" makes a text control wait for the change event', () => {
  const widgets = { t: 'a' };
  const text = new FakeControl('INPUT', 'text', { setting: 't', on: 'change', value: 'a' });
  MTBind(root([text]), store(widgets));
  text.value = 'typing';
  text.dispatch('input');
  assert.strictEqual(widgets.t, 'a');
  text.dispatch('change');
  assert.strictEqual(widgets.t, 'typing');
});

test('a radio stores its value only from the change on the one that is checked', () => {
  const widgets = { axis: false };
  const settings = store(widgets);
  const yes = new FakeControl('INPUT', 'radio', { setting: 'axis', value: 'true' });
  const no = new FakeControl('INPUT', 'radio', { setting: 'axis', value: 'false', checked: true });
  MTBind(root([yes, no]), settings);
  yes.checked = false;
  yes.dispatch('change');
  assert.strictEqual(widgets.axis, false, 'the radio that was left is not the one checked');
  yes.checked = true;
  no.checked = false;
  yes.dispatch('change');
  assert.strictEqual(widgets.axis, true);
});

test('a change to the setting elsewhere, or a reload, updates the control', () => {
  const settings = store({ r: 1 });
  const range = new FakeControl('INPUT', 'range', { setting: 'r', value: '1' });
  MTBind(root([range]), settings);
  settings.set('r', 9);
  assert.strictEqual(range.value, '9');
  settings.set('r', 4);
  settings.reload();
  assert.strictEqual(range.value, '4');
});

test('a color input shows its value in a code label beside it, and the label follows the picker', () => {
  const settings = store({ color: '#123456' });
  const picker = new FakeControl('INPUT', 'color', { setting: 'color', value: '#000000' });
  MTBind(root([picker]), settings);
  assert.strictEqual(picker.value, '#123456');
  const label = picker.nextElementSibling;
  assert.ok(label, 'a label is added after the picker');
  assert.strictEqual(label.textContent, '#123456');
  // The label follows the picker as it moves, but the setting is stored when the picker is closed
  picker.value = '#abcdef';
  picker.dispatch('input');
  assert.strictEqual(label.textContent, '#abcdef');
  assert.strictEqual(settings.get('color'), '#123456');
  picker.dispatch('change');
  assert.strictEqual(settings.get('color'), '#abcdef');
});

test('the function MTBind returns disconnects the listeners and the subscriptions', () => {
  const widgets = { r: 1 };
  const settings = store(widgets);
  const range = new FakeControl('INPUT', 'range', { setting: 'r', value: '1' });
  const disconnect = MTBind(root([range]), settings);
  assert.strictEqual(range.count('input'), 1);
  disconnect();
  assert.strictEqual(range.count('input'), 0);
  range.value = '50';
  range.dispatch('input');
  assert.strictEqual(widgets.r, 1, 'a control that is disconnected stores nothing');
  settings.set('r', 7);
  assert.strictEqual(range.value, '50', 'nor is it updated by the setting');
});
