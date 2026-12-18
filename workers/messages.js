// @ts-check
// The messages each worker is sent and answers with (#612), as JSDoc typedefs, so
// MT.runWorker's callers are checked against the worker they start. Types only: nothing
// imports this file at run time, and it exports nothing, so it adds no file for the page,
// the service worker or scripts/build-site.js to serve (workers/ is served whole anyway).
//
// A worker's request is the `message` MT.runWorker posts to it; its reply is the first
// message that is not { progress } and not { error } (see workers/AGENTS.md). Those two
// shapes can arrive from any worker, so they are not part of each reply type: MT.runWorker
// handles them (reports the progress, rejects on the error) before it resolves.
// Reply shapes name what the callers read; a worker may add more.

/**
 * A progress report, 0 to 1. Any worker may post these before its reply.
 * @typedef {{ progress: number }} WorkerProgress
 */

/**
 * A failed job. MT.runWorker rejects with the text.
 * @typedef {{ error: string }} WorkerError
 */

/**
 * The files a worker may be sent in place of their text (#482).
 * @typedef {string | Blob} TextOrFile
 */

/**
 * Typed arrays sent as buffers come back as ArrayBuffers (transferred, not cloned).
 * @typedef {{ start: number }} Timed  The Date.now() the reply was posted at, for the "Transit" timings
 */

// ---- Per worker, keyed by the script as MT.runWorker is given it ----

/**
 * @typedef {object} LinkRows  What one metric's rows come to: the pairs within the threshold, or every distance
 * @property {Uint32Array} [source]
 * @property {Uint32Array} [target]
 * @property {Float64Array | Float32Array} [distance]
 * @property {Float32Array} [distances]
 */

/**
 * The job of a distance worker (compute-links.js, compute-allele-links.js): a block of rows
 * of the triangle, for each metric. The rest (sequences, profile, store options) depends on the worker.
 * @typedef {{ metrics: string[], thresholds?: (number | null)[], rowStart: number, rowEnd: number, [more: string]: any }} LinksRequest
 */

/**
 * The request and reply of each worker, by script.
 * @typedef {{
 *   'workers/align-sw.js': { request: { nodes: any[], reference: any, match: number, gap: number, band: number }, reply: { nodes: any } & Timed };
 *   'workers/compute-links.js': { request: LinksRequest, reply: ({ results: LinkRows[] } & Timed) | { stored: boolean, reason?: string, message?: string, [more: string]: any } };
 *   'workers/compute-allele-links.js': { request: LinksRequest, reply: ({ results: LinkRows[] } & Timed) | { stored: boolean, reason?: string, message?: string, [more: string]: any } };
 *   'workers/distance-cache.js': { request: { op?: 'key' | 'scan', [more: string]: any }, reply: { name?: string, missing?: boolean, source?: Uint32Array, target?: Uint32Array, distance?: Float32Array } };
 *   'workers/expand-dm.js': { request: { n: number, tri: Float32Array | Float64Array }, reply: { dm: Float32Array | Float64Array } & Timed };
 *   'workers/compute-nn.js': { request: { n: number, matrix: Float32Array | Float64Array, epsilon: number }, reply: { pairs: ArrayBuffer } & Timed };
 *   'workers/compute-mst.js': { request: { n: number, matrix: Float32Array | Float64Array, epsilon: number }, reply: { pairs: ArrayBuffer } & Timed };
 *   'workers/compute-tree.js': { request: { labels: string[], matrix: Float32Array | Float64Array | number[][], round?: boolean }, reply: ({ tree: any, replaced: { infinite: number, missing: number, example: any, standIn: number } | null } & Timed) };
 *   'workers/compute-directionality.js': { request: { sources: string[], targets: string[], tree: any }, reply: { output: ArrayBuffer } & Timed };
 *   'workers/compute-consensus-distances.js': { request: { consensus: string, subset: string[] }, reply: { dists: ArrayBuffer } & Timed };
 *   'workers/compute-consensus.js': { request: any[], reply: { consensus: string } & Timed };
 *   'workers/compute-ambiguity-counts.js': { request: string[], reply: { counts: ArrayBuffer } & Timed };
 *   'workers/pick-reference.js': { request: { seqs: string[], k?: number, sample?: number }, reply: { index: number } & Timed };
 *   'workers/communities.js': { request: { n: number, src: Int32Array, tgt: Int32Array, weight: Float64Array | null, resolution: number, seed: number }, reply: { community: Int32Array, count: number, modularity: number, quality: number } & Timed };
 *   'workers/heatmap-order.js': { request: { matrix: Float32Array | Float64Array, n: number }, reply: { order: Int32Array } };
 *   'workers/render-alignment.js': { request: { seqs: string[], width: number, height: number, colors: Record<string, string>, showChar: boolean }, reply: { image: { width: number, height: number, pixels: ArrayBuffer } | null } & Timed };
 *   'workers/detect-format.js': { request: { file: TextOrFile, name: string }, reply: { kind: string | null, delimiter: string } };
 *   'workers/parse-fasta.js': { request: TextOrFile, reply: ({ nodes: { id?: string, _id?: string, seq: string, [more: string]: any }[] } & Timed) };
 *   'workers/parse-csv-matrix.js': { request: TextOrFile, reply: { data: any } & Timed };
 *   'workers/parse-links.js': { request: { text: TextOrFile, delimiter: string, field1?: string, field2?: string, [more: string]: any }, reply: { [more: string]: any } };
 *   'workers/parse-profiles.js': { request: { text: TextOrFile, delimiter: string, idColumn?: string }, reply: { [more: string]: any } };
 *   'workers/parse-vcf.js': { request: TextOrFile, reply: { [more: string]: any } };
 *   'workers/spawn-sequences.js': { request: { reference?: string, length?: number, seed?: number, idPrefix?: string, data?: { demographics?: boolean, places?: boolean, dates?: boolean }, [more: string]: any }, reply: { files: Blob[], nodes: Blob } };
 *   'workers/network-statistics.js': { request: { offsets: Uint32Array, targets: Uint32Array, sample?: number, seed?: number }, reply: { betweenness: Float64Array, closeness: Float64Array, eccentricity: Int32Array, eigenvector: Float64Array, pageRank: Float64Array, clustering: Float64Array, averageClustering: number | null, diameter: number | null, averagePathLength: number | null, sources: number, connected: number, exact: boolean } };
 *   'workers/threshold-sweep.js': { request: { [more: string]: any }, reply: { thresholds: Float64Array, links: Float64Array, clusters: Uint32Array, largest: Uint32Array, singletons: Uint32Array, nodes: number, unmeasured: number } };
 * }} WorkerProtocol
 */

/**
 * What MT.runWorker is sent for a script; anything for a script this file doesn't know.
 * @template {string} S
 * @typedef {S extends keyof WorkerProtocol ? WorkerProtocol[S]['request'] : any} WorkerRequest
 */

/**
 * What MT.runWorker resolves with for a script.
 * @template {string} S
 * @typedef {S extends keyof WorkerProtocol ? WorkerProtocol[S]['reply'] : any} WorkerReply
 */

export {};
