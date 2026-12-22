import { SHAPE, WAVES } from "./waves.ts";

/** What every shader of the scene knows: the time of day, the lighthouse and the water around it. */
export const WORLD = /* glsl */ `
precision highp float;
precision highp int;
#define PI 3.14159265
${WAVES}
uniform vec3 uEye;
uniform vec3 uSun, uSunLight;
uniform vec3 uZenith, uMid, uLow, uHorizon;
uniform vec3 uCloudLit, uCloudShade;
uniform float uCloud, uStars;
uniform vec3 uWater, uGlow, uSea;
uniform vec3 uLamp, uBeam, uBeamLight;
uniform sampler2D uNet;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 345.45));
  p += dot(p, p + 34.345);
  return fract(p.x * p.y);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * f * (f * (f * 6. - 15.) + 10.);
  return mix(mix(hash(i), hash(i + vec2(1., 0.)), f.x), mix(hash(i + vec2(0., 1.)), hash(i + vec2(1., 1.)), f.x), f.y);
}
// One below a, zero above b.
float fall(float a, float b, float x) { return 1. - smoothstep(a, b, x); }
const mat2 TURN = mat2(.8, .6, -.6, .8);
float fbm(vec2 p, int n) {
  float a = .5, v = 0., sum = 0.;
  for (int i = 0; i < n; i++) {
    v += a * noise(p);
    sum += a;
    p = TURN * p * 2.03 + 17.3;
    a *= .5;
  }
  return v / sum;
}

// The sky without clouds.
vec3 air(vec3 d) {
  float y = max(d.y, 0.);
  vec3 c = mix(uHorizon, uLow, smoothstep(0., .1, y));
  c = mix(c, uMid, smoothstep(.05, .3, y));
  c = mix(c, uZenith, smoothstep(.2, .8, y));
  float s = max(dot(d, uSun), 0.);
  return c + uSunLight * (.06 * pow(s, 6.) + .22 * pow(s, 48.));
}

// Light of the lighthouse at a point: a narrow beam that turns.
float beamAt(vec3 p) {
  vec2 d = p.xz - uLamp.xz;
  float away = length(d);
  float along = dot(d / away, uBeam.xz);
  return smoothstep(.985, .9995, along) + .5 * smoothstep(.985, .9995, -along);
}

// How fast light goes with depth, and how fast things disappear in the distance.
const vec3 FADE = vec3(.12, .085, .042);
const vec3 THICKNESS = vec3(.027, .024, .019);
vec3 lightAt(float y) { return uGlow * exp(FADE * min(y, 0.)); }

// How a colour at b looks from a, through the water between them.
vec3 through(vec3 colour, vec3 a, vec3 b) {
  vec3 d = b - a;
  float len = max(length(d), 1e-4);
  vec3 dir = d / len;
  vec3 k = THICKNESS - FADE * dir.y;
  k = mix(k, vec3(1e-4), step(abs(k), vec3(1e-4)));
  vec3 scatter = uSea * lightAt(a.y) * THICKNESS * (1. - exp(-k * len)) / k;
  float ahead = max(dot(dir, normalize(vec3(uSun.x * .4, 1., uSun.z * .4))), 0.);
  return colour * exp(-THICKNESS * len) + scatter * (.62 + .5 * smoothstep(-.7, .7, dir.y) + 1.6 * pow(ahead, 4.));
}
`;

/** A full-screen triangle. */
export const COVER = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = position.xy * .5 + .5;
  gl_Position = vec4(position.xy, 0., 1.);
}
`;

/** For shaders that need the ray behind a pixel. The lens touches the scene at the near plane. */
export const LENS = /* glsl */ `
uniform mat4 uUnproject, uTurn;
uniform float uNear, uFar;
vec3 rayAt(vec2 uv) {
  vec4 p = uUnproject * vec4(uv * 2. - 1., 1., 1.);
  vec3 v = p.xyz / p.w;
  return mat3(uTurn) * (v / -v.z);
}
float distanceAt(float depth) { return uNear * uFar / (uFar - depth * (uFar - uNear)); }
// Above zero where the lens is under water.
float wetness(vec3 lens) { return abs(uEye.y) < 1.6 ? waves(lens.xz, ${SHAPE}).x - lens.y : -uEye.y; }
`;
