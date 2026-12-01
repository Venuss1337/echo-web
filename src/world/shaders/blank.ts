/**
 * One blank sheet, with four more behind it, and a lamp behind those. The compact edition's
 * card stands in front (as a panel), and anything the visitor cuts goes through all five sheets.
 */

import { prelude } from './prelude';
import { march, oneLight } from './march';
import { panelChunk } from './panels';

export const blank = /* glsl */ `
${prelude}
${oneLight}
${panelChunk}
#define THICK
#define LEAK
#define NF 5
#define COUNT NF

float zAt(int k) { return float(k) * .11; }
float mixAt(int k) { return 0.; }
float holeSd(vec2 p) { return 1.; }
float panelHole(vec2 p) { return 1.; }

// Each sheet is cut a little narrower than the one in front, so that a cut has stepped walls.
float steppedCutSd(int k, vec2 p) { return uCutOpen > .001 ? min(1., cutSd(p) + .016 * float(k)) : 1.; }

float sheetAt(int k, vec2 p) {
  float rippleDent = uPulseN > 0 ? rippleHeight(p, zAt(k)) * .12 : 0.;
  return steppedCutSd(k, p) - rippleDent;
}
float occluderSd(int k, vec2 p) { return steppedCutSd(k, p); }
float distAt(int k, vec2 p) { return 9.; }
float leak(int k, vec2 p) {
  if (uCutOpen < .001) return 0.;
  float distToCut = max(cutSd(p), 0.);
  return k == 0 ? .05 * exp(-distToCut / .06) : (.24 + .11 * float(k)) * exp(-distToCut / .16);
}
float boardAt(int k, vec2 p) { return sheetAt(k, p); }
float thickAt(int k) { return .03; }
vec3 floorAt(vec2 p) { return lightRamp(0., .86) * 1.25 * uGlow; }
float veilAt(int k, float t) { return 1.; }
float fillAt(int k) { return 0.; }
vec3 finish(vec3 c, vec3 ro, vec3 rd, float px) { return c; }
${march}
`;
