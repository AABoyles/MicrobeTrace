// Unit tests for src/session-file.js (#616): a session saved as gzip (#483) is taken as gzip by
// its first bytes, and its text and the format to open it as come from the name inside the .gz.
import test from 'node:test';
import assert from 'node:assert';
import zlib from 'node:zlib';
import { isGzipFile, readGzipSession } from '../../src/session-file.js';

const gz = text => new Uint8Array(zlib.gzipSync(Buffer.from(text, 'utf8')));

test('a file is gzip by its first two bytes, whatever its name', async () => {
  assert.strictEqual(await isGzipFile(new Blob([gz('{}')])), true);
  assert.strictEqual(await isGzipFile(new Blob(['{"not": "gzip"}'])), false);
  assert.strictEqual(await isGzipFile(new Blob([])), false);
  // One byte of the magic is not enough
  assert.strictEqual(await isGzipFile(new Blob([new Uint8Array([0x1f])])), false);
});

test('the session text and the microbetrace format come from a .microbetrace.gz', async () => {
  const file = new File([gz('{"format": 2}')], 'session.microbetrace.gz');
  assert.deepStrictEqual(await readGzipSession(file), { text: '{"format": 2}', extension: 'microbetrace' });
});

test('a .hivtrace.gz is opened as HIV-TRACE, in any case', async () => {
  const file = new File([gz('ID,SEQ')], 'Run.HIVTRACE.GZ');
  assert.deepStrictEqual(await readGzipSession(file), { text: 'ID,SEQ', extension: 'hivtrace' });
});

test('a file with no .gz to take off is read as microbetrace', async () => {
  const file = new File([gz('x')], 'plain');
  assert.strictEqual((await readGzipSession(file)).extension, 'microbetrace');
});

test('a file that is not gzip is refused in words the user can read, with its name', async () => {
  const file = new File(['not gzip at all'], 'broken.microbetrace.gz');
  await assert.rejects(readGzipSession(file), error => {
    assert.match(error.message, /^"broken\.microbetrace\.gz" was not opened: .+\.$/);
    return true;
  });
});
