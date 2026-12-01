/**
 * Shaders that run once, at startup, to bake textures the programs then only read.
 * (The record patterns are baked by `cutter`, in records.ts.)
 */

/**
 * One tileable noise texture that the paper, the rough hand-cut edges and the ruffled sheets all read.
 *
 *   r, g  smooth fractal noise in [-1, 1]; r has 4 features across the tile and g has 6
 *   b     fine paper grain
 *   a     paper fibres: noise stretched along one axis, then the other, averaged
 *
 * Every lattice repeats after 'period' cells, so the texture tiles without a seam.
 */
export const noiseBake = /* glsl */ `
precision highp float;
in vec2 vUv;
out vec4 outColor;

// A hash of a lattice point to [0, 1).
float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

// Value noise on a lattice that repeats every 'period' cells, with the quintic smoothing curve.
float valueNoise(vec2 p, float period) {
  vec2 cell = floor(p), f = fract(p);
  f = f * f * f * (f * (f * 6. - 15.) + 10.);
  float a = hash(mod(cell, period) + .17);
  float b = hash(mod(cell + vec2(1, 0), period) + .17);
  float c = hash(mod(cell + vec2(0, 1), period) + .17);
  float d = hash(mod(cell + 1., period) + .17);
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

// Four octaves of it, each twice as fine and half as strong. Returns [0, 1).
float fbm(vec2 p, float period) {
  float sum = 0., amplitude = .5;
  for (int i = 0; i < 4; i++) {
    sum += amplitude * valueNoise(p * period, period);
    period *= 2.;
    amplitude *= .5;
  }
  return sum;
}

void main() {
  float grain = fbm(vUv, 64.);
  float fibres = valueNoise(vUv * vec2(256., 32.), 512.) * .5 + valueNoise(vUv.yx * vec2(224., 32.) + 7., 512.) * .5;
  outColor = vec4(fbm(vUv, 4.) * 2. - 1., fbm(fract(vUv + .37), 6.) * 2. - 1., grain, fibres);
}
`;

/**
 * The exact signed distance to each of the four letters, one per channel, negative inside.
 * The outlines come from the CPU as a list of segments in a float texture, 'uSegments': a, b per texel.
 * uRanges[i] is where letter i's segments start and how many there are.
 */
export const letterFieldBake = /* glsl */ `
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uSegments;
uniform vec2 uRanges[4];
uniform vec2 uExtent;        // half size of the area covered, in world units

float polygonSd(vec2 p, int first, int count) {
  float nearestSq = 1e9, inside = 1.;
  for (int i = 0; i < count; i++) {
    vec4 segment = texelFetch(uSegments, ivec2(first + i, 0), 0);
    vec2 a = segment.xy, b = segment.zw, ab = b - a, ap = p - a;
    vec2 toEdge = ap - ab * clamp(dot(ap, ab) / dot(ab, ab), 0., 1.);
    nearestSq = min(nearestSq, dot(toEdge, toEdge));
    // The standard crossing test: flip the sign each time a horizontal ray from p passes through an edge.
    bvec3 crosses = bvec3(p.y >= a.y, p.y < b.y, ab.x * ap.y > ab.y * ap.x);
    if (all(crosses) || all(not(crosses))) inside = -inside;
  }
  return inside * sqrt(nearestSq);
}

void main() {
  vec2 p = (vUv * 2. - 1.) * uExtent;
  outColor = vec4(
    polygonSd(p, int(uRanges[0].x), int(uRanges[0].y)),
    polygonSd(p, int(uRanges[1].x), int(uRanges[1].y)),
    polygonSd(p, int(uRanges[2].x), int(uRanges[2].y)),
    polygonSd(p, int(uRanges[3].x), int(uRanges[3].y)));
}
`;
