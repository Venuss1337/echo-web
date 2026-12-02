/**
 * One sleeve in a wall, looked into. Sheet 0 is the wall, with the sleeve's window cut in it
 * (and the visitor's cuts, and the lines of type cut into the wall). Sheets 1 .. REC_N are the
 * record's own sheets, standing behind the window.
 *
 * Two records can be on at once: A and B, with a morph from one to the other. The change
 * arrives from the light outward, so the deep sheets are recut first.
 */

import { prelude } from './prelude';
import { records, baked } from './records';
import { march, oneLight, plain } from './march';
import { panelChunk } from './panels';

export const record = /* glsl */ `
${prelude}
${records}
${baked}
${oneLight}
${panelChunk}
uniform float uSleeveScale;   // half size of the sleeve in world units
uniform float uSpill;         // how strongly the application's own light spills onto the wall around its window
uniform float uSpin;          // turns the pattern, in radians
#define THICK
#define SPILL
#define LEAK
#define COUNT (REC_N + 1)
#define H_V .12               // gap between the record's sheets, in sleeve units

float zAt(int k) { return k == 0 ? 0. : .10 + float(k - 1) * H_V * uSleeveScale; }

float mixAt(int k) {
  // The change arrives from the light outward: deep sheets are recut first.
  float depthFraction = float(k) / float(COUNT);
  return smoothstep(0., 1., uMorph * 1.9 - (1. - depthFraction) * .9);
}

float holeSd(vec2 p) { return sdBox(p - uHole.xy, uHole.zw); }
float panelHole(vec2 p) { return holeSd(p); }

// The wall: a window a little larger than the sleeve, plus anything cut into it.
float wallSd(vec2 p) {
  float sd = sdBox(p - uHole.xy, uHole.zw * 1.1);
  if (uCutOpen > .001) sd = min(sd, cutSd(p));
  if (uWallTextOn.y > 0.) sd = min(sd, -wallTextSd(1, p));
  return sd;
}

// A point on the wall as seen from inside the sleeve, where the sleeve is [-1, 1].
vec2 sleeveSpace(vec2 p) { return rot(uSpin) * ((p - uHole.xy) / uSleeveScale); }

float sheetAt(int k, vec2 p) {
  if (k == 0) return wallSd(p);
  float sheet = float(k - 1);
  vec2 q = sleeveSpace(p);
  float morph = mixAt(k);
  // Only evaluate both records where they are really mixed.
  float sd;
  if (morph < .002) sd = bakedRecordSd(uKindA, sheet, q);
  else if (morph > .998) sd = bakedRecordSd(uKindB, sheet, q);
  else sd = mix(bakedRecordSd(uKindA, sheet, q), bakedRecordSd(uKindB, sheet, q), morph);
  float rippleDent = uPulseN > 0 ? rippleHeight(p, zAt(k) * 2.) * .17 / uSleeveScale : 0.;
  return (sd - rippleDent) * uSleeveScale;
}

float occluderSd(int k, vec2 p) {
  if (k == 0) return min(sdBox(p - uHole.xy, uHole.zw * 1.1), min(uCutOpen > .001 ? cutSd(p) : 1., uWallTextOn.y > 0. ? -wallTextSd(1, p) : 1.));
  float sheet = float(k - 1);
  vec2 q = sleeveSpace(p);
  return mix(bakedRecordSd(uKindA, sheet, q), bakedRecordSd(uKindB, sheet, q), mixAt(k)) * uSleeveScale;
}

float distAt(int k, vec2 p) {
  float sheet = float(max(k - 1, 0));
  vec2 q = sleeveSpace(p);
  return mix(recordLightDistance(uKindA, sheet, q), recordLightDistance(uKindB, sheet, q), mixAt(k));
}

// The application's window gives off its own light onto the wall around it.
float spill(int k, vec2 p, float z) {
  if (k > 0) return 0.;
  float d = sdBox(p - uPanelRect[0].xy, uPanelRect[0].zw);
  return uPanelParams[0].z * (.062 * exp(-max(d, 0.) * 2.4) + .052 * exp(-max(d, 0.) * .7)) * uSpill;
}

float boardAt(int k, vec2 p) { return wallSd(p); }

// Light around the visitor's cuts, and around the line of type that is cut into the wall.
float leak(int k, vec2 p) {
  float light = 0.;
  if (uCutOpen > .001) {
    float distToCut = max(cutSd(p), 0.);
    light = k == 0 ? .05 * exp(-distToCut / .05) : .72 * exp(-distToCut / .30);
  }
  if (uWallTextOn.y > 0.) {
    float distToText = max(-wallTextSd(1, p), 0.);
    light += k == 0 ? .05 * exp(-distToText / .05) : .60 * exp(-distToText / .16);
  }
  return light;
}

float thickAt(int k) { return k == 0 ? .095 : 0.; }

// The lamp at the back, in the colour of the record it will be.
vec3 floorAt(vec2 p) {
  vec2 q = sleeveSpace(p);
  float morph = mixAt(COUNT);
  float s = mix(recordLightDistance(uKindA, float(REC_N), q), recordLightDistance(uKindB, float(REC_N), q), morph);
  return lightRamp(morph, clamp(1.22 - .95 * s, .42, 1.22)) * (1.55 - .42 * min(s, 2.)) * uGlow;
}
${plain}
${march}
`;
