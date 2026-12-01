// @ts-check
// The network's node positions, read back from the GPU as seldom as possible
// (#415). cosmos.gl keeps the layout in a texture; reading it back with
// readPixels waits for everything the GPU has queued, which took 260 ms at
// 2,000 nodes and 790 ms at 5,000 with software WebGL. So a read is kept, and
// used again until the texture changes: cosmos.gl counts every write to it
// (a simulation step, a drag, new positions) in its version.

/**
 * @typedef {{ texture: unknown, version: number, pointCount: number }} TextureKey
 * @typedef {{
 *   getPointPositionTexture: () => (TextureKey | undefined),
 *   getPointPositionsArray: () => Float32Array
 * }} PositionSource
 */

/** @param {PositionSource} graph */
const keyOf = graph => {
  const t = graph.getPointPositionTexture();
  return t ? { texture: t.texture, version: t.version, pointCount: t.pointCount } : null;
};

/**
 * @param {TextureKey | null} a
 * @param {TextureKey | null} b
 */
const sameKey = (a, b) => !!a && !!b && a.texture === b.texture && a.version === b.version && a.pointCount === b.pointCount;

/**
 * A cache of a graph's positions. `get()` reads them back only when they have
 * changed since the last read; `read()` first lets the GPU finish what it has
 * queued (waiting without blocking the page), so the read itself is quick.
 * @param {() => (PositionSource | null)} source the graph (null once it's gone)
 * @param {() => Promise<void>} [gpuIdle] resolves once the GPU has done what's queued
 */
export function createPositionCache(source, gpuIdle = () => Promise.resolve()) {
  /** @type {{ key: TextureKey, positions: Float32Array } | null} */
  let cached = null;
  const cache = {
    // How many reads were made (for tests)
    reads: 0,
    /** Whether a read now would return what's kept */
    fresh() {
      const graph = source();
      return !!graph && !!cached && sameKey(cached.key, keyOf(graph));
    },
    /** The positions now, as [x0, y0, x1, y1, ...] */
    get() {
      const graph = source();
      if (!graph) return new Float32Array(0);
      const key = keyOf(graph);
      if (cached && sameKey(cached.key, key)) return cached.positions;
      const positions = graph.getPointPositionsArray();
      cache.reads++;
      cached = key ? { key, positions } : null;
      return positions;
    },
    /**
     * The positions, once the GPU has caught up.
     * @returns {Promise<Float32Array>}
     */
    async read() {
      if (cache.fresh()) return cache.get();
      await gpuIdle();
      return cache.get();
    }
  };
  return cache;
}

/**
 * Resolves once a WebGL2 context's GPU has finished the work queued so far,
 * polling a fence rather than waiting on it (which would block the page), for
 * at most `limit` milliseconds. cosmos.gl's own async read gives up waiting
 * after a second and then blocks the page (#415).
 * @param {WebGL2RenderingContext | null} gl
 * @param {number} [limit]
 * @returns {Promise<void>}
 */
export function whenGpuIdle(gl, limit = 60000) {
  if (!gl || typeof gl.fenceSync !== 'function') return Promise.resolve();
  const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  if (!sync) return Promise.resolve();
  gl.flush();
  const start = Date.now();
  return new Promise(resolve => {
    const poll = () => {
      const status = gl.isContextLost() ? gl.ALREADY_SIGNALED : gl.clientWaitSync(sync, 0, 0);
      if (status === gl.TIMEOUT_EXPIRED && Date.now() - start < limit) return setTimeout(poll, 16);
      gl.deleteSync(sync);
      resolve();
    };
    poll();
  });
}

// The layout is settled once its alpha (the strength of its forces, which
// cosmos.gl decays by about 0.14% a step from the 0.3 it's started with) is
// below SETTLED_ALPHA, about 1,300 steps or 22 seconds at 60 frames a second;
// or once it has run for LONGEST_LAYOUT_MS, as a slow GPU (software WebGL, say)
// takes far longer to make those steps, and the page is slow while they run.
// (cosmos.gl's own end, alpha below 0.001, is about 4,000 steps.)
export const SETTLED_ALPHA = 0.05;
export const LONGEST_LAYOUT_MS = 30000;

/**
 * Whether a running layout should stop.
 * @param {number} alpha the simulation's alpha now
 * @param {number} elapsed milliseconds the layout has run
 */
export const settled = (alpha, elapsed) => alpha < SETTLED_ALPHA || elapsed >= LONGEST_LAYOUT_MS;
