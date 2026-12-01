/**
 * The library: a wall of sleeves, every one a window.
 *
 * The wall is a grid of cells. Each cell is a window into a record (sheet 0 is the wall with the
 * windows cut in it, sheets 1 .. REC_N the record behind). A ray belongs to exactly one cell:
 * the one it crosses at depth 0, chosen once by pick(). That is what lets a whole grid of records cost no more than one.
 */

import { prelude } from './prelude';
import { records, baked } from './records';
import { march, plain } from './march';
import { panelChunk } from './panels';

export const library = /* glsl */ `
${prelude}
${records}
${baked}
${panelChunk}
uniform vec4 uGrid;          // centre of cell (0, 0) in xy, and the distance between cells in zw
uniform float uCell;         // half size of one sleeve
uniform vec2 uCells;         // columns and rows that belong to the app's page
uniform vec2 uHome;          // the cell we came out of
uniform int uHomeKind, uHomeRamp;   // which pattern and which colours that cell has
uniform float uHomeLit;      // how brightly its window is lit
uniform vec3 uRamps[44];     // eleven records, four colour stops each
uniform float uOthers;       // light in the windows we did not come from
uniform float uShut;         // sleeves beyond the page can be closed
uniform float uOver;         // the page laid over them hides their edges
uniform vec3 uFlare;         // a sleeve that has been pressed: cell x, cell y, how much brighter
#define THICK
#define LEAK
#define CELLS
#define COUNT (REC_N + 1)

// The cell this ray belongs to, set by pick().
vec2 gCell;
int gKind;       // its record's cut pattern
int gRamp;       // and colours
float gFlip;     // -1 when the pattern is mirrored
float gLit;      // how brightly it is lit

float hash(vec2 cell) { return fract(sin(dot(cell, vec2(41.3, 289.1))) * 4758.5453); }
vec2 cellOf(vec2 p) { return floor((p - uGrid.xy) / uGrid.zw + .5); }
vec2 centreOf(vec2 cell) { return uGrid.xy + cell * uGrid.zw; }
// The page the application shows, uCells.x by uCells.y of the wall's cells.
bool onPage(vec2 cell) { return cell.x > -.5 && cell.x < uCells.x - .5 && cell.y < .5 && cell.y > -uCells.y + .5; }
// The whole wall has forty sleeves, as many rows as that needs.
bool onWall(vec2 cell) { return cell.x > -.5 && cell.x < uCells.x - .5 && cell.y < .5 && cell.y > -40. / uCells.x + .5; }

float holeSd(vec2 p) {
  vec2 cell = cellOf(p);
  if (!onWall(cell)) return .5;
  return sdBox(p - centreOf(cell), vec2(uCell * (onPage(cell) ? 1. + .05 * uOver : uShut)));
}
float panelHole(vec2 p) {
  vec2 cell = cellOf(p);
  return onPage(cell) ? sdBox(p - centreOf(cell), vec2(uCell)) : 1.;
}

// Chooses the record every sheet of this ray looks at. Cells on the wall take the ten records in turn.
void pick(vec2 cell) {
  gCell = cell;
  int record = int(hash(cell) * 9.999);
  if (onWall(cell)) record = int(cell.x - cell.y * uCells.x + .5) % 10;
  gKind = record % 5;
  gRamp = record;
  gFlip = record > 4 ? -1. : 1.;   // the second five are the first five, mirrored
  gLit = uOthers;
  if (abs(cell.x - uHome.x) + abs(cell.y - uHome.y) < .1) { gLit = uHomeLit; gKind = uHomeKind; gRamp = uHomeRamp; gFlip = 1.; }
  if (abs(cell.x - uFlare.x) + abs(cell.y - uFlare.y) < .1) gLit *= 1. + uFlare.z;
}

float zAt(int k) { return k == 0 ? 0. : .10 * uCell + float(k - 1) * .12 * uCell; }
float mixAt(int k) { return 0.; }

// A point on the wall as seen from inside the chosen sleeve, where the sleeve is [-1, 1].
vec2 cellSpace(vec2 p) { return (p - centreOf(gCell)) / uCell * vec2(gFlip, 1.); }

float sheetAt(int k, vec2 p) {
  if (k == 0) return uCutOpen > .001 ? min(holeSd(p) - .004 * uCell, cutSd(p)) : holeSd(p) - .004 * uCell;
  return bakedRecordSd(gKind, float(k - 1), cellSpace(p)) * uCell;
}
float occluderSd(int k, vec2 p) {
  if (k == 0) return uCutOpen > .001 ? min(sdBox(p - centreOf(gCell), vec2(uCell)), cutSd(p)) : sdBox(p - centreOf(gCell), vec2(uCell));
  return bakedRecordSd(gKind, float(k - 1), cellSpace(p)) * uCell;
}
float distAt(int k, vec2 p) { return recordLightDistance(gKind, float(max(k - 1, 0)), cellSpace(p)); }
float boardAt(int k, vec2 p) { return sheetAt(0, p); }

float leak(int k, vec2 p) {
  if (uCutOpen < .001) return 0.;
  float distToCut = max(cutSd(p), 0.);
  return k == 0 ? .05 * exp(-distToCut / .06) : .75 * exp(-distToCut / .35);
}
float thickAt(int k) { return k == 0 ? .08 * uCell : 0.; }

// Every cell has its own colours, picked from the eleven in uRamps.
vec3 lightRamp(float morph, float x) {
  int first = gRamp * 4;
  return rampOf(uRamps[first], uRamps[first + 1], uRamps[first + 2], uRamps[first + 3], x) * gLit;
}
vec3 floorAt(vec2 p) {
  float s = recordLightDistance(gKind, float(REC_N), cellSpace(p));
  return lightRamp(0., .80 + .4 * smoothstep(.40, .06, s)) * (1.05 + .5 * smoothstep(.5, 0., s)) * uGlow;
}
${plain}
${march}
`;
