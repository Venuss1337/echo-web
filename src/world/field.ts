/**
 * Distance fields for type: how far each pixel of a coverage mask is from the edge of the letters.
 * The arithmetic is plain loops over a few hundred thousand pixels, so it runs in a worker (see
 * measure in bake.ts), and here directly where workers are not to be had.
 */

/**
 * Felzenszwalb and Huttenlocher's linear-time distance transform of one row (or column):
 * the squared distance from each position to the nearest sample, where sample q costs f[q].
 *
 * The distance to q from position x is (x - q)² + f[q], a parabola in x. The result is the lower
 * envelope of those parabolas, found left to right: `v` holds the positions of the parabolas on
 * the envelope and `z` the boundaries between them. `d` receives the output, and `v`, `z` are scratch space.
 */
function distanceTransform1d(f: Float64Array, d: Float64Array, v: Int32Array, z: Float64Array, n: number) {
  const NEAR = -1e20;
  const FAR = 1e20;
  const intersection = (q: number, p: number) => (f[q] + q * q - (f[p] + p * p)) / (2 * q - 2 * p);
  let k = 0;
  v[0] = 0;
  z[0] = NEAR;
  z[1] = FAR;
  for (let q = 1; q < n; q++) {
    let s = intersection(q, v[k]);
    // A new parabola hides the ones it undercuts.
    while (s <= z[k]) {
      k--;
      s = intersection(q, v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = FAR;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    d[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
  }
}

/** Euclidean distance transform of a w by h grid, in place: columns first, then rows, then the square root. */
function distanceTransform(grid: Float64Array, w: number, h: number) {
  const longest = Math.max(w, h);
  const f = new Float64Array(longest), d = new Float64Array(longest), v = new Int32Array(longest), z = new Float64Array(longest + 1);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = grid[y * w + x];
    distanceTransform1d(f, d, v, z, h);
    for (let y = 0; y < h; y++) grid[y * w + x] = d[y];
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) f[x] = grid[y * w + x];
    distanceTransform1d(f, d, v, z, w);
    for (let x = 0; x < w; x++) grid[y * w + x] = Math.sqrt(d[x]);
  }
}

/**
 * Signed distance to the edge of a coverage mask (0 to 255 per pixel), in widths of the picture.
 * Positive inside the letters, negative outside.
 *
 * A pixel the letters cover only partly is an edge pixel: its centre is taken to be (c - 0.5)
 * pixels inside the letter, c being the fraction covered, so antialiased edges keep their subpixel position.
 */
export function field(coverage: Uint8Array, w: number, h: number) {
  const FAR = 1e20;
  const toInside = new Float64Array(w * h);     // distance to the nearest covered pixel, once transformed
  const toOutside = new Float64Array(w * h);    // and to the nearest uncovered one
  for (let i = 0; i < w * h; i++) {
    const c = coverage[i] / 255;
    toInside[i] = c === 1 ? 0 : c === 0 ? FAR : Math.max(0, 0.5 - c) ** 2;
    toOutside[i] = c === 1 ? FAR : c === 0 ? 0 : Math.max(0, c - 0.5) ** 2;
  }
  distanceTransform(toInside, w, h);
  distanceTransform(toOutside, w, h);
  const signed = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) signed[i] = (toOutside[i] - toInside[i]) / w;
  return signed;
}
