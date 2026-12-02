/**
 * The ray march shared by every program: where a pixel's ray meets each sheet in turn, how that
 * sheet is lit, and how the results are blended front to back.
 *
 * A program is this chunk plus its own sheets. Before including `march` a program defines:
 *
 *   COUNT               how many sheets there are
 *   float zAt(k)        depth of sheet k, increasing with k (k = 0 is the front)
 *   float sheetAt(k, p) signed distance to the paper of sheet k at world position p (positive = paper)
 *   float occluderSd(k, p)  the same silhouette as the light sees it: no ripples or other decoration, so cheap
 *   float distAt(k, p)  how far p is from the middle of the record's light, for the glow's falloff
 *   float mixAt(k)      how far sheet k has morphed from record A to record B
 *   vec3 lightRamp(m, x)  the record's light colour at brightness x, morphed by m
 *   vec3 floorAt(p)     what is seen through every hole: the lamp at the back
 *   float fillAt(k), float veilAt(k, t), vec3 finish(c, ro, rd, px)    (see `plain` for the defaults)
 *
 * and may switch on optional features by defining:
 *
 *   THICK   sheets with a thickness: thickAt(k), boardAt(k, p). The cut side of a board is visible.
 *   LEAK    float leak(k, p): extra light around cuts and holes
 *   SPILL   float spill(k, p, z): light from the panels spilling onto the wall
 *   WORDS   canyon words hang between the rings: wordAt, echoAt, NF, WN
 *   PANELS  captures of the application stand in front (see panels.ts)
 *   CELLS   a grid of sleeves; each ray picks its cell once: cellOf(p), pick(cell), uHome
 */

/** The colour of the light of the record or records standing at the back. */
export const oneLight = /* glsl */ `
vec3 lightRamp(float morph, float x) {
  vec3 a = rampOf(uRampA[0], uRampA[1], uRampA[2], uRampA[3], x);
  if (morph <= .001) return a;
  return mix(a, rampOf(uRampB[0], uRampB[1], uRampB[2], uRampB[3], x), morph);
}
`;

/** Defaults for the hooks a program does not need. */
export const plain = /* glsl */ `
float fillAt(int k) { return k == 0 ? 0. : 1.; }
float veilAt(int k, float t) { return 1.; }
vec3 finish(vec3 c, vec3 ro, vec3 rd, float px) { return c; }
`;

