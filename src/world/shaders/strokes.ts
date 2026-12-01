/**
 * What the visitor's blade does, drawn into the cut mask (World.cutRT) that every program reads
 * through cutSd. The mask holds a signed distance, so each new stroke is combined with what is
 * already there by taking the minimum (the blending is set up in World): a hole stays a hole.
 *
 * Both run over the whole mask, in the mask's own coordinates: world units, scaled by the
 * area of the sheet being cut (see World.sheetMap).
 */

/** One short straight stroke of the blade, from uA to uB, as wide as uWidth.x at the start and uWidth.y at the end. */
export const knife = /* glsl */ `
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform vec2 uA, uB;
uniform vec2 uWidth;         // the blade's half width at uA and at uB
uniform vec2 uExtent;        // half size of the area the mask covers
void main() {
  vec2 p = (vUv * 2. - 1.) * uExtent;
  vec2 ab = uB - uA, ap = p - uA;
  // The nearest point on the segment, as a fraction along it.
  float along = clamp(dot(ap, ab) / max(dot(ab, ab), 1e-7), 0., 1.);
  outColor = vec4(length(ap - ab * along) - mix(uWidth.x, uWidth.y, along), 0., 0., 1.);
}
`;

/** A loop that closes on itself: everything inside falls out. */
export const punch = /* glsl */ `
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform vec2 uPolygon[64];   // the loop, in order, closed by joining the last point to the first
uniform int uCount;
uniform vec2 uExtent;
void main() {
  vec2 p = (vUv * 2. - 1.) * uExtent;
  float nearestSq = 1e9, inside = 1.;
  for (int i = 0; i < uCount; i++) {
    vec2 a = uPolygon[i], b = uPolygon[i + 1 == uCount ? 0 : i + 1];
    vec2 edge = b - a, ap = p - a;
    vec2 toEdge = ap - edge * clamp(dot(ap, edge) / max(dot(edge, edge), 1e-7), 0., 1.);
    nearestSq = min(nearestSq, dot(toEdge, toEdge));
    // The standard crossing test: flip the sign each time a horizontal ray from p passes through an edge.
    bvec3 crosses = bvec3(p.y >= a.y, p.y < b.y, edge.x * ap.y > edge.y * ap.x);
    if (all(crosses) || all(not(crosses))) inside = -inside;
  }
  outColor = vec4(inside * sqrt(nearestSq), 0., 0., 1.);
}
`;
