// @ts-check
// VCF (.vcf, .vcf.gz): the variant calls a mapping pipeline writes (#306). Each sample becomes a
// node with a pseudo-sequence over the file's SNP sites, which the sequence pipeline compares as
// it compares any sequences (see workers/parse-vcf.js for how a call becomes a base and for the
// decisions on indels, filters and missing calls). So this is a composite format that carries
// 'fasta' only. The parse runs in a worker when the page gives a way to run one (`run`).
export const name = 'vcf';
export const label = 'VCF';
export const button = 'VCF';
export const extensions = ['vcf'];
export const carries = ['fasta'];
// What the Files view sets the distance metric to when it is still the untouched default: the
// sequences cover only the variable sites, so SNP counts are the meaningful distance.
export const suggestedMetric = 'snps';

export const matchName = extension => extensions.includes(extension);

export const detect = (text, fileName = '') => {
  const start = text.slice(0, 2000).replace(/^[\s﻿]+/, '');
  if (/^##fileformat=VCF/i.test(start)) return true;
  return extensions.includes(fileName.split('.').pop().toLowerCase()) && /^#CHROM\t|^##/.test(start);
};

// The sequences and warnings of a file's text: { sequences: [{ id, seq }], warnings }
export async function parse(contents, { run = undefined } = {}) {
  const text = String(contents);
  const result = run
    ? await run('workers/parse-vcf.js', text)
    : (await import('../../workers/parse-vcf.js')).parseVcf(text);
  return { sequences: result.samples, warnings: result.warnings };
}

// A gzipped file's text (.vcf.gz, and .vcf.bgz, which is gzip in blocks). Read as a stream so
// that the size is checked as it grows: a few kilobytes can inflate to gigabytes.
export const MAX_TEXT_BYTES = 400 * 1024 * 1024;
export const isGzip = bytes => bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
// `buffer` is the file's bytes, or the File itself (#482).
export async function gunzipText(buffer, maxBytes = MAX_TEXT_BYTES) {
  if (typeof DecompressionStream === 'undefined') throw new Error('this browser cannot unzip gzip files; unzip it first');
  const stream = (buffer instanceof Blob ? buffer : new Blob([buffer])).stream().pipeThrough(new DecompressionStream('gzip'));
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let text = '', size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > maxBytes) {
      reader.cancel();
      throw new Error(`it is larger than ${Math.round(maxBytes / 1048576)} MB once unzipped`);
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}
