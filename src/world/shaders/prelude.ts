/**
 * Declarations and helpers shared by every program that draws the paper world.
 *
 * The world is made of sheets of white paper standing at different depths. A pixel's ray meets
 * the sheets front to back, and each sheet is a signed distance field in its own plane:
 * positive where there is paper, negative where it has been cut away. Colour is never pigment.
 * It is light from whatever record stands at the back, plus a little daylight.
 *
 * Coordinates: world units, x right, y up, z away from the camera. A cover sleeve is about two
 * units wide. Sheet depths (z) grow from the camera toward the record.
 */

/** One full-screen triangle pair. Every program draws it and does all its work per pixel. */
export const vertex = /* glsl */ `
out vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }
`;

export const prelude = /* glsl */ `
precision highp float;
precision highp int;
in vec2 vUv;
out vec4 outColor;

// ---- Camera. The rest of the camera (position, rotation, lens) is set once per frame by World.render.
uniform vec2 uRes;               // size of the canvas in pixels
uniform vec3 uCameraPos;         // ray origin, world units
uniform mat3 uCameraRot;         // rotates a camera-space ray into world space
uniform float uTanHalfFov;       // tan(vertical field of view / 2)
uniform vec2 uLensShift;         // a shift lens: the vanishing point need not be the middle of the screen
uniform float uFocusDepth;       // distance along the ray that is perfectly sharp
uniform float uAperture;         // how fast things blur away from uFocusDepth
uniform float uTime;
uniform int uFirstSheet;         // sheets behind the camera are never visited
uniform int uShadowSteps;        // how many sheets in front of this one can shadow it (fewer on touch devices)

// Tileable noise, made once by Baker.noise. r, g: smooth fractal noise in [-1, 1] at two scales.
// b: fine paper grain. a: paper fibres.
uniform sampler2D uNoise;

// ---- What the visitor has cut with the knife (see World.cut).
uniform sampler2D uCutMask;      // signed distance to the cuts, in the sheet's own units
uniform float uCutOpen;          // 1 while the cuts gape, 0 once they have healed
uniform vec3 uCutFrame;          // the area of the world the mask covers: centre xy, scale
uniform vec2 uSheetExtent;       // half size, in world units, of the area covered by the letter field and the cut mask

// ---- Light.
uniform vec3 uWindowDir;         // toward the window light, in front of the sheets
uniform float uDaylight;         // 1 in a bright room, 0 after dark
uniform float uDayDepth;         // daylight reaches sheets up to this depth, and fades behind it
uniform float uDayFalloff;       // ... at this rate
uniform vec3 uSkyLight, uKeyLight;   // soft light from everywhere, and the window's own colour
uniform float uGlow;             // strength of the record's light
uniform float uGlowDepth;        // the record's light lives at this depth ...
uniform float uGlowDepthFalloff; // ... and sheets in front of it lose light at this rate
uniform float uGlowRadius;       // within this distance of the light's axis there is no loss ...
uniform float uGlowSideFalloff;  // ... beyond it the light falls away at this rate
uniform float uFill;             // glow added to every deep sheet, so the paper is never quite dark
uniform float uGobo;             // how much the window's panes and bars show on the paper
uniform float uDusk;             // tints daylight blue
uniform float uSideLight;        // light on the cut faces of heavy boards
uniform vec3 uRampA[4];          // the colour of the record's light, from far dark (index 0) to the source itself
uniform vec3 uRampB[4];          // the record this one is turning into
uniform float uMorph;            // how far uRampB has taken over, 0 to 1
uniform int uKindA, uKindB;      // which cut pattern each record uses

// ---- Ripples, from a press on the paper (see Call.press). x, y: where; z: age in seconds; w: strength.
uniform int uPulseN;
uniform vec4 uPulse[4];

#define TAU 6.2831853

float sat(float x) { return clamp(x, 0., 1.); }

mat2 rot(float angle) {
  float c = cos(angle), s = sin(angle);
  return mat2(c, -s, s, c);
}

// Daylight comes through a window somewhere behind us, and the window has bars. This is the
// shadow of the pane and its bars on the sheet at depth z, as a brightness factor around 1.
float gobo(vec2 p, float z) {
  // Follow the light down to this sheet.
  p += uWindowDir.xy / -uWindowDir.z * z;
  // The window's own axes, slightly turned.
  float u = dot(p, vec2(.83, .56)), v = dot(p, vec2(-.48, .88));
  // The bright pane: soft edges on both sides along u.
  float pane = smoothstep(-3.3, -1.2, u + .25 * v) * (1. - smoothstep(1.9, 4.4, u - .3 * v));
  // One dark bar across each axis, as a gaussian.
  float bars = (1. - .36 * exp(-pow(abs((u - .55) / .16), 2.))) * (1. - .30 * exp(-pow(abs((v + .62) / .13), 2.)));
  return mix(1., mix(.60, 1.06, pane) * bars, uGobo);
}

// Signed distance to what the visitor has cut, at world position p on the sheet being cut.
float cutSd(vec2 p) {
  vec2 uv = (p - uCutFrame.xy) / (uCutFrame.z * uSheetExtent) * .5 + .5;
  if (uv.x < 0. || uv.x > 1. || uv.y < 0. || uv.y > 1.) return 1.;
  // As the cuts heal every distance grows, which shrinks the holes until they close.
  return textureLod(uCutMask, uv, 0.).r * uCutFrame.z + (1. - uCutOpen) * .16;
}

// Smooth noise from the tile baked by Baker.noise: two channels in [-1, 1].
vec2 noiseAt(vec2 p) { return textureLod(uNoise, p, 0.).rg; }

float sdBox(vec2 p, vec2 halfSize) {
  vec2 q = abs(p) - halfSize;
  return length(max(q, 0.)) + min(max(q.x, q.y), 0.);
}
float sdRoundedBox(vec2 p, vec2 halfSize, float radius) { return sdBox(p, halfSize - radius) - radius; }

// A colour ramp with four stops, at x = 0, 0.36, 0.70 and 1, blended smoothly between.
vec3 rampOf(vec3 a, vec3 b, vec3 c, vec3 d, float x) {
  x = sat(x);
  return x < .36 ? mix(a, b, smoothstep(0., .36, x))
       : x < .70 ? mix(b, c, smoothstep(.36, .70, x))
       :           mix(c, d, smoothstep(.70, 1., x));
}

// A press travels outward across a sheet as a ring, and downward from sheet to sheet, a little
// later on each. Returns vec3(height, slope along x, slope along y) of the sum of the rings.
vec3 ripples(vec2 p, float z) {
  vec3 sum = vec3(0.);
  for (int i = 0; i < uPulseN; i++) {
    vec2 toPoint = p - uPulse[i].xy;
    float radius = length(toPoint) + 1e-4;
    float age = uPulse[i].z - z * .085;               // deeper sheets feel it later
    float x = (radius - age * 1.75) / .17;            // ring speed 1.75 units/s, ring width 0.17
    float height = uPulse[i].w * exp(-x * x - uPulse[i].z * .55) * clamp(age * 8., 0., 1.);
    // d(height)/d(p): the chain rule through x and radius.
    sum += vec3(height, toPoint * (-2. * x * height / (.17 * radius)));
  }
  return sum;
}
float rippleHeight(vec2 p, float z) { return ripples(p, z).x; }
`;
