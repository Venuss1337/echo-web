/**
 * The cut patterns, one per record.
 *
 * A record is a stack of REC_N sheets. Sheet 0 is the front one; the last is nearest the light.
 * Each sheet has a hole, and the holes shrink toward the back, so that looking in you see a tunnel
 * lit from its far end. The shape of the hole is what gives each record its character:
 *
 *   0  Low Sun      a sun disc above ridges of land
 *   1  Undertow     a channel that narrows into a wave
 *   2  Stairwell    square landings, each turned a little from the last
 *   3  Bloom Count  petals, each layer turned by the golden angle
 *   4  Arcade       arches down a corridor that bends
 *   5  Air          curtains at an open window. Whatever comes in off the radio. They never hold still
 *
 * Patterns are written in the sleeve's local space, where the sleeve is [-1, 1] on both axes.
 * `sheet` below is the sheet index i, and f = i / (REC_N - 1) is how far back it is, 0 to 1.
 */

import { SHEETS_PER_RECORD } from '../records';
import { prelude } from './prelude';

export const records = /* glsl */ `
#define REC_N ${SHEETS_PER_RECORD}

// Undertow: the channel's centre line (x) and half height (y) at horizontal position x.
vec2 undertowChannel(float sheet, float x) {
  float f = sheet / float(REC_N - 1);
  float centre = .34 * sin(x * 1.25 + sheet * .155 + .4) * (1. - .25 * f) + .16 * sin(x * 2.6 - sheet * .11) * (1. - f) - .04 * f + .10 * x * f;
  // Toward the back the channel pinches shut around x = 0.52.
  float pinch = .16 + .84 * smoothstep(0., 1.25, abs(x - .52 + .30 * f));
  float halfHeight = mix(1.16, .055, pow(f, .62)) * mix(1., pinch, f) + .045 * sin(x * 4.2 + sheet * .9) * (1. - f);
  return vec2(centre, halfHeight);
}

// Air: a vertical band whose centre (x) and half width (y) drift with time.
vec2 airChannel(float sheet, float y) {
  float f = sheet / float(REC_N - 1);
  float t = uTime;
  float centre = .34 + .22 * sin(y * 1.05 + sheet * .17 + t * .62) * (1. - .45 * f) + .07 * sin(y * 2.9 - sheet * .26 + t * 1.05) * (1. - f);
  float halfWidth = mix(2.35, .065, pow(f, .56)) * (1. + .15 * sin(y * 1.8 - sheet * .37 + t * .9)) + .045 * sin(y * 5.2 + sheet * 1.27 + t * 1.5) * (1. - f);
  return vec2(centre, halfWidth);
}

// Where the light of each pattern sits on a given sheet. Undertow and Air use recordLightDistance instead.
vec2 recordCentre(int kind, float sheet) {
  float f = sheet / float(REC_N - 1);
  if (kind == 0) return vec2(.06, .16);
  if (kind == 2) return vec2(.10 * f, -.04 * f) + .10 * f * vec2(cos(sheet * .4), sin(sheet * .4));
  if (kind == 3) return vec2(-.05 + .12 * f, .06 * f);
  if (kind == 4) return vec2(.30 * sin(sheet * .17 + .3) * f, -.10);
  if (kind == 5) return vec2(.34, 0.);
  return vec2(0.);
}

// Low Sun: ridges under a sky of halos. Paper is outside the halo, or below the ridge line.
float lowSunSd(float sheet, vec2 p) {
  float f = sheet / float(REC_N - 1);
  vec2 sun = vec2(.06, .16);
  vec2 n = noiseAt(p * .09 + vec2(sheet * .031, -sheet * .017));
  // The halo shrinks toward the back, and its edge is torn by noise near the front.
  float halo = length((p - sun) * vec2(1., 1.03)) - mix(2.5, .37, pow(f, .56)) + n.x * mix(.26, 0., sqrt(f));
  // The land rises toward the back.
  float lift = mix(-1.12, -.17, pow(f, .78));
  vec2 r = noiseAt(vec2(p.x * mix(.085, .16, f) + sheet * .137, sheet * .0713));
  vec2 r2 = noiseAt(vec2(p.x * .33 + sheet * .31, sheet * .041 + .3));
  float ridge = lift + mix(.30, .13, f) * r.x + .05 * r2.y - .10 * (1. - f) * sin(p.x * 1.4 + sheet * .9);
  return max(halo, (ridge - p.y) * .86);
}

// Air: curtains at an open window.
float airSd(float sheet, vec2 p) {
  vec2 channel = airChannel(sheet, p.y);
  return (abs(p.x - channel.x) - channel.y) * .84;
}

// The signed distance of one sheet of one record, for the record's pattern 'kind'.
float recordSd(int kind, float sheet, vec2 p) {
  float f = sheet / float(REC_N - 1);
  if (kind == 0) return lowSunSd(sheet, p);
  if (kind == 1) { // Undertow
    vec2 channel = undertowChannel(sheet, p.x);
    return (abs(p.y - channel.x) - channel.y) * .80;
  }
  if (kind == 2) { // Stairwell: a square, turned a little more on each sheet
    vec2 q = rot(sheet * .112) * (p - recordCentre(2, sheet));
    float halfSide = mix(1.62, .10, pow(f, .60));
    return sdBox(q, vec2(halfSide));
  }
  if (kind == 3) { // Bloom Count: four petals, each layer turned by a quarter of the golden angle (2.39996 rad)
    vec2 q = p - recordCentre(3, sheet);
    float angle = atan(q.y, q.x) + sheet * 2.39996 * .25;
    float radius = mix(1.72, .13, pow(f, .62));
    float petal = abs(cos(angle * 4.));
    return (length(q) - radius * (.80 + .30 * sqrt(petal + .02))) * .78;
  }
  if (kind == 4) { // Arcade: an arch, round on top, with a floor
    vec2 q = p - recordCentre(4, sheet);
    float halfWidth = mix(1.50, .20, pow(f, .55));
    float springHeight = mix(.30, .02, f);          // where the straight sides turn into the curve
    float arch = q.y > springHeight ? length(q - vec2(0., springHeight)) - halfWidth : abs(q.x) - halfWidth;
    float floorY = mix(-1.25, -.26, pow(f, .70));
    return max(arch, floorY - p.y);
  }
  return airSd(sheet, p);
}

// How far p is from the middle of a record's light on this sheet. The glow falls off with it.
// Undertow's light is a long horizontal streak and Air's a vertical one, so they are squashed.
float recordLightDistance(int kind, float sheet, vec2 p) {
  if (kind == 1) {
    vec2 channel = undertowChannel(sheet, p.x);
    return length(vec2((p.x - .50) * .72, abs(p.y - channel.x)));
  }
  if (kind == 5) {
    vec2 channel = airChannel(sheet, p.y);
    return length(vec2((p.x - channel.x) * 1.3, p.y * .40));
  }
  return length(p - recordCentre(kind, sheet));
}

// Each sheet is baked into a texture over a square that gets smaller toward the back, since the hole does.
float bakeExtent(float sheet) { return mix(2.8, 1.9, sheet / float(REC_N - 1)); }
`;

/**
 * The same patterns, already cut: one layer of an array texture per sheet, five records of
 * REC_N layers each. Reading a baked value is far cheaper than evaluating the pattern for every
 * sheet of every pixel. Air is never baked, since it moves.
 */
export const baked = /* glsl */ `
uniform highp sampler2DArray uRecs;
float bakedRecordSd(int kind, float sheet, vec2 p) {
  if (kind == 5) return airSd(sheet, p);
  float extent = bakeExtent(sheet);
  return textureLod(uRecs, vec3(p / extent * .5 + .5, float(kind * REC_N) + sheet), 0.).r;
}
`;

/** Writes one sheet of one record into the array texture. Run once per sheet by Baker.records. */
export const cutter = /* glsl */ `
${prelude}
${records}
uniform int uKind;
uniform float uSheet;
void main() {
  float extent = bakeExtent(uSheet);
  outColor = vec4(recordSd(uKind, uSheet, (vUv * 2. - 1.) * extent), 0., 0., 1.);
}
`;
