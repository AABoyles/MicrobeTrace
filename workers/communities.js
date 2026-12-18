// @ts-check
// Communities inside clusters (#586): the Leiden method (src/communities.js) run off the main
// thread, as a large network's communities can take a second or more. The page sends the visible
// network as links over node positions with their weights (src/communities-run.js), and gets each
// node's community back with the modularity.
import { debugTime, serve } from './serve.js';
import { leiden } from '../src/communities.js';

/**
 * @param {{ n: number, src: Int32Array, tgt: Int32Array, weight: Float64Array | null, resolution: number, seed: number }} data
 * @param {(reply: any, transfer?: Transferable[]) => void} post
 */
export function handle(data, post) {
  const start = Date.now();
  const result = leiden(data.n, data.src, data.tgt, data.weight, { resolution: data.resolution, seed: data.seed });
  debugTime('Communities', start);
  post({ community: result.community, count: result.count, modularity: result.modularity, quality: result.quality, start: Date.now() }, [result.community.buffer]);
}

serve(handle);
