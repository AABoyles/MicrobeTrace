// Saving in place and opening with the File System Access API (#493): src/file-access.js, with
// the pickers and handles faked. The page's use of it is in test/e2e/file-access.spec.js.
// Run with: npm test
import test from 'node:test';
import assert from 'node:assert';
import { canPickSave, canPickOpen, saveTypes, pickSaveFile, pickOpenFile, mayWrite, writeHandle, rememberFile, fileOf, forgetFile } from '../../src/file-access.js';

const abort = () => Object.assign(new Error('aborted'), { name: 'AbortError' });

function fakeHandle(name, { permission = 'granted', grant = true, failWrite = false } = {}) {
  const handle = {
    kind: 'file', name, written: null, aborted: false, asked: 0,
    queryPermission: async () => permission,
    requestPermission: async () => { handle.asked++; return grant ? 'granted' : 'denied'; },
    getFile: async () => new Blob(['x']),
    createWritable: async () => {
      const parts = [];
      return {
        write: async data => { if (failWrite) throw new Error('disk full'); parts.push(data); },
        close: async () => { handle.written = await new Blob(parts).text(); },
        abort: async () => { handle.aborted = true; }
      };
    }
  };
  return handle;
}

test('the API is used only where the browser has it', () => {
  assert.strictEqual(canPickSave({}), false);
  assert.strictEqual(canPickOpen({}), false);
  assert.strictEqual(canPickSave({ showSaveFilePicker() {} }), true);
  assert.strictEqual(canPickOpen({ showOpenFilePicker() {} }), true);
});

test('the save picker is offered the kind of file being saved', () => {
  assert.deepStrictEqual(saveTypes('a.microbetrace'), [{ description: 'MicrobeTrace session', accept: { 'application/json': ['.microbetrace'] } }]);
  assert.deepStrictEqual(saveTypes('a.microbetrace.gz')[0].accept, { 'application/gzip': ['.gz'] });
  assert.deepStrictEqual(saveTypes('a.hivtrace')[0].accept, { 'application/json': ['.hivtrace'] });
});

test('closing a picker is not an error; other failures are', async () => {
  const handle = fakeHandle('a.microbetrace');
  let asked = null;
  assert.strictEqual(await pickSaveFile('a.microbetrace', { showSaveFilePicker: async o => { asked = o; return handle; } }), handle);
  assert.strictEqual(asked.suggestedName, 'a.microbetrace');
  assert.strictEqual(await pickSaveFile('a.microbetrace', { showSaveFilePicker: async () => { throw abort(); } }), null);
  await assert.rejects(pickSaveFile('a', { showSaveFilePicker: async () => { throw new TypeError('bad'); } }), TypeError);
  assert.strictEqual(await pickOpenFile({ showOpenFilePicker: async () => { throw abort(); } }), null);
  const opened = await pickOpenFile({ showOpenFilePicker: async () => [handle] });
  assert.strictEqual(opened.handle, handle);
  assert.strictEqual(await opened.file.text(), 'x');
});

test('a file is written only once allowed, and a failed write is abandoned', async () => {
  const ok = fakeHandle('a.microbetrace');
  await writeHandle(ok, new Blob(['{"a":1}']));
  assert.strictEqual(ok.written, '{"a":1}');
  assert.strictEqual(ok.asked, 0);
  // A file that was opened, not saved: the user is asked
  const opened = fakeHandle('b.microbetrace', { permission: 'prompt' });
  assert.strictEqual(await mayWrite(opened), true);
  assert.strictEqual(opened.asked, 1);
  const refused = fakeHandle('c.microbetrace', { permission: 'prompt', grant: false });
  await assert.rejects(writeHandle(refused, 'x'), e => e.forUser && /not allowed to write to "c\.microbetrace"/.test(e.message));
  assert.strictEqual(refused.written, null);
  const full = fakeHandle('d.microbetrace', { failWrite: true });
  await assert.rejects(writeHandle(full, 'x'), e => e.forUser && /"d\.microbetrace" could not be written: disk full/.test(e.message));
  assert.strictEqual(full.aborted, true);
  assert.strictEqual(full.written, null);
});

test('a session remembers its file, and another session does not have it', () => {
  const one = {}, two = {};
  const plain = fakeHandle('one.microbetrace'), packed = fakeHandle('two.microbetrace.gz');
  rememberFile(one, plain);
  rememberFile(two, packed);
  assert.deepStrictEqual(fileOf(one), { handle: plain, format: 'microbetrace', compress: false });
  assert.deepStrictEqual(fileOf(two), { handle: packed, format: 'microbetrace', compress: true });
  assert.strictEqual(fileOf({}), null);
  forgetFile(one);
  assert.strictEqual(fileOf(one), null);
  // Not a writable handle (a session file can't make one): nothing is remembered
  rememberFile(one, { name: 'x.microbetrace' });
  assert.strictEqual(fileOf(one), null);
});
