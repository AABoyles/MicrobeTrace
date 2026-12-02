// VCF files (#306): detection, pseudo-sequences from SNPs, skipped sites, genotypes and limits.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import * as vcf from '../../src/formats/vcf.js';
import { parseVcf } from '../../workers/parse-vcf.js';
import { detectFormat, guessByName } from '../../src/formats/index.js';

globalThis.Papa = createRequire(import.meta.url)('papaparse');
const fixture = name => fs.readFileSync(new URL('../e2e/fixtures/' + name, import.meta.url), 'utf8');
const HEAD = '##fileformat=VCFv4.2\n#CHROM\tPOS\tID\tREF\tALT\tQUAL\tFILTER\tINFO\tFORMAT\tA\tB\n';

test('detects the fileformat line, or #CHROM with a .vcf name', () => {
  assert.strictEqual(detectFormat(fixture('outbreak.vcf'), 'x.txt').kind, 'vcf');
  assert.strictEqual(detectFormat('﻿##fileformat=VCFv4.3\n', 'x.txt').kind, 'vcf');
  assert.strictEqual(detectFormat('#CHROM\tPOS\n', 'x.vcf').kind, 'vcf');
  assert.notStrictEqual(detectFormat('#CHROM\tPOS\n', 'x.txt').kind, 'vcf');
  assert.strictEqual(guessByName('x.vcf'), 'vcf');
  assert.deepStrictEqual(vcf.carries, ['fasta']);
});

test('samples become pseudo-sequences over SNP sites; indels and filtered sites are skipped and counted', () => {
  const r = parseVcf(fixture('outbreak.vcf'));
  assert.deepStrictEqual(r.samples, [
    { id: 'S1', seq: 'ACGNA' }, { id: 'S2', seq: 'GCAGA' }, { id: 'S3', seq: 'GTCTA' }, { id: 'S4', seq: 'ATGGC' }
  ]);
  assert.strictEqual(r.skipped.indel, 1);
  assert.strictEqual(r.skipped.filtered, 1);
  const text = r.warnings.join('\n');
  assert.match(text, /4 samples at 5 SNP sites/);
  assert.match(text, /1 indel/);
  assert.match(text, /1 sites that did not PASS/);
  assert.match(text, /1 missing genotype calls were read as N/);
});

test('diploid calls: homozygous, heterozygous (IUPAC), phased, and missing or partly missing (N); "." filter passes', () => {
  const r = parseVcf(fixture('diploid.vcf'));
  assert.deepStrictEqual(r.samples, [{ id: 'D1', seq: 'AY' }, { id: 'D2', seq: 'GN' }, { id: 'D3', seq: 'RN' }]);
});

test('the format gives sequences and warnings, from text or through a runner', async () => {
  const direct = await vcf.parse(fixture('outbreak.vcf'));
  assert.strictEqual(direct.sequences.length, 4);
  assert.ok(direct.warnings.length);
  let ran;
  const viaRun = await vcf.parse('x', { run: async (script, text) => { ran = [script, text]; return { samples: [{ id: 'a', seq: 'A' }], warnings: [] }; } });
  assert.deepStrictEqual(ran, ['workers/parse-vcf.js', 'x']);
  assert.deepStrictEqual(viaRun.sequences, [{ id: 'a', seq: 'A' }]);
});

test('duplicate sample names, CRLF lines and a BOM are tolerated', () => {
  const text = '﻿' + (HEAD + '1\t1\t.\tA\tG\t.\tPASS\t.\tGT\t0\t1\n').replace(/\n/g, '\r\n').replace('\tA\tB', '\tA\tA');
  assert.deepStrictEqual(parseVcf(text).samples.map(s => s.id), ['A', 'A_2']);
});

test('malformed or empty files say why', () => {
  assert.throws(() => parseVcf('##fileformat=VCFv4.2\n'), /no #CHROM/);
  assert.throws(() => parseVcf('#CHROM\tPOS\tID\tREF\tALT\tQUAL\tFILTER\tINFO\n'), /no sample columns/);
  assert.throws(() => parseVcf(HEAD), /no SNP sites/);
  assert.throws(() => parseVcf(HEAD + '1\t1\t.\tAT\tA\t.\tPASS\t.\tGT\t0\t1\n'), /no SNP sites to compare: 1 indel/);
  assert.throws(() => parseVcf(HEAD + '1\t1\t.\tA\tG\t.\tPASS\t.\tDP\t5\t6\n'), /no GT/);
  assert.throws(() => parseVcf('1\t1\t.\tA\tG\t.\tPASS\t.\tGT\t0\t1\n'), /before the #CHROM/);
});

test('work is bounded by samples and by sample-by-site calls, and the message says so', () => {
  const body = HEAD + '1\t1\t.\tA\tG\t.\tPASS\t.\tGT\t0\t1\n1\t2\t.\tA\tG\t.\tPASS\t.\tGT\t0\t1\n';
  assert.throws(() => parseVcf(body, { maxCells: 3 }), /at most 3 sample-by-site calls/);
  assert.throws(() => parseVcf(body, { maxSamples: 1 }), /at most 1 can be read/);
});

test('a gzipped file is unzipped, and one that inflates past the limit is refused', async () => {
  const gz = zlib.gzipSync(fixture('outbreak.vcf'));
  assert.ok(vcf.isGzip(gz));
  const text = await vcf.gunzipText(gz);
  assert.strictEqual(text, fixture('outbreak.vcf'));
  await assert.rejects(() => vcf.gunzipText(gz, 100), /larger than/);
});
