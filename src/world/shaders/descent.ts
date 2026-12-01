/**
 * The descent: the cover, the canyon behind it, and the valley at the end.
 *
 * Sheet indices, front to back:
 *
 *   0 .. NF-1       the cover: NF boards with ECHO cut through them, each hole a step larger
 *                   than the one behind it, so the letters have stepped walls
 *   NF ..           the canyon: NC rings of paper, each a hole around a centre line that bends.
 *                   Three groups of WN sheets are spliced in between rings: the words that hang in
 *                   the canyon ("Somewhere on your drive..."). The first sheet of a group is the
 *                   word itself; the rest are echoes of it, further back and glowing
 *   last NV sheets  the valley: one Low Sun record (the first record), at the end of the canyon
 *
 * The camera flies in along the canyon, so most of the work here is to find which sheet is which.
 */

import { canyon } from '../canyon';
import { prelude } from './prelude';
import { records } from './records';
import { march, oneLight } from './march';

export const descent = /* glsl */ `
${prelude}
${records}
${oneLight}
uniform sampler2D uLetterField;   // signed distance to each of the four letters E, C, H, O: one channel each
uniform float uBend;              // 0: the canyon sways gently, 1: it winds in an S, as it does on the way down
uniform float uRim;               // after dark the letters are the lamp, and light the steps around them
uniform float uLines;             // how much of the cutting pattern has been drawn, 0 to about 1.2
uniform float uLineFloor;         // the pattern is only drawn above this height
uniform vec2 uLetter[4];          // middle of each letter
uniform vec3 uInk;                // colour of the cutting pattern's lines
uniform vec4 uOpen;               // how far each letter has been cut open, 0 closed to 1 open
uniform float uOGrow;             // the O keeps widening after it is open, as you reach it
uniform sampler2D uCanyonText[3];
uniform vec4 uCanyonTextBox[3];   // x: the ring the words hang in front of; y, z: half width and height; w: the blade, 0 uncut, 1 cut, 2 cut away
uniform vec2 uSource;             // centre of the O: where the light comes out

#define THICK
#define LEAK
#define WORDS
#define NF ${canyon.boards}                      // boards on the cover
#define NC ${canyon.rings}                     // rings in the canyon
#define NV REC_N                  // sheets in the valley
#define WN ${canyon.sheetsPerWord}                      // sheets for each hanging word: the word and three echoes
#define COUNT (NF + NC + NV + ${canyon.words} * WN)
#define Z_C ${canyon.firstRingZ}                   // depth of the first ring
#define H_C ${canyon.ringGap}                  // gap between rings
#define Z_V (Z_C + float(NC) * H_C + ${canyon.valleyOffset})   // depth of the valley's first sheet
#define H_V ${canyon.valleyGap}                   // gap between the valley's sheets

// How far each board of the cover stands back from the letters.
float stepAt(int k) { return k == 0 ? .600 : k == 1 ? .430 : k == 2 ? .310 : k == 3 ? .220 : k == 4 ? .150 : k == 5 ? .052 : 0.; }

// Which hanging word, if any, sheet k belongs to. The sheets of word i start at ring uCanyonTextBox[i].x,
// shifted along by the WN sheets of each word before it.
int wordAt(int k) {
  for (int i = 0; i < 3; i++) {
    int first = NF + int(uCanyonTextBox[i].x) + i * WN;
    if (k >= first && k < first + WN) return i;
  }
  return -1;
}
// Which echo of its word sheet k is: 0 is the word, 1 to 3 the echoes behind it.
int echoAt(int k, int word) { return k - (NF + int(uCanyonTextBox[word].x) + word * WN); }
// Which ring of the canyon sheet k is, not counting the sheets that are words.
int ringAt(int k) {
  int ring = k - NF;
  int wordSheetsBefore = 0;
  for (int i = 0; i < 3; i++) wordSheetsBefore += clamp(k - (NF + int(uCanyonTextBox[i].x) + i * WN), 0, WN);
  return ring - wordSheetsBefore;
}

float zAt(int k) {
  if (k < NF) return float(k) * ${canyon.boardGap};
  int word = wordAt(k);
  // A word hangs a little in front of its ring, and each echo is further back.
  if (word >= 0) return Z_C + (uCanyonTextBox[word].x - .85 + .25 * float(echoAt(k, word))) * H_C;
  int ring = ringAt(k);
  if (ring < NC) return Z_C + float(ring) * H_C;
  return Z_V + float(ring - NC) * H_V;
}

// The centre line of the canyon at depth z. Must match World.centre, which the camera follows.
// Interpolates, by uBend, between a gentle sway and the full S-bend.
vec2 canyonCentre(float z) {
  float u = z - Z_C;
  vec2 sway = vec2(.30 * sin(u * .30), -.20 * sin(u * .37)) * smoothstep(1., 7., u);
  vec2 bend = vec2(1.15 * sin(u * .47), .55 * sin(u * .62 + .4) - .21) * smoothstep(.2, 3.2, u) * (1. - smoothstep(9.4, 12.4, u));
  return uSource + mix(sway, bend, uBend);
}
vec2 valleyCentre() { return canyonCentre(Z_V) + vec2(-.02, -.06); }

// The cover boards, without ripples or the visitor's cuts. The hole is the union of the four
// letters, grown by the step this board stands back, and roughened like hand-cut paper near the front.
float frontBoardSd(int k, vec2 p) {
  float sheet = float(k);
  float depthFraction = sheet / float(NF - 1);
  vec2 n2 = noiseAt(p * .10 + vec2(sheet * .011, -sheet * .007));
  float roughness = n2.x + .4 * n2.y;
  // rgba: distance to each of the four letters. Every letter is cut on its own time.
  vec4 distToLetter = textureLod(uLetterField, p / uSheetExtent * .5 + .5, 0.);
  vec4 opened = distToLetter - (uOpen - 1.);
  float hole = min(min(opened.x, opened.y), min(opened.z, opened.w - uOGrow));
  // The steps grow outward as the letters open.
  float stairStep = stepAt(k) * smoothstep(.55, 1.15, (uOpen.x + uOpen.y + uOpen.z + uOpen.w) * .25 + .15);
  return hole - stairStep + roughness * mix(.085, 0., pow(depthFraction, .6));
}
float frontBoardWithCutsSd(int k, vec2 p) {
  float sd = frontBoardSd(k, p);
  if (uPulseN > 0) sd -= rippleHeight(p, zAt(k)) * mix(.20, .11, float(k) / float(NF - 1));
  if (uCutOpen > .001) sd = min(sd, cutSd(p) + .0085 * float(k));
  return sd;
}

// Canyon ring i: a rough circle around the centre line, wide near the cover and narrowing quickly,
// then opening again into the valley.
float ringSd(float ring, vec2 p) {
  float z = Z_C + ring * H_C;
  vec2 q = p - canyonCentre(z);
  vec2 n2 = noiseAt(p * .13 + vec2(ring * .013, -ring * .009));
  float u = z - Z_C;
  float radius = 1.00 + 4.5 * exp(-u * .60) + .09 * sin(u * 1.1) * smoothstep(1., 4., u) + .62 * smoothstep(9.6, 12.4, u);
  return length(q * vec2(1., 1.03)) - radius + (n2.x + .4 * n2.y) * mix(.34, .13, smoothstep(0., 3., u));
}

float sheetAt(int k, vec2 p) {
  if (k < NF) return frontBoardWithCutsSd(k, p);
  int word = wordAt(k);
  if (word >= 0) {
    vec2 q = (p - canyonCentre(zAt(k))) / uCanyonTextBox[word].yz;
    if (abs(q.x) > 1. || abs(q.y) > 1.) return -.2;
    vec2 uv = q * .5 + .5;
    // The texture holds distance as a fraction of the word's width. Positive inside the letters, which are the paper.
    float letters = word == 0 ? textureLod(uCanyonText[0], uv, 0.).r : word == 1 ? textureLod(uCanyonText[1], uv, 0.).r : textureLod(uCanyonText[2], uv, 0.).r;
    // The blade crosses the word on a slant: the letters appear behind it (w from 0 to 1), then vanish behind a second pass (1 to 2).
    float bladeProgress = uCanyonTextBox[word].w;
    float revealed = (mix(-1.35, 1.35, clamp(bladeProgress, 0., 1.)) - (q.x + .24 * q.y)) * uCanyonTextBox[word].y;
    if (bladeProgress > 1.) revealed = min(revealed, (q.x + .24 * q.y - mix(-1.35, 1.35, bladeProgress - 1.)) * uCanyonTextBox[word].y);
    // Each echo is a little thinner.
    return min(letters * uCanyonTextBox[word].y * 2. - .0035 * float(echoAt(k, word)), revealed);
  }
  int ring = ringAt(k);
  if (ring < NC) {
    float sd = ringSd(float(ring), p);
    return uPulseN > 0 ? sd - rippleHeight(p, Z_C + float(ring) * H_C) * .30 : sd;
  }
  return lowSunSd(float(ring - NC), p - valleyCentre());
}

float distAt(int k, vec2 p) {
  float z = zAt(k);
  if (k >= NF) {
    int ring = ringAt(k);
    if (ring >= NC) return length(p - valleyCentre() - recordCentre(0, 0.));
  }
  return length(p - canyonCentre(z)) * .86;
}

float occluderSd(int k, vec2 p) {
  if (k < NF) return frontBoardSd(k, p);
  if (wordAt(k) >= 0) return -.2;              // words cast no shadow
  int ring = ringAt(k);
  if (ring < NC) return ringSd(float(ring), p);
  return lowSunSd(float(ring - NC), p - valleyCentre());
}
float boardAt(int k, vec2 p) { return k < NF ? frontBoardWithCutsSd(k, p) : -1.; }

// Extra light: around the visitor's cuts, and after dark around the letters.
float leak(int k, vec2 p) {
  if (k > NF + 8) return 0.;
  float light = 0.;
  if (uCutOpen > .001) {
    float distToCut = max(cutSd(p), 0.);
    light = k == 0 ? .05 * exp(-distToCut / .035) : k < NF ? (.26 + .11 * float(k)) * exp(-distToCut / .075) : 1.05 * exp(-distToCut / .22);
  }
  // After dark the letters are the lamp, and the steps around them are what it lights.
  if (uRim > .001 && k < NF) {
    vec4 distToLetter = textureLod(uLetterField, p / uSheetExtent * .5 + .5, 0.);
    float nearLetter = 0.;
    for (int letter = 0; letter < 4; letter++) {
      float isOpen = smoothstep(.55, 1., uOpen[letter]);
      // The O is the brightest and reaches furthest.
      float reach = letter == 3 ? .34 : .20 + .045 * float(letter);
      nearLetter = max(nearLetter, isOpen * (letter == 3 ? 1. : .52 + .14 * float(letter)) * exp(-max(distToLetter[letter], 0.) / reach));
    }
    light += uRim * nearLetter * (.22 + .78 * float(k) / float(NF - 1));
  }
  return light;
}

float mixAt(int k) { return 0.; }
float thickAt(int k) { return k < NF ? (k == NF - 1 ? .05 : .03) : 0.; }

vec3 floorAt(vec2 p) {
  float s = length(p - valleyCentre() - recordCentre(0, 0.));
  return lightRamp(0., .80 + .4 * smoothstep(.40, .06, s)) * (1.05 + .5 * smoothstep(.5, 0., s)) * uGlow;
}

// Words are invisible until the camera is a little way from them, so that it can fly through.
float veilAt(int k, float t) {
  if (k >= NF && wordAt(k) >= 0) return smoothstep(.42, .60, t);
  return 1.;
}
float fillAt(int k) { return k < NF ? 0. : 1.; }

// The cutting pattern: every contour drawn in ink where its board will be cut, as it is before the blade passes.
// Each line is drawn by an angle sweeping around its centre, so it appears to be drawn by a hand.
vec3 finish(vec3 c, vec3 ro, vec3 rd, float px) {
  if (uLines <= 0.) return c;
  float ink = 0.;
  for (int k = 0; k < NF; k++) {
    float t = (zAt(k) - ro.z) / rd.z;
    vec2 p = ro.xy + rd.xy * t;
    float lineWidth = px * t * .62;
    vec4 distToLetter = textureLod(uLetterField, p / uSheetExtent * .5 + .5, 0.);
    float aboveFloor = smoothstep(uLineFloor, uLineFloor + .30, p.y);
    if (k == NF - 1) {
      // The letters first, one after another.
      for (int letter = 0; letter < 4; letter++) {
        vec2 fromCentre = p - uLetter[letter];
        float turn = fract(atan(fromCentre.y, fromCentre.x) / TAU + .3);
        float drawn = step(turn, (uLines - .03 - float(letter) * .12) / .26);
        ink = max(ink, (1. - smoothstep(lineWidth * 1.15, lineWidth * 2.7, abs(distToLetter[letter]))) * drawn);
      }
    } else {
      // Then the steps, from the one nearest the letters outward.
      float depthFraction = float(k) / float(NF - 1);
      vec2 n2 = noiseAt(p * .10 + vec2(float(k) * .011, -float(k) * .007));
      float contour = min(min(distToLetter.x, distToLetter.y), min(distToLetter.z, distToLetter.w)) - stepAt(k) + (n2.x + .4 * n2.y) * mix(.085, 0., pow(depthFraction, .6));
      float turn = fract(atan(p.y - uSource.y, p.x - .2) / TAU + .55 + float(k) * .13);
      float drawn = step(turn, (uLines - .34 - float(NF - 2 - k) * .085) / .24);
      ink = max(ink, (1. - smoothstep(lineWidth * .62, lineWidth * 1.5, abs(contour))) * drawn * .8 * aboveFloor);
    }
  }
  // The pattern goes once the letters are cut open.
  float stillShut = 1. - smoothstep(.35, .9, (uOpen.x + uOpen.y + uOpen.z + uOpen.w) * .25);
  return mix(c, uInk, ink * .92 * stillShut);
}
${march}
`;
