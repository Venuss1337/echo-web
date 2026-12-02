/**
 * Captures of the real application, drawn as flat rectangles standing in front of the paper at
 * their own depths, plus the two lines of type that stand on the wall beside the player.
 *
 * Panels are drawn before the paper, front to back, so that anything they leave transparent
 * lets the paper show through. Panel 0 is the application window, 1 its plaque, 2 the playback
 * dock, 3 the compact edition's card. Panel 3 is the nearest to the camera.
 *
 * A program that includes this chunk implements holeSd and panelHole, which say where the
 * paper has a window cut in it for panel 0.
 */

export const panelChunk = /* glsl */ `
#define PANELS
#define PN 4
uniform sampler2D uPanelTex[PN];
uniform sampler2D uPanelNextTex[PN];   // the capture each panel is turning into
uniform vec4 uPanelRect[PN];           // centre xy, half size zw
uniform vec4 uPanelParams[PN];         // x: depth, y: corner radius, z: opacity, w: width of the capture in pixels
uniform float uPanelMix;               // how far the captures have turned into the next ones, 0 to 1
uniform vec2 uPanelOffset;             // panel 0 can be moved, and its hole in the paper goes with it
uniform vec4 uSlit;                    // the blade's line: a point (xy), its slope (z), and how far the halves have parted (w)
uniform float uSlitDown;               // how far down the window the blade has got, 0 to 1
uniform sampler2D uWallTextTex[2];     // two lines of type on the wall: one floats, one is cut into it
uniform vec4 uWallTextBox[2];          // centre xy, half size zw
uniform vec3 uWallTextOn;              // x: how much of the floating line is there; y: how much of the cut one; z: how far the first floats
uniform vec4 uHole;                    // the sleeve's window: centre xy, half size zw
uniform float uHoleOn;                 // is the window cut in panel 0's paper

#define PANEL_DEPTH(i) uPanelParams[i].x
#define PANEL_RADIUS(i) uPanelParams[i].y
#define PANEL_OPACITY(i) uPanelParams[i].z
#define PANEL_TEXTURE_WIDTH(i) uPanelParams[i].w
#define PANEL_CENTRE(i) uPanelRect[i].xy
#define PANEL_HALF_SIZE(i) uPanelRect[i].zw

float holeSd(vec2 p);
float panelHole(vec2 p);

// A line of type on the wall, as a signed distance in world units (positive inside the letters).
// Letters are revealed by a diagonal wipe that crosses the line as 'on' goes from 0 to 1.
float wallTextSd(int i, vec2 p) {
  vec2 q = (p - uWallTextBox[i].xy) / uWallTextBox[i].zw;
  if (abs(q.x) > 1. || abs(q.y) > 1.) return -.3;
  // The texture holds distance as a fraction of the line's width.
  float letters = (i == 0 ? textureLod(uWallTextTex[0], q * .5 + .5, 0.).r : textureLod(uWallTextTex[1], q * .5 + .5, 0.).r) * uWallTextBox[i].z * 2.;
  float on = i == 0 ? uWallTextOn.x : uWallTextOn.y;
  float wipe = (mix(-1.35, 1.35, on) - (q.x + .24 * q.y)) * uWallTextBox[i].z;
  return min(letters, wipe);
}

// Where the blade has gone down the window: a slightly slanted line.
float slitX(float y) { return uSlit.x + uSlit.z * (y - uSlit.y); }

// The shadow panels (and the floating line of type) cast on the paper sheet k at depth z.
float panelShadow(vec2 p, float z, int k) {
  vec2 lightSlope = uWindowDir.xy / -uWindowDir.z;
  float shadow = 0.;
  for (int i = 0; i < PN; i++) {
    if (PANEL_OPACITY(i) < .01) continue;
    if (i == 0 && k > 0) continue;               // the window itself shades only the first sheet
    float gap = z - PANEL_DEPTH(i);
    if (gap < .0) continue;                      // nothing casts a shadow forward
    float penumbra = .012 + .22 * gap;
    float inside = smoothstep(penumbra, -penumbra, sdRoundedBox(p + lightSlope * gap * .8 - PANEL_CENTRE(i), PANEL_HALF_SIZE(i), PANEL_RADIUS(i)));
    // While the halves are parted, only the card (3) casts anything.
    shadow = max(shadow, inside * PANEL_OPACITY(i) * .78 * (uSlit.w > 0. && i != 3 ? 0. : 1.));
  }
  if (uWallTextOn.x > 0. && z > -uWallTextOn.z) {
    float gap = z + uWallTextOn.z;
    float penumbra = .010 + .11 * gap;
    shadow = max(shadow, smoothstep(-penumbra, penumbra, wallTextSd(0, p + lightSlope * gap * .55)) * .62);
  }
  return shadow;
}

// Samples capture i, and the capture it is turning into when mixing. Written out one by one
// because a sampler array can only be indexed by a constant.
vec4 panelTex(int i, vec2 uv, float lod, float mixAmount) {
  vec4 a, b;
  if (i == 0)      { a = textureLod(uPanelTex[0], uv, lod); b = mixAmount > 0. ? textureLod(uPanelNextTex[0], uv, lod) : a; }
  else if (i == 1) { a = textureLod(uPanelTex[1], uv, lod); b = mixAmount > 0. ? textureLod(uPanelNextTex[1], uv, lod) : a; }
  else if (i == 2) { a = textureLod(uPanelTex[2], uv, lod); b = mixAmount > 0. ? textureLod(uPanelNextTex[2], uv, lod) : a; }
  else             { a = textureLod(uPanelTex[3], uv, lod); b = mixAmount > 0. ? textureLod(uPanelNextTex[3], uv, lod) : a; }
  return mix(a, b, mixAmount);
}

// One panel as premultiplied colour and coverage, seen along the ray (ro, rd).
vec4 panelAt(int i, vec3 ro, vec3 rd, float px) {
  if (PANEL_OPACITY(i) < .004) return vec4(0.);
  float t = (PANEL_DEPTH(i) - ro.z) / rd.z;
  if (t < .03) return vec4(0.);
  vec2 p = ro.xy + rd.xy * t;
  float blur = max(px * t * .75, abs(t - uFocusDepth) * uAperture);
  float alpha = 1.;
  if (uSlit.w > 0. && i != 3) {
    // Cut through: the left half has moved left and the right half right. Look at whichever
    // half this ray falls in, and leave the gap between them empty.
    vec2 pLeft = p + vec2(uSlit.w, 0.), pRight = p - vec2(uSlit.w, 0.);
    float leftSide = slitX(pLeft.y) - pLeft.x, rightSide = pRight.x - slitX(pRight.y);
    p = leftSide > rightSide ? pLeft : pRight;
    alpha = smoothstep(-blur, blur, max(leftSide, rightSide));
  }
  vec2 q = p - PANEL_CENTRE(i);
  float boxDist = sdRoundedBox(q, PANEL_HALF_SIZE(i), PANEL_RADIUS(i));
  alpha *= 1. - smoothstep(-blur, blur, boxDist);
  if (i == 0 && uHoleOn > .5) alpha *= smoothstep(-blur, blur, panelHole(p - uPanelOffset));
  if (alpha < .004) return vec4(0.);
  vec2 uv = q / PANEL_HALF_SIZE(i) * .5 + .5;
  // Pick a mip level from the footprint of a pixel on the capture, in texels, and its blur.
  float texelsPerPixel = px * t / (PANEL_HALF_SIZE(i).x * 2.) * PANEL_TEXTURE_WIDTH(i);
  float lod = max(0., log2(max(texelsPerPixel, blur / (PANEL_HALF_SIZE(i).x * 2.) * PANEL_TEXTURE_WIDTH(i) * .6)) - .35);
  // New light leaves the sleeve and crosses the interface: the next capture takes over as a circle growing from the sleeve.
  float mixAmount = uPanelMix <= 0. ? 0. : smoothstep(0., 1., uPanelMix * 2.4 - length(p - uHole.xy) / 3.2);
  vec4 c = panelTex(i, uv, lod, mixAmount);
  if (i == 0) c = vec4(c.rgb, 1.);
  // A thin light along the upper edge, as every instrument in Atmosphere has.
  float topEdge = smoothstep(blur * 2.5, 0., abs(boxDist + blur)) * smoothstep(-.2, 1., q.y / PANEL_HALF_SIZE(i).y);
  if (PANEL_RADIUS(i) > 0.) c.rgb += topEdge * .10 * c.a;
  if (uSlitDown > 0. && uSlit.w <= 0. && i != 3) {
    // The blade itself: a white line from the top of the window down to how far it has gone.
    float line = 1. - smoothstep(blur * 1.1, blur * 2.6, abs(p.x - slitX(p.y)));
    float bladeTip = mix(PANEL_CENTRE(0).y + PANEL_HALF_SIZE(0).y, PANEL_CENTRE(0).y - PANEL_HALF_SIZE(0).y, uSlitDown);
    c.rgb = mix(c.rgb, vec3(.98) * c.a, line * step(bladeTip, p.y));
  }
  // What floats above the window throws its shadow on it.
  if (i < 2 && uSlit.w <= 0.) {
    vec2 lightSlope = uWindowDir.xy / -uWindowDir.z;
    float gap = PANEL_DEPTH(i) - PANEL_DEPTH(2);
    if (gap > .05) {
      float penumbra = .02 + .20 * gap;
      c.rgb *= 1. - .55 * PANEL_OPACITY(2) * smoothstep(penumbra, -penumbra, sdRoundedBox(p + lightSlope * gap * .55 - PANEL_CENTRE(2), PANEL_HALF_SIZE(2), PANEL_RADIUS(2)));
    }
    if (uWallTextOn.x > 0.) {
      float textGap = PANEL_DEPTH(i) + uWallTextOn.z;
      if (textGap > 0.) c.rgb *= 1. - .5 * smoothstep(-.02 - .1 * textGap, .02 + .1 * textGap, wallTextSd(0, p + lightSlope * textGap * .55));
    }
  }
  // Captures arrive with their alpha already multiplied in.
  return c * (alpha * PANEL_OPACITY(i));
}

// All panels, nearest first, as premultiplied colour and coverage.
vec4 panels(vec3 ro, vec3 rd, float px) {
  vec4 over = vec4(0.);
  for (int n = PN - 1; n >= 0; n--) {
    if (n == 3 && uSlitDown > 0.) continue; // the card is still behind the window it will be seen through
    vec4 c = panelAt(n, ro, rd, px);
    over += (1. - over.a) * c;
    if (n == 2 && uWallTextOn.x > 0.) {
      // The line of type that floats in front of the window: dark paper with a lit edge.
      float t = (-uWallTextOn.z - ro.z) / rd.z;
      vec2 p = ro.xy + rd.xy * t;
      float blur = max(px * t * .75, .0005);
      float inside = smoothstep(-blur, blur, wallTextSd(0, p)) * step(.03, t);
      float litEdge = smoothstep(blur * 3., 0., abs(wallTextSd(0, p) - blur)) * .10;
      over += (1. - over.a) * vec4(vec3(.066, .070, .150) + litEdge, 1.) * inside;
    }
    if (over.a > .996) break;
  }
  if (uSlitDown > 0.) over += (1. - over.a) * panelAt(3, ro, rd, px);
  return over;
}
`;