export const march = /* glsl */ `
// The colour of sheet k at position p, depth z. edgeDist is the signed distance to the sheet's
// own edge there. The sheet is lit by the window, by sky, and by the record's light.
vec3 shade(int k, vec2 p, float z, float edgeDist) {
  // Moving along the light by one unit of depth moves a shadow by this much.
  vec2 lightSlope = uWindowDir.xy / -uWindowDir.z;

  // Shadow and ambient occlusion from the sheets in front of this one.
  float shadow = 0., ambient = 1.;
  for (int j = 1; j <= uShadowSteps; j++) {
    if (k - j < 0) break;
    float gap = z - zAt(k - j);
    float fj = float(j);
    float penumbra = .006 + .085 * gap;         // shadows soften with distance from what casts them
    float litDist = occluderSd(k - j, p + lightSlope * gap);
    shadow = max(shadow, smoothstep(-penumbra, penumbra, litDist) * (1. - .045 * fj));
    // Sky is blocked where a sheet directly in front covers this point, and fades out through a hole.
    float directlyAbove = occluderSd(k - j, p);
    ambient *= 1. - .34 * exp(min(directlyAbove, 0.) / (.05 + .05 * fj)) / pow(fj, .8);
  }
#ifdef PANELS
  shadow = max(shadow, panelShadow(p, z, k));
#endif
  float morph = mixAt(k);
  float lightAxisDist = distAt(k, p);

  // Paper: nearly white, with fibres at two scales and a slow unevenness.
  vec2 fibreUv = p * .83 + float(k) * .17;
  vec4 fibre = .5 * (textureLod(uNoise, fibreUv, 0.) + textureLod(uNoise, rot(.71) * fibreUv * 1.63 + .37, 0.));
  float unevenness = textureLod(uNoise, p * .14 + float(k) * .231, 2.).r;
  vec3 albedo = vec3(.955, .957, .962) * (.968 + .105 * (fibre.b - .5) + .03 * (fibre.a - .5));

  // Daylight: sky from everywhere, and the window's light where nothing shadows it.
  float day = uDaylight * exp(-max(z - uDayDepth, 0.) * uDayFalloff);
  vec3 dayTint = mix(vec3(1.), vec3(.62, .66, 1.02), uDusk);
  float windowPattern = uGobo > .0 ? gobo(p, z) : 1.;
  vec3 c = albedo * day * dayTint * (uSkyLight * ambient + uKeyLight * (1. - shadow) * (1. + .15 * unevenness) * windowPattern);

  // The record's light: strongest at its own depth and on its own axis, and strongest right at the edge of a hole.
  float depthLoss = exp(-max(uGlowDepth - z, 0.) * uGlowDepthFalloff);
  float sideLoss = exp(-max(lightAxisDist - uGlowRadius, 0.) * uGlowSideFalloff);
  float nearEdge = exp(-max(edgeDist, 0.) / .10);
  float glowAmount = depthLoss * sideLoss * (.68 + .80 * nearEdge) * mix(.50, 1., ambient) * (1. - .22 * shadow);
#ifdef SPILL
  glowAmount += spill(k, p, z);
#endif
#ifdef WORDS
  // The words on the rings: the first copy is plain paper, the echoes behind it glow.
  if (k >= NF) {
    int word = wordAt(k);
    if (word >= 0) {
      int echo = echoAt(k, word);
      if (echo == 0) return albedo * vec3(1.02, .985, .955);
      return lightRamp(0., mix(.66, .20, float(echo) / float(WN - 1))) * (1.05 - .18 * float(echo)) * (.35 + .65 * ambient);
    }
  }
#endif
#ifdef LEAK
  glowAmount += leak(k, p) * mix(.45, 1., ambient) * (1. - .25 * shadow);
#endif
  glowAmount += uFill * fillAt(k) * mix(.4, 1., ambient) * (1. - .35 * shadow);
  vec3 ramp = lightRamp(morph, glowAmount);
  c += albedo * ramp * uGlow * smoothstep(0., .26, glowAmount) * (1. + .55 * glowAmount);

  // A press carries a little of the record's light along with it, and raises the paper as a ripple.
  if (uPulseN > 0) {
    vec3 ripple = ripples(p, z);
    float rippleLift = ripple.x;
    float emboss = -.07 * dot(ripple.yz, normalize(uWindowDir.xy));   // slope against the light
    c *= 1. + clamp(emboss * 1.5, -.5, .7);
    c += lightRamp(morph, .80) * max(rippleLift, 0.) * (.05 + .22 * nearEdge) * max(uGlow, .25);
  }

  // A thin bright line along every cut edge.
  float edge = smoothstep(.012, .002, edgeDist) * smoothstep(-.003, .001, edgeDist);
  c += edge * (vec3(.14) * day + lightRamp(morph, min(1., glowAmount * 1.35 + .1)) * glowAmount * .75 * uGlow);
  return c;
}

// From linear light to display: a gentle shoulder, a little bleaching of very bright light, then gamma.
vec3 tone(vec3 x) {
  x *= 1.04;
  x = x * (1. + x * .05) / (1. + x * .205);
  // Light this strong starts to bleach.
  float brightest = max(max(x.r, x.g), x.b);
  x = mix(x, vec3(brightest), smoothstep(.92, 1.6, brightest) * .35);
  return pow(clamp(x, 0., 1.), vec3(1. / 2.2));
}

// Follows one ray through all the sheets, front to back. px is the angular size of a pixel.
vec3 paper(vec3 ro, vec3 rd, float px) {
#ifdef CELLS
  // The wall is a grid of sleeves, and one ray belongs to one of them: the one it crosses at depth 0.
  pick(ro.z < -.001 ? cellOf(ro.xy + rd.xy * (-ro.z / rd.z)) : uHome);
#endif
  vec3 col = vec3(0.);
  float covered = 0.;     // how much of the ray has been stopped so far
  for (int k = uFirstSheet; k < COUNT; k++) {
    float z = zAt(k);
    float t = (z - ro.z) / rd.z;
    if (t < .03) continue;        // behind the camera
    vec2 p = ro.xy + rd.xy * t;
    float d = sheetAt(k, p);
    // Edges are blurred by a pixel's width, or by the lens when out of focus.
    float blur = max(px * t * .75, abs(t - uFocusDepth) * uAperture);
    float coverage = smoothstep(-blur, blur, d);
#ifdef THICK
    // The cut side of a heavy board: open at the face, paper at the back.
    float thickness = thickAt(k);
    if (thickness > 0. && coverage < .99) {
      vec2 pBack = p + rd.xy * thickness;      // where this ray would leave the board
      float dBack = boardAt(k, pBack);
      float wall = smoothstep(-blur, blur, dBack) * (1. - coverage);
      if (wall > .01) {
        float morph = mixAt(k);
        float glowAmount = exp(-max(uGlowDepth - z, 0.) * uGlowDepthFalloff) * exp(-max(distAt(k, pBack) - uGlowRadius, 0.) * uGlowSideFalloff) + uSideLight;
        float day = uDaylight * exp(-max(z - uDayDepth, 0.) * uDayFalloff);
        // Walls that face the window are brighter.
        float facingWindow = .5 + .5 * smoothstep(-.4, .4, dot(normalize(-rd.xy + 1e-5), normalize(uWindowDir.xy)));
        vec3 wallColour = vec3(.97) * day * (uSkyLight * .75 + uKeyLight * .78 * facingWindow) + lightRamp(morph, glowAmount * 1.2) * uGlow * (glowAmount * 1.4);
        col += (1. - covered) * wall * wallColour;
        covered += (1. - covered) * wall;
      }
    }
#endif
    if (coverage < .004) continue;
    vec3 c = shade(k, p, z, d);
    float cover = coverage * veilAt(k, t);
    col += (1. - covered) * cover * c;
    covered += (1. - covered) * cover;
    if (covered > .992) break;
  }
  // Whatever is left of the ray reaches the lamp at the back.
  if (covered < .992) {
    float t = (zAt(COUNT) - ro.z) / rd.z;
    col += (1. - covered) * floorAt(ro.xy + rd.xy * t);
  }
  return col;
}

void main() {
  // A point on the image plane one unit in front of the camera, then rotated into the world.
  vec2 imagePlane = (vUv * 2. - 1.) * vec2(uRes.x / uRes.y, 1.) * uTanHalfFov;
  vec3 rd = uCameraRot * vec3(imagePlane + uLensShift, 1.);
  vec3 ro = uCameraPos;
  float px = uTanHalfFov * 2. / uRes.y;
  vec4 over = vec4(0.);
#ifdef PANELS
  over = panels(ro, rd, px);
#endif
  vec3 c = vec3(0.);
  if (over.a < .996) c = tone(finish(paper(ro, rd, px), ro, rd, px));
  c = over.rgb + (1. - over.a) * c;
  // A whisper of grain, so the dark gradients do not band.
  float grain = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - .5;
  c += grain * .013;
  outColor = vec4(c, 1.);
}
`;
