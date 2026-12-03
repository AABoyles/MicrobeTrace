// @ts-check
// cssnano is an ES module; require() gives the function its default export (Node 26 requires ESM as is).
const cssnano = /** @type {(options: { preset: string }) => import('postcss').Plugin} */ (/** @type {unknown} */ (require('cssnano')));

module.exports = {
    plugins: [
        cssnano({
            preset: 'default',
        }),
    ],
};
