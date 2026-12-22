// The shape of the sea. The same sum of waves runs on the graphics card for the water and here for the letters that
// float in it, so both use the numbers below.
const FREQUENCY = 0.36;
const SPEED = 0.95;
const GAIN = 0.81;
const STEP = 1.23;
const HURRY = 1.075;
const DRAG = 0.34;
const WIND = 1.15;
const SPREAD = 1.25;
/** The average of exp(sin(x) - 1), so that calm water lies at zero. */
const MEAN = 0.4658;
/** How many waves shape the surface. The rest only ripple its shading. */
export const SHAPE = 9;

/** Height of the water at a point, and its slope along x and z. */
export function waterAt(x: number, z: number, time: number, swell: number): { height: number; dx: number; dz: number } {
  let f = FREQUENCY, s = SPEED, a = 1, sum = 0, h = 0, dx = 0, dz = 0;
  for (let i = 0; i < SHAPE; i++) {
    const turn = WIND + SPREAD * Math.sin(i * 2.4 + 0.7);
    const cx = Math.cos(turn), cz = Math.sin(turn);
    const phase = (cx * x + cz * z) * f + time * s;
    const w = Math.exp(Math.sin(phase) - 1);
    const d = w * Math.cos(phase);
    h += a * w;
    dx += a * d * f * cx;
    dz += a * d * f * cz;
    sum += a;
    x -= cx * d * a * DRAG;
    z -= cz * d * a * DRAG;
    a *= GAIN;
    f *= STEP;
    s *= HURRY;
  }
  return { height: (h / sum - MEAN) * swell, dx: (dx / sum) * swell, dz: (dz / sum) * swell };
}

export const WAVES = /* glsl */ `
uniform float uTime;
uniform float uSwell;
// Height in x, slope along x and z in y and z.
vec3 waves(vec2 p, int n) {
  float f = ${FREQUENCY.toFixed(3)}, s = ${SPEED.toFixed(3)}, a = 1., sum = 0., h = 0.;
  vec2 g = vec2(0.);
  for (int i = 0; i < n; i++) {
    float turn = ${WIND.toFixed(3)} + ${SPREAD.toFixed(3)} * sin(float(i) * 2.4 + .7);
    vec2 d = vec2(cos(turn), sin(turn));
    float x = dot(d, p) * f + uTime * s;
    float w = exp(sin(x) - 1.);
    float k = w * cos(x);
    h += a * w;
    g += a * k * f * d;
    sum += a;
    p -= d * k * a * ${DRAG.toFixed(3)};
    a *= ${GAIN.toFixed(3)};
    f *= ${STEP.toFixed(3)};
    s *= ${HURRY.toFixed(3)};
  }
  return vec3(h / sum - ${MEAN.toFixed(4)}, g / sum) * uSwell;
}

// Slope for shading. The small waves on top follow the wind less than the big ones do.
uniform float uFine;
vec2 slope(vec2 p, int n) {
  float f = ${FREQUENCY.toFixed(3)}, s = ${SPEED.toFixed(3)}, a = 1., sum = 0.;
  vec2 g = vec2(0.);
  for (int i = 0; i < n; i++) {
    float turn = ${WIND.toFixed(3)} + ${SPREAD.toFixed(3)} * sin(float(i) * 2.4 + .7);
    vec2 d = vec2(cos(turn), sin(turn));
    float x = dot(d, p) * f + uTime * s;
    float k = exp(sin(x) - 1.) * cos(x);
    g += a * k * f * d * (i < ${SHAPE} ? uSwell : uFine);
    if (i < ${SHAPE}) sum += a;
    p -= d * k * a * ${DRAG.toFixed(3)};
    a *= ${GAIN.toFixed(3)};
    f *= ${STEP.toFixed(3)};
    s *= ${HURRY.toFixed(3)};
  }
  return g / sum;
}
`;
