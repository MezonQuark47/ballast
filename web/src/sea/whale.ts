// A humpback whale in numbers. The spine lies along x, from the nose at 0.5 to the end of the tail at -0.5.
import { BufferAttribute, BufferGeometry } from "three";

type Spot = [x: number, y: number, z: number];

/** A smooth line through one column of a table. The first column says where each row belongs. */
export function line(table: number[][], k: number, at: number) {
  let i = 0;
  while (i < table.length - 2 && at > table[i + 1][0]) i++;
  const before = table[Math.max(i - 1, 0)], a = table[i], b = table[i + 1], after = table[Math.min(i + 2, table.length - 1)];
  const w = b[0] - a[0], u = Math.min(1, Math.max(0, (at - a[0]) / w));
  const from = ((b[k] - before[k]) / (b[0] - before[0])) * w, to = ((after[k] - a[k]) / (after[0] - a[0])) * w;
  return (2 * u ** 3 - 3 * u ** 2 + 1) * a[k] + (u ** 3 - 2 * u ** 2 + u) * from + (3 * u ** 2 - 2 * u ** 3) * b[k] + (u ** 3 - u ** 2) * to;
}

/** From nose to tail: how far the back, the belly and the flanks are from the spine. */
const BODY: [t: number, back: number, belly: number, flank: number][] = [
  [0, 0.002, 0.003, 0.003], [0.012, 0.011, 0.019, 0.019], [0.04, 0.019, 0.037, 0.034], [0.09, 0.029, 0.06, 0.051], [0.15, 0.041, 0.08, 0.065],
  [0.22, 0.056, 0.096, 0.079], [0.31, 0.069, 0.103, 0.089], [0.41, 0.076, 0.098, 0.091], [0.51, 0.074, 0.083, 0.084], [0.61, 0.066, 0.064, 0.07],
  [0.71, 0.053, 0.046, 0.051], [0.81, 0.039, 0.032, 0.032], [0.9, 0.027, 0.022, 0.018], [0.96, 0.02, 0.016, 0.011], [1, 0.012, 0.01, 0.007],
];

const round = (x: number, power: number) => Math.sign(x) * Math.abs(x) ** power;

/** Attribute "limb" says how far out on a flipper a point is, "pale" which side of a fin is light. */
export function makeWhale(): BufferGeometry {
  const spots: number[] = [], pale: number[] = [], limb: number[] = [], faces: number[] = [];

  /** A skin of closed rings, turned so that its outside is the outside. */
  const skin = (rings: number, around: number, at: (u: number, v: number) => Spot, light: (v: number) => number, reach: (u: number) => number) => {
    const first = spots.length / 3;
    for (let i = 0; i <= rings; i++) for (let k = 0; k < around; k++) {
      spots.push(...at(i / rings, k / around));
      pale.push(light(k / around));
      limb.push(reach(i / rings));
    }
    const mid = Math.floor(rings / 2), a = at(mid / rings, 0), b = at(mid / rings, 1 / around), c = at((mid + 1) / rings, 0), far = at(mid / rings, 0.5);
    const p = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], q = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], out = [a[0] - far[0], a[1] - far[1], a[2] - far[2]];
    const outward = (p[1] * q[2] - p[2] * q[1]) * out[0] + (p[2] * q[0] - p[0] * q[2]) * out[1] + (p[0] * q[1] - p[1] * q[0]) * out[2] > 0;
    for (let i = 0; i < rings; i++) for (let k = 0; k < around; k++) {
      const j = first + i * around + k, n = first + i * around + ((k + 1) % around), down = j + around, across = n + around;
      faces.push(...(outward ? [j, n, down, n, across, down] : [j, down, n, n, down, across]));
    }
  };

  skin(130, 56, (u, v) => {
    const t = u ** 1.35, a = v * Math.PI * 2, s = Math.sin(a), c = Math.cos(a);
    return [0.5 - t, round(s, 0.92) * line(BODY, s > 0 ? 1 : 2, t), round(c, 0.9) * line(BODY, 3, t)];
  }, () => 0, () => 0);

  /** A fin: an edge that leads, one that follows, and a thickness between them. */
  const fin = (root: Spot, span: Spot, bend: Spot, lead: (s: number) => number, chord: (s: number) => number, thick: (s: number) => number, side: number) => {
    const long = Math.hypot(...span), d = span.map((x) => x / long);
    // Along the fin's width: backwards, square to its length.
    const back = [-1 + d[0] * d[0], d[0] * d[1], d[0] * d[2]], size = Math.hypot(...back), w = back.map((x) => x / size);
    const n = [d[1] * w[2] - d[2] * w[1], d[2] * w[0] - d[0] * w[2], d[0] * w[1] - d[1] * w[0]];
    const up = n[1] < 0 ? -1 : 1;
    skin(44, 26, (u, v) => {
      const a = v * Math.PI * 2, along = 0.5 - 0.5 * Math.cos(a), above = Math.sin(a);
      const x = lead(u) + chord(u) * along, y = round(above, 0.8) * thick(u) * (1 - along * 0.72) * up;
      return [0, 1, 2].map((i) => root[i] + span[i] * u + bend[i] * u * u + w[i] * x + n[i] * y) as Spot;
    }, (v) => (v > 0.5 ? 1 : 0), (u) => (side ? side * u : 0));
  };

  for (const side of [1, -1]) {
    const knobs = (s: number) => -0.0042 * Math.abs(Math.sin(s * Math.PI * 7.5)) * (1 - s * 0.6);
    fin([0.235, -0.052, side * 0.062], [-0.115, -0.105, side * 0.235], [-0.085, 0.012, side * -0.02], knobs,
      (s) => (0.062 + 0.02 * Math.sin(Math.min(1, s * 1.6) * Math.PI)) * (1 - s ** 5) + 0.004, (s) => 0.0105 * (1 - s * 0.72), side);
    fin([-0.462, 0.001, side * -0.004], [-0.018, 0, side * 0.176], [-0.018, 0.012, 0], (s) => 0.062 * s ** 1.35 + 0.026 * s ** 6,
      (s) => 0.066 + 0.03 * Math.sin(Math.min(1, s * 2.1) * Math.PI * 0.5) - 0.088 * s ** 1.25, (s) => 0.0088 * (1 - s * 0.82), 0);
  }
  fin([-0.118, 0.052, 0], [-0.03, 0.04, 0], [-0.022, 0, 0], () => 0, (s) => 0.075 * (1 - s) ** 0.8 + 0.006, (s) => 0.0085 * (1 - s * 0.7), 0);

  const shape = new BufferGeometry();
  shape.setAttribute("position", new BufferAttribute(new Float32Array(spots), 3));
  shape.setAttribute("pale", new BufferAttribute(new Float32Array(pale), 1));
  shape.setAttribute("limb", new BufferAttribute(new Float32Array(limb), 1));
  shape.setIndex(faces);
  shape.computeVertexNormals();
  return shape;
}

/** The back bends up and down, more towards the tail, and the flippers row slowly. */
export const SWIM = /* glsl */ `
attribute float pale, limb;
uniform float uStroke;
centroid varying vec3 vPlace, vFace, vOwn, vTint;
void main() {
  vOwn = position;
  vTint = vec3(pale, abs(limb), 0.);
  float far = max(.36 - position.x, 0.) / .86;
  float reach = .1 * far * far, phase = uStroke + position.x * 4.6;
  float lift = reach * sin(phase) + .012 * sin(uStroke + 2.4);
  float lean = atan(-.2 * far / .86 * sin(phase) + reach * 4.6 * cos(phase));
  float c = cos(lean), s = sin(lean);
  vec3 p = vec3(position.x - position.y * s, lift + position.y * c, position.z);
  vec3 n = vec3(normal.x * c - normal.y * s, normal.x * s + normal.y * c, normal.z);
  float row = limb * limb;
  p.y += row * .075 * sin(uStroke * .5 + 1.);
  p.x += row * .03 * cos(uStroke * .5 + 1.);
  vec4 q = modelMatrix * vec4(p, 1.);
  vPlace = q.xyz;
  vFace = mat3(modelMatrix) * n;
  gl_Position = projectionMatrix * viewMatrix * q;
}`;

/** Slate above, cream below, with the pleats of the throat, the line of the mouth and an eye. */
export const HIDE = /* glsl */ `
  float t = .5 - vOwn.x;
  float blotch = noise(vOwn.xz * 46.) * .6 + noise(vOwn.xy * 90.) * .4;
  float mouth = -.004 - .2 * t - .5 * t * t;
  float border = mix(mouth, -.034 + .05 * smoothstep(.3, .72, t) - .05 * smoothstep(.62, .95, t), smoothstep(.1, .24, t));
  float dark = smoothstep(-.007, .007, vOwn.y - border + (blotch - .5) * .022);
  vec3 slate = uBack * (.72 + .5 * blotch), cream = uBelly * (.82 + .24 * blotch);
  float around = atan(vOwn.z, -vOwn.y + .02);
  float pleat = pow(abs(sin(around * 15.)), 6.) * smoothstep(.02, .07, t) * fall(.42, .6, t) * (1. - dark);
  colour = mix(cream * (1. - .5 * pleat), slate, dark);
  if (vTint.y > .02 || (vTint.x > .5)) colour = mix(slate, cream, vTint.x > .5 ? .85 : .16 * smoothstep(.2, .8, blotch));
  float lips = fall(.0006, .0026, abs(vOwn.y - mouth)) * fall(.17, .19, t) * step(vTint.y, .01);
  colour *= 1. - .75 * lips;
  vec2 eye = (vec2(t, vOwn.y) - vec2(.182, -.026)) / vec2(1., .8);
  float ball = length(eye) + step(.01, vTint.y);
  colour = mix(colour, slate * .8, fall(.0088, .0104, ball));
  colour = mix(colour, vec3(.004), fall(.0046, .0056, ball));
  gloss = .35;
  // It lives where little light is left, so it gets a bit more than its share.
  float sunny = smoothstep(-.3, 1., n.y);
  float ripples = texture2D(uNet, (vPlace.xz - uSun.xz * vPlace.y * .6) * .055).r;
  own = colour * lightAt(vPlace.y) * (.4 + .6 * sunny + 1.9 * sunny * ripples);
`;
