// The scene behind the page: a sea at dusk, seven letters that float in it, the weights that hold them up and a lighthouse.
import {
  AdditiveBlending, BufferAttribute, BufferGeometry, Color, CylinderGeometry, DataTexture, DepthTexture, DoubleSide, FloatType, Group,
  HalfFloatType, InstancedMesh, LatheGeometry, LinearFilter, LinearMipmapLinearFilter, Matrix4, Mesh, NoBlending, OrthographicCamera, PerspectiveCamera, Points, RedFormat,
  RepeatWrapping, RGBAFormat, Scene, ShaderMaterial, UnsignedIntType, Vector2, Vector3, Vector4, WebGLRenderer, WebGLRenderTarget,
  type IUniform, type Texture,
} from "three";
import { COVER, LENS, WORLD } from "./glsl.ts";
import { makeLetters, THICK } from "./letters.ts";
import { DAWN, DUSK, STORM, mixLook, type Look } from "./looks.ts";
import { SHAPE, waterAt } from "./waves.ts";
import { HIDE, SWIM, line, makeWhale } from "./whale.ts";

const HULL = 0.52; // where the red paint ends, from the foot of a letter
const DRAFT = 0.2; // how deep the letters sit
const LENS_AT = 0.7; // near plane. The water line crosses the picture there, as on the port of an underwater camera
const FAR = 1800;
const LIGHT = new Color("#ffdf9e"); // of the small lamp that swims with the money
const LAMP = new Vector3(46, 13.4, -118); // its x follows the width of the picture

/** What hangs under a letter: so many discs, their colour, and how deep the lowest one is. */
export type Stack = { count: number; depth: number; colour: string };
export type Place = { x: number; y: number };
export type Sea = ReturnType<typeof createSea>;

/**
 * Where the whale swims, seen from the camera, for each stage of the dive: on the way down from 2 to 3, and with the
 * camera on its way back up from 3 to 5. Then x, y, z, and how it is turned: heading, nose up, and roll.
 */
const COURSE = [
  [2.1, 34, 3, -16, -2.95, 0, 0], [2.38, 9.7, 3.3, -8, -2.78, -0.02, 0.06], [2.55, 7.6, 3.6, -8, -2.8, 0.02, 0.02], [2.72, 3, 5.6, -13, -2.95, 0.04, -0.06],
  [2.88, -9, 7.4, -20, -3.05, 0.02, 0], [3, -17, 7, -22, -3.1, 0, 0], [3.12, -34, -6, -16, -1.6, 0.2, 0], [3.3, -10, -7, -9, -0.35, 0.42, 0.12], [3.6, -2.5, -1.2, -7, -0.3, 0.5, 0.18],
  [4, 5, 4.2, -8, -0.42, 0.44, 0.1], [4.5, 16, 15, -14, -0.6, 0.3, 0],
];
const LONG = 15;

const MOST = 90; // discs in all
const DISC = 0.17;
const PITCH = 0.2;

type Disc = {
  rod: number; slot: number; from: Vector3 | null; went: number; wait: number;
  /** Shrinks to nothing when it leaves the treasury. */
  size: number; leaving: boolean; colour: Color; place: Vector3;
};

type Body = {
  group: Group; hull: Mesh; x: number; width: number;
  y: number; vy: number; roll: number; vroll: number; pitch: number; vpitch: number; held: number;
};

const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const ease = (x: number) => { const t = clamp(x); return t * t * (3 - 2 * t); };

/** With still, for people who asked for less motion, it draws one picture for every change instead of moving. */
export function createSea(canvas: HTMLCanvasElement, { quality = 1, still = false, tired }: { quality?: number; still?: boolean; tired?: () => void } = {}) {
  const renderer = new WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: "high-performance" });
  renderer.autoClear = false;
  const scene = new Scene();
  const camera = new PerspectiveCamera(30, 1, LENS_AT, FAR);
  const flat = new OrthographicCamera(-1, 1, 1, -1, 0, 1);

  // What the shaders share.
  const u = {
    uTime: { value: 0 }, uSwell: { value: 0.5 }, uFine: { value: 0.5 }, uEye: { value: camera.position },
    uSun: { value: new Vector3() }, uSunLight: { value: new Color() },
    uZenith: { value: new Color() }, uMid: { value: new Color() }, uLow: { value: new Color() }, uHorizon: { value: new Color() },
    uCloudLit: { value: new Color() }, uCloudShade: { value: new Color() }, uCloud: { value: 0 }, uStars: { value: 0 },
    uWater: { value: new Color() }, uGlow: { value: new Color() }, uSea: { value: new Color() },
    uLamp: { value: LAMP }, uBeam: { value: new Vector3(1, 0, 0) }, uBeamLight: { value: new Color() },
    uNet: { value: null as Texture | null },
    uUnproject: { value: new Matrix4() }, uTurn: { value: new Matrix4() }, uNear: { value: LENS_AT }, uFar: { value: FAR },
    uSize: { value: new Vector2(1, 1) },
    uPilot: { value: new Vector3(0, -3, 2) }, uPilotLight: { value: LIGHT.clone().multiplyScalar(1.6) },
    uPass: { value: 0 }, // 0 the picture, 1 mirrored in the surface, 2 what lies behind the surface
    uSeen: { value: null as Texture | null }, uSeenDepth: { value: null as Texture | null }, uMirror: { value: null as Texture | null },
    uRipples: { value: null as Texture | null },
  } satisfies Record<string, IUniform>;

  const target = (w: number, h: number, o: object = {}) =>
    new WebGLRenderTarget(w, h, { type: HalfFloatType, format: RGBAFormat, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false, ...o });
  const withDepth = (samples: number) =>
    target(1, 1, { depthBuffer: true, samples, depthTexture: new DepthTexture(1, 1, UnsignedIntType) });

  const picture = withDepth(4);
  const seen = withDepth(0);
  const mirror = target(1, 1, { depthBuffer: true, generateMipmaps: true, minFilter: LinearMipmapLinearFilter });
  u.uSeen.value = seen.texture; u.uSeenDepth.value = seen.depthTexture; u.uMirror.value = mirror.texture;

  // One triangle that covers the screen, for everything that works on whole images.
  const triangle = new BufferGeometry();
  triangle.setAttribute("position", new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const screen = new Mesh(triangle);
  screen.frustumCulled = false;
  const sheet = new Scene();
  sheet.add(screen);
  const pass = (fragment: string, uniforms: Record<string, IUniform>) =>
    new ShaderMaterial({ vertexShader: COVER, fragmentShader: fragment, uniforms, depthTest: false, depthWrite: false, blending: NoBlending });
  const run = (material: ShaderMaterial, to: WebGLRenderTarget | null) => {
    screen.material = material;
    renderer.setRenderTarget(to);
    renderer.render(sheet, flat);
  };

  // ---- Light that the waves focus into a moving net. It repeats every 8 units of noise.
  const net = target(512, 512, { wrapS: RepeatWrapping, wrapT: RepeatWrapping, generateMipmaps: false });
  const netPass = pass(/* glsl */ `
precision highp float;
uniform float uTime;
varying vec2 vUv;
float hash(vec2 p) { p = fract(p * vec2(123.34, 345.45)); p += dot(p, p + 34.345); return fract(p.x * p.y); }
float noise(vec2 p, float every) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  vec2 a = mod(i, every), b = mod(i + 1., every);
  return mix(mix(hash(a), hash(vec2(b.x, a.y)), f.x), mix(hash(vec2(a.x, b.y)), hash(b), f.x), f.y);
}
float web(vec2 p, float every, float t) {
  vec2 bend = vec2(noise(p + vec2(t, 0.), every), noise(p + vec2(0., t) + 3., every)) - .5;
  float ridge = 1. - abs(noise(p + bend * 1.9 + t * .5, every) * 2. - 1.);
  return pow(ridge, 7.);
}
void main() {
  float t = floor(uTime * 60.) / 60.;
  float a = web(vUv * 8. + vec2(t * .22, -t * .16), 8., t * .5);
  float b = web(vUv.yx * 8. - vec2(t * .19, t * .21) + 4., 8., t * .43);
  float c = web(vUv * 16. + vec2(-t * .3, t * .25), 16., t * .7);
  gl_FragColor = vec4(vec3(min(a, b) * 2.6 + a * b * 1.4 + c * .22), 1.);
}`, { uTime: u.uTime });
  u.uNet.value = net.texture;

  // ---- Ripples: a small height field around the letters, pushed by the pointer and by the letters themselves.
  const FIELD = new Vector4(-15, -8, 30, 20); // x, z, width, depth
  const cells = [320, 214] as const;
  const ripples = [0, 1].map(() => target(...cells, { type: FloatType, generateMipmaps: false }));
  const pushes = Array.from({ length: 7 }, () => new Vector4());
  const ripplePass = pass(/* glsl */ `
precision highp float;
uniform sampler2D uLast;
uniform vec4 uField;
uniform vec2 uCell;
uniform vec4 uTouch; // x, z, strength
uniform vec4 uPushes[7]; // x, half width, how fast it sinks
varying vec2 vUv;
void main() {
  vec4 c = texture2D(uLast, vUv);
  float n = texture2D(uLast, vUv + vec2(0., uCell.y)).x + texture2D(uLast, vUv - vec2(0., uCell.y)).x
          + texture2D(uLast, vUv + vec2(uCell.x, 0.)).x + texture2D(uLast, vUv - vec2(uCell.x, 0.)).x;
  float v = (c.y + (n * .25 - c.x) * 1.35) * .987;
  vec2 p = uField.xy + vUv * uField.zw;
  v -= uTouch.z * exp(-dot(p - uTouch.xy, p - uTouch.xy) * 5.);
  for (int i = 0; i < 7; i++) {
    vec4 k = uPushes[i];
    vec2 q = max(abs(p - vec2(k.x, 0.)) - vec2(k.y, .3), 0.);
    v -= k.z * exp(-dot(q, q) * 14.);
  }
  float edge = smoothstep(0., .08, min(min(vUv.x, 1. - vUv.x), min(vUv.y, 1. - vUv.y)));
  float h = (c.x + v) * mix(.9, .9985, edge);
  h = .3 * tanh(h / .3);
  gl_FragColor = vec4(h, v * mix(.9, 1., edge), 0., 1.);
}`, {
    uLast: { value: null }, uField: { value: FIELD }, uCell: { value: new Vector2(1 / cells[0], 1 / cells[1]) },
    uTouch: { value: new Vector4() }, uPushes: { value: pushes },
  });
  const RIPPLE = /* glsl */ `
uniform sampler2D uRipples;
const vec4 FIELD = vec4(${[FIELD.x, FIELD.y, FIELD.z, FIELD.w].map((v) => v.toFixed(1)).join(", ")});
float ripple(vec2 p) {
  vec2 uv = (p - FIELD.xy) / FIELD.zw;
  return any(greaterThan(abs(uv - .5), vec2(.5))) ? 0. : texture2D(uRipples, uv).x;
}
`;

  // ---- Sky, and the open water when the lens is under the surface.
  const sky = new Mesh(triangle, new ShaderMaterial({
    depthWrite: false, depthTest: false, uniforms: u,
    vertexShader: COVER,
    fragmentShader: /* glsl */ `
${WORLD}${LENS}
varying vec2 vUv;
void main() {
  vec3 ray = rayAt(vUv), d = normalize(ray);
  if (wetness(uEye + ray * uNear) > 0.) {
    gl_FragColor = vec4(through(vec3(0.), uEye, uEye + d * 400.), 1.);
    return;
  }
  vec3 c = air(d);
  if (d.y > 0.) {
    // High, thin streaks.
    vec2 p = d.xz / (d.y + .14);
    float t = uTime * .006;
    float a = fbm(vec2(p.x * .55 + t, p.y * 1.5) + fbm(p * .7 - t, 3) * 1.1, 5);
    float veil = smoothstep(.62 - uCloud * .3, .98 - uCloud * .22, a) * smoothstep(.05, .22, d.y);
    c = mix(c, mix(uCloudShade, uCloudLit, .75), veil * .72);
    // A bank of heaped clouds far out.
    vec2 q = vec2(atan(d.x, -d.z) * 4.2 + t * .8, d.y * 13.);
    float top = .35 + 2.5 * uCloud * pow(fbm(vec2(q.x * .55 + 4., 1.7), 3), 1.4) + .4 * uCloud;
    float puff = fbm(q * vec2(1.2, 1.35) + vec2(0., -t), 5);
    float lit = fbm(q * vec2(1.2, 1.35) + vec2(0., -t) + vec2(-.24, .3), 5);
    float bank = smoothstep(.0, .34, top - q.y + (puff - .5) * 1.7) * smoothstep(-.05, .3, q.y);
    vec3 tone = mix(uCloudShade, uCloudLit, clamp((puff - lit) * 3.4 + .34 + q.y * .16, 0., 1.));
    c = mix(c, mix(tone, uLow, exp(-q.y * 1.5) * .6), bank * .94);
    // Stars.
    vec2 s = vec2(atan(d.x, -d.z) * 90., asin(d.y) * 90.);
    float star = step(.985, hash(floor(s))) * fall(.0, .42, length(fract(s) - .5));
    c += star * uStars * (1. - bank) * (1. - veil) * smoothstep(.05, .4, d.y) * (.5 + .5 * sin(uTime * 2. + hash(floor(s) + 3.) * 40.));
  }
  gl_FragColor = vec4(c, 1.);
}`,
  }));
  sky.frustumCulled = false;
  sky.renderOrder = -10;
  scene.add(sky);

  // ---- Painted things: the letters, the rods, the weights and the lighthouse.
  const PAINTED_VERTEX = /* glsl */ `
centroid varying vec3 vPlace, vFace, vOwn, vTint;
void main() {
  vOwn = position;
  vTint = vec3(1.);
  mat4 m = modelMatrix;
  #ifdef USE_INSTANCING
    m = m * instanceMatrix;
  #endif
  #ifdef USE_INSTANCING_COLOR
    vTint = instanceColor;
  #endif
  vec4 p = m * vec4(position, 1.);
  vPlace = p.xyz;
  vFace = mat3(m) * normal;
  gl_Position = projectionMatrix * viewMatrix * p;
}`;
  const painted = (paint: string, extra: Record<string, IUniform> = {}, vertex = PAINTED_VERTEX) => new ShaderMaterial({
    side: DoubleSide, uniforms: { ...u, ...extra },
    vertexShader: vertex,
    fragmentShader: /* glsl */ `
${WORLD}${RIPPLE}${LENS}
uniform int uPass;
uniform vec3 uPilot, uPilotLight;
centroid varying vec3 vPlace, vFace, vOwn, vTint;
${Object.entries(extra).map(([k, v]) => `uniform ${v.value instanceof Color ? "vec3" : "float"} ${k};`).join("\n")}
void main() {
  float level = waves(vPlace.xz, ${SHAPE}).x + ripple(vPlace.xz);
  float under = level - vPlace.y;
  bool wetLens = uEye.y < 0.;
  if (uPass == 1 && (wetLens ? vPlace.y > 0. : vPlace.y < 0.)) discard;
  vec3 n = normalize(vFace), v = normalize(uEye - vPlace);
  if (uPass == 1) v.y = -v.y;
  vec3 colour = vec3(1.), own = vec3(0.);
  float gloss = .5;
  ${paint}
  // A wet band above the water line.
  float wet = fall(.0, .22, -under) ;
  colour *= mix(1., .72, wet * step(under, 0.));
  gloss = mix(gloss, .95, wet);

  vec3 reflected = reflect(-v, n);
  float facing = max(dot(n, v), 0.);
  vec3 light;
  if (under < 0.) {
    float sun = max(dot(n, uSun), 0.);
    vec3 around = mix(uWater * 1.4 + uLow * .22, mix(uLow, uMid, .55), n.y * .5 + .5);
    light = uSunLight * sun + around * .92 + uBeamLight * beamAt(vPlace) * max(dot(n, normalize(uLamp - vPlace)), 0.) * 1.5;
    vec3 c = colour * light;
    vec3 seenAir = reflected.y > 0. ? air(reflected) : mix(uWater * 1.2, uLow * .5, pow(1. + reflected.y, 4.));
    float coat = (.045 + .955 * pow(1. - facing, 5.)) * gloss;
    vec3 h = normalize(uSun + v);
    c = mix(c, seenAir, coat) + uSunLight * pow(max(dot(n, h), 0.), 180.) * gloss * .7;
    gl_FragColor = vec4(c + own, 1.);
  } else {
    vec3 left = lightAt(vPlace.y);
    vec2 across = vPlace.xz - uSun.xz * vPlace.y * .6;
    float web = texture2D(uNet, across * .085).r;
    float down = n.y * .5 + .5;
    light = left * (.32 + .75 * down) + left * uSunLight * web * smoothstep(-.2, .7, n.y + .35) * exp(vPlace.y * .09) * 1.25;
    vec3 lamp = uPilot - vPlace;
    float near = dot(lamp, lamp);
    light += uPilotLight * (.35 + .65 * max(dot(n, lamp / sqrt(near)), 0.)) / (.35 + near * .9);
    vec3 c = colour * light;
    float rim = pow(1. - facing, 3.);
    c += left * rim * (.25 + .5 * down) * gloss * .55;
    c += own;
    if (uPass == 0) c = through(c, uEye, vPlace);
    if (uPass == 1) {
      // Seen in the underside of the surface: only the part of the way beyond the surface is left to add.
      vec3 image = vec3(vPlace.x, -vPlace.y, vPlace.z);
      vec3 cross = mix(uEye, image, uEye.y / (uEye.y - image.y));
      c = through(c, vec3(cross.x, -.001, cross.z), vPlace);
    }
    gl_FragColor = vec4(c, 1.);
  }
}`,
  });

  const letterPaint = painted(/* glsl */ `
  float line = ${HULL.toFixed(2)};
  float w = fwidth(vOwn.y) + .002;
  float top = smoothstep(line - w, line + w, vOwn.y);
  float stripe = smoothstep(line - w, line + w, vOwn.y) * (1. - smoothstep(line + .05 - w, line + .05 + w, vOwn.y));
  colour = mix(uHullPaint, uTopPaint, top);
  colour = mix(colour, uStripePaint, stripe);
  colour *= .95 + .07 * noise(vOwn.xy * 9.) ;
  gloss = .55;
`, { uTopPaint: { value: new Color("#fff0d9") }, uHullPaint: { value: new Color("#ea3f23") }, uStripePaint: { value: new Color("#1c2350") } });

  const bodies: Body[] = makeLetters().map((l) => {
    const group = new Group();
    const hull = new Mesh(l.geometry, letterPaint);
    hull.position.y = -DRAFT;
    group.position.x = l.x;
    group.add(hull);
    scene.add(group);
    return { group, hull, x: l.x, width: l.width, y: -5, vy: 0, roll: 0, vroll: 0, pitch: 0, vpitch: 0, held: 0 };
  });

  // The weights: discs on a rod under each letter. The page says how many and how deep.
  const rod = new CylinderGeometry(0.035, 0.035, 1, 14, 1, true);
  rod.translate(0, -0.5, 0);
  const stop = new LatheGeometry([[0, -0.1], [0.12, -0.09], [0.17, -0.03], [0.17, 0.03], [0.1, 0.07], [0, 0.07]].map(([x, y]) => new Vector2(x, y)), 24);
  const rodPaint = painted("if (uPass == 2 && !wetLens) discard; colour = vec3(1., .93, .82); own = vec3(.05, .07, .08); gloss = .9;");
  const beamGeometry = new CylinderGeometry(0.07, 0.07, 1, 12);
  beamGeometry.rotateZ(Math.PI / 2);
  const keelPaint = painted("colour = vec3(.82, .05, .015); gloss = .6;");
  const rods = bodies.map((b) => {
    const group = new Group(), line = new Mesh(rod, rodPaint), foot = new Mesh(stop, rodPaint);
    // A bar joins the feet of the letter, so the rod hangs from something under an A too.
    const bar = new Mesh(beamGeometry, keelPaint);
    bar.scale.x = b.width * 0.9;
    group.add(line, foot, bar);
    scene.add(group);
    return { group, line, foot, count: 0, depth: 3, toDepth: 3, sway: 0, vsway: 0, colour: new Color("#fff") };
  });
  const R = 0.66, r = 0.055, h = DISC / 2;
  const edge = Array.from({ length: 7 }, (_, i) => (i / 6) * (Math.PI / 2));
  const discs = new InstancedMesh(new LatheGeometry([
    new Vector2(0.05, -h), new Vector2(R - r, -h), ...edge.map((t) => new Vector2(R - r + Math.sin(t) * r, -h + r - Math.cos(t) * r)),
    ...edge.map((t) => new Vector2(R - r + Math.cos(t) * r, h - r + Math.sin(t) * r)), new Vector2(R * 0.72, h), new Vector2(R * 0.68, h - 0.02), new Vector2(R * 0.3, h - 0.02), new Vector2(R * 0.27, h), new Vector2(0.05, h),
  ], 56), painted(/* glsl */ `
  colour = vTint;
  own = vTint * vTint * mix(.45, 1.05, n.y * .5 + .5);
  gloss = .75;
`), MOST);
  discs.frustumCulled = false;
  discs.count = 0;
  discs.setColorAt(0, new Color());
  scene.add(discs);
  let pile: Disc[] = [];

  /** The light that goes with the money. */
  const pilot = { place: new Vector3(-6, -3, 2.2), to: new Vector3(), v: new Vector3() };
  const TRAIL = 46;
  const wake = Array.from({ length: TRAIL }, () => pilot.place.clone());
  const spark = new BufferGeometry();
  spark.setAttribute("position", new BufferAttribute(new Float32Array(TRAIL * 3), 3));
  spark.setAttribute("age", new BufferAttribute(new Float32Array(TRAIL).map((_, i) => i / TRAIL), 1));
  const sparkPaint = new ShaderMaterial({
    transparent: true, depthWrite: false, blending: AdditiveBlending, uniforms: u,
    vertexShader: /* glsl */ `
uniform vec2 uSize;
uniform vec3 uEye;
attribute float age;
varying float vAge;
void main() {
  vAge = age;
  vec4 p = viewMatrix * vec4(position, 1.);
  gl_Position = projectionMatrix * p;
  gl_PointSize = uSize.y * (age == 0. ? 2.6 : .34 * (1. - age)) / max(-p.z, 1.);
}`,
    fragmentShader: /* glsl */ `
precision highp float;
uniform vec3 uPilotLight, uEye;
varying float vAge;
void main() {
  if (uEye.y > .2) discard;
  float d = length(gl_PointCoord - .5) * 2.;
  float a = vAge == 0. ? exp(-d * d * 5.) * .16 * (1. - smoothstep(.7, 1., d)) + 2.6 * exp(-d * d * 420.) : exp(-d * d * 5.) * .1 * (1. - vAge) * (1. - vAge);
  gl_FragColor = vec4(uPilotLight * a, 1.);
}`,
  });
  const sparks = new Points(spark, sparkPaint);
  sparks.frustumCulled = false;
  sparks.renderOrder = 10;
  scene.add(sparks);

  // ---- The whale.
  const stroke = { value: 0 };
  const whale = new Mesh(makeWhale(), painted(HIDE, { uBack: { value: new Color("#5b6d7c") }, uBelly: { value: new Color("#fff0d9") }, uStroke: stroke }, SWIM));
  whale.scale.setScalar(LONG);
  whale.rotation.order = "YZX";
  whale.frustumCulled = whale.visible = false;
  scene.add(whale);
  /** Its place and turn as in COURSE, and whether the camera is deep enough to meet it. */
  const course = { now: [0, 0, 0, 0, 0, 0], met: false };

  // ---- The lighthouse.
  const tower = new Group();
  const profile = [[2.6, 0], [2.2, 2], [1.75, 6], [1.5, 10.2], [2.25, 10.5], [2.25, 11.1], [1.2, 11.1], [1.2, 13.4], [1.55, 13.5], [0.9, 14.4], [0.15, 14.9], [0.1, 16.2], [0, 16.2]];
  tower.add(new Mesh(new LatheGeometry(profile.map(([x, y]) => new Vector2(x, y)), 40), painted(/* glsl */ `
  float red = step(3.4, vOwn.y) * step(vOwn.y, 6.9) + step(10.2, vOwn.y) * step(vOwn.y, 11.12) + step(13.4, vOwn.y);
  colour = mix(vec3(1., .94, .86), vec3(.9, .2, .11), clamp(red, 0., 1.));
  if (vOwn.y > 11.12 && vOwn.y < 13.4) own = uBeamLight * 1.6 + vec3(1.2, .8, .4);
`)));
  const rock = new LatheGeometry([[0, 1.1], [3.4, 0.9], [5.6, 0.1], [7.4, -1.6], [9.5, -4]].map(([x, y]) => new Vector2(x, y)), 48);
  const at = rock.attributes.position;
  for (let i = 0; i < at.count; i++) {
    const a = Math.atan2(at.getZ(i), at.getX(i)), r = Math.hypot(at.getX(i), at.getZ(i));
    const k = 1 + 0.22 * Math.sin(a * 3 + 1) + 0.12 * Math.sin(a * 7 + r) + 0.06 * Math.sin(a * 13);
    at.setXYZ(i, at.getX(i) * k * 1.5, at.getY(i) + Math.sin(a * 5 + r * 2) * 0.35, at.getZ(i) * k);
  }
  rock.computeVertexNormals();
  tower.add(new Mesh(rock, painted("colour = vec3(.17, .16, .22) * (.7 + .6 * noise(vOwn.xz * 2.)); gloss = .3;")));
  tower.position.set(LAMP.x, 0, LAMP.z);
  scene.add(tower);

  const cone = new CylinderGeometry(9.5, 0.7, 170, 48, 1, true);
  cone.translate(0, 85, 0);
  cone.rotateZ(-Math.PI / 2);
  const beamPaint = new ShaderMaterial({
    side: DoubleSide, transparent: true, depthWrite: false, blending: AdditiveBlending, uniforms: { ...u, uStrength: { value: 1 } },
    vertexShader: /* glsl */ `
varying vec3 vOwn, vPlace, vFace;
void main() {
  vOwn = position;
  vec4 p = modelMatrix * vec4(position, 1.);
  vPlace = p.xyz;
  vFace = mat3(modelMatrix) * normal;
  gl_Position = projectionMatrix * viewMatrix * p;
}`,
    fragmentShader: /* glsl */ `
${WORLD}
uniform float uStrength;
varying vec3 vOwn, vPlace, vFace;
void main() {
  if (uEye.y < 0.) discard;
  float side = abs(dot(normalize(vFace), normalize(uEye - vPlace)));
  float a = pow(side, 2.2) * exp(-vOwn.x * .022) * fall(120., 170., vOwn.x);
  gl_FragColor = vec4(uBeamLight * a * uStrength, 1.);
}`,
  });
  const beams = new Group();
  const front = new Mesh(cone, beamPaint), back = new Mesh(cone, beamPaint);
  back.rotation.y = Math.PI;
  back.scale.setScalar(0.6);
  beams.add(front, back);
  beams.position.copy(LAMP);
  scene.add(beams);

  // ---- The surface: rings around the viewer that grow with distance.
  const RINGS = 300, AROUND = 420;
  const surface = new BufferGeometry();
  const spots = new Float32Array((RINGS + 1) * AROUND * 3);
  const faces = new Uint32Array(RINGS * AROUND * 6);
  for (let r = 0, i = 0; r <= RINGS; r++) {
    const radius = r === 0 ? 0 : 0.25 * Math.pow(FAR * 0.98 / 0.25, (r - 1) / (RINGS - 1));
    for (let a = 0; a < AROUND; a++, i += 3) {
      const angle = (a / AROUND) * Math.PI * 2;
      spots[i] = Math.cos(angle) * radius;
      spots[i + 2] = Math.sin(angle) * radius;
    }
  }
  for (let r = 0, i = 0; r < RINGS; r++) for (let a = 0; a < AROUND; a++) {
    const p = r * AROUND + a, q = r * AROUND + ((a + 1) % AROUND);
    faces.set([p, q, p + AROUND, q, q + AROUND, p + AROUND], i);
    i += 6;
  }
  surface.setAttribute("position", new BufferAttribute(spots, 3));
  surface.setIndex(new BufferAttribute(faces, 1));
  const water = new Mesh(surface, new ShaderMaterial({
    side: DoubleSide, uniforms: u,
    vertexShader: /* glsl */ `
${WORLD}${RIPPLE}
centroid varying vec3 vPlace;
void main() {
  vec3 p = vec3(position.x + uEye.x, 0., position.z + uEye.z);
  float away = length(position.xz);
  p.y = (waves(p.xz, ${SHAPE}).x) * fall(150., 900., away) + ripple(p.xz);
  vPlace = p;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
}`,
    fragmentShader: /* glsl */ `
${WORLD}${RIPPLE}${LENS}
uniform vec2 uSize;
uniform sampler2D uSeen, uSeenDepth, uMirror;
centroid varying vec3 vPlace;
void main() {
  vec3 to = vPlace - uEye;
  float away = length(to);
  vec3 v = -to / away;
  float here = max(dot(to, -normalize(vec3(uTurn[2]))), uNear);
  int detail = int(mix(28., 10., smoothstep(8., 160., away)));
  vec2 g = slope(vPlace.xz, detail);
  float e = .09;
  g += vec2(ripple(vPlace.xz + vec2(e, 0.)) - ripple(vPlace.xz - vec2(e, 0.)), ripple(vPlace.xz + vec2(0., e)) - ripple(vPlace.xz - vec2(0., e))) / (2. * e);
  g /= 1. + away * .012;
  vec3 n = normalize(vec3(-g.x, 1., -g.y));
  vec2 uv = gl_FragCoord.xy / uSize;

  vec3 lens = uEye + to / here * uNear;
  if (wetness(lens) < 0.) {
    v = normalize(lens - vPlace);
    float facing = max(dot(n, v), .0);
    float fresnel = .02 + .98 * pow(1. - facing, 5.);
    vec3 r = reflect(-v, n);
    r.y = abs(r.y) + .015;
    r = normalize(r);
    vec3 mirrored = air(r);
    vec4 near = texture2D(uMirror, uv + vec2(n.x, n.z * 1.6) * .11 * smoothstep(0., 9., away));
    mirrored = mix(mirrored, near.rgb, clamp(near.a, 0., 1.));

    // What lies under the surface, bent by it.
    vec2 bent = uv + n.xz * .05;
    float depth = distanceAt(texture2D(uSeenDepth, bent).r);
    if (depth < here) { bent = uv; depth = distanceAt(texture2D(uSeenDepth, bent).r); }
    float path = max(depth - here, 0.) * away / here;
    vec4 below = texture2D(uSeen, bent);
    vec3 clear = exp(-path * vec3(1.1, .42, .34));
    float crest = smoothstep(-.12, .42, vPlace.y / max(uSwell, .3));
    vec3 body = uWater * uGlow * (1.15 + 1.5 * crest) * (.55 + .6 * facing);
    vec3 inside = mix(body, below.rgb * vec3(.82, .95, .95), clear * below.a);

    vec3 c = mix(inside, mirrored, fresnel);
    // Glitter from the sun and from the lighthouse.
    vec3 h = normalize(uSun + v);
    c += uSunLight * pow(max(dot(n, h), 0.), 220.) * 1.3;
    vec3 l = uLamp - vPlace;
    float far = length(l);
    h = normalize(l / far + v);
    c += uBeamLight * (pow(max(dot(n, h), 0.), 260.) * (3.5 * beamAt(vPlace) + .45) + .035 * beamAt(vPlace)) * fall(20., 200., far);
    // Froth where the surface meets a letter.
    float touch = fall(.0, .16, path) * below.a * fall(10., 60., away);
    float froth = touch * smoothstep(.35, .75, noise(vPlace.xz * 13. + uTime * .3) * .6 + noise(vPlace.xz * 31.) * .5);
    c = mix(c, (uLow * .8 + uSunLight * .35), froth * .75);
    // The far sea takes on the colour of the air.
    c = mix(c, mix(uHorizon, uLow, .35), 1. - exp(-pow(away / 620., 1.6)));
    gl_FragColor = vec4(c, 1.);
  } else {
    // From below: the sky shows through a round window overhead, and around it the surface is a mirror.
    vec3 d = -n;
    vec3 bentRay = refract(-v, d, 1.33);
    vec3 c;
    float edge = 0.;
    vec3 back = reflect(-v, d);
    vec2 calm = waves(vPlace.xz, 12).yz;
    vec4 near = textureLod(uMirror, uv - calm * vec2(.16, .3), 2.4 + smoothstep(4., 30., away) * 1.4);
    vec3 deep = through(vec3(0.), vec3(vPlace.x, -.01, vPlace.z), vPlace + normalize(vec3(back.x, min(back.y, -.02), back.z)) * 200.);
    vec3 mirrored = mix(deep, near.rgb / max(near.a, .01), clamp(near.a, 0., 1.) * .5);
    if (dot(bentRay, bentRay) > 0.) {
      float facing = max(dot(-v, n), 0.);
      float k = 1. - max(dot(bentRay, n), 0.);
      float f = .02 + .98 * pow(k, 5.);
      vec3 above = air(normalize(vec3(bentRay.x, abs(bentRay.y) + .02, bentRay.z)));
      vec4 out1 = texture2D(uSeen, uv + n.xz * .2);
      float outDepth = distanceAt(texture2D(uSeenDepth, uv + n.xz * .2).r);
      if (out1.a > .5 && outDepth > here) above = out1.rgb;
      vec3 h = normalize(normalize(bentRay) + uSun);
      above += uSunLight * pow(max(dot(normalize(bentRay), uSun), 0.), 40.) * 2.;
      c = mix(above, mirrored, f);
    } else c = mirrored;
    c += uGlow * .06 * texture2D(uNet, vPlace.xz * .06).r;
    gl_FragColor = vec4(through(c, uEye, vPlace), 1.);
  }
}`,
  }));
  water.frustumCulled = false;
  water.renderOrder = 5;
  scene.add(water);

  // ---- Specks in the water, so depth can be felt.
  const SPECKS = 1400;
  const specks = new BufferGeometry();
  const speck = new Float32Array(SPECKS * 4);
  for (let i = 0; i < speck.length; i++) speck[i] = Math.random();
  specks.setAttribute("position", new BufferAttribute(new Float32Array(SPECKS * 3), 3));
  specks.setAttribute("seed", new BufferAttribute(speck, 4));
  const dust = new Points(specks, new ShaderMaterial({
    transparent: true, depthWrite: false, blending: AdditiveBlending, uniforms: u,
    vertexShader: /* glsl */ `
${WORLD}
attribute vec4 seed;
uniform vec2 uSize;
varying float vFade;
void main() {
  vec3 box = vec3(34., 20., 26.);
  vec3 p = seed.xyz * box + vec3(sin(uTime * .13 + seed.w * 40.) * .8, -uTime * (.05 + seed.w * .1), cos(uTime * .11 + seed.x * 30.) * .8);
  p = mod(p - uEye + box * .5, box) - box * .5 + uEye + vec3(0., 0., -13.);
  float away = length(p - uEye);
  vFade = step(p.y, -.15) * fall(12., 26., away) * smoothstep(1., 3., away) * (.25 + .75 * seed.w);
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
  gl_PointSize = uSize.y * (.0022 + .0055 * seed.w * seed.w) * 9. / max(away, 1.) + 1.;
}`,
    fragmentShader: /* glsl */ `
${WORLD}
varying float vFade;
void main() {
  float d = length(gl_PointCoord - .5) * 2.;
  gl_FragColor = vec4(lightAt(uEye.y) * vec3(.75, .95, 1.) * vFade * fall(.2, 1., d) * .33, 1.);
}`,
  }));
  dust.frustumCulled = false;
  dust.renderOrder = 9;
  scene.add(dust);

  // ---- Bright parts bleed a little. Halved four times, then added back up.
  const steps = [0, 1, 2, 3, 4].map(() => target(1, 1));
  const shrink = pass(/* glsl */ `
precision highp float;
uniform sampler2D uFrom;
uniform vec2 uPixel;
uniform float uCut;
varying vec2 vUv;
vec3 take(vec2 o) {
  vec3 c = min(texture2D(uFrom, vUv + o * uPixel).rgb, vec3(24.));
  float m = max(c.r, max(c.g, c.b));
  return c * mix(1., smoothstep(.85, 1.7, m), uCut);
}
void main() {
  vec3 c = take(vec2(0.)) * 4.;
  c += take(vec2(-1., -1.)) + take(vec2(1., -1.)) + take(vec2(-1., 1.)) + take(vec2(1., 1.));
  gl_FragColor = vec4(c / 8., 1.);
}`, { uFrom: { value: null }, uPixel: { value: new Vector2() }, uCut: { value: 0 } });
  const grow = pass(/* glsl */ `
precision highp float;
uniform sampler2D uFrom, uOver;
uniform vec2 uPixel;
varying vec2 vUv;
void main() {
  vec3 c = vec3(0.);
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++)
    c += texture2D(uFrom, vUv + vec2(x, y) * uPixel).rgb * float((2 - abs(x)) * (2 - abs(y)));
  gl_FragColor = vec4(c / 16. * .85 + texture2D(uOver, vUv).rgb, 1.);
}`, { uFrom: { value: null }, uOver: { value: null }, uPixel: { value: new Vector2() } });
  const grown = [0, 1, 2, 3].map(() => target(1, 1));

  // ---- The final picture: shafts of light, the water line on the lens, tone and grain.
  const develop = pass(/* glsl */ `
${WORLD}${LENS}
uniform sampler2D uPicture, uDepth, uBloom;
uniform vec2 uSize;
uniform float uShown;
varying vec2 vUv;
vec3 tone(vec3 c) {
  // Keeps hues and only rolls off what is brighter than the screen (Khronos PBR Neutral).
  float low = min(c.r, min(c.g, c.b));
  c -= low < .08 ? low - 6.25 * low * low : .04;
  float peak = max(c.r, max(c.g, c.b));
  if (peak < .76) return c;
  float d = .24, to = 1. - d * d / (peak + d - .76);
  c *= to / peak;
  return mix(c, vec3(to), 1. - 1. / (.15 * (peak - to) + 1.));
}
float grain(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))); }
void main() {
  vec3 ray = rayAt(vUv), d = normalize(ray);
  vec3 lens = uEye + ray * uNear;
  bool close = abs(uEye.y) < 1.4;
  float wet = close ? wetness(lens) : -uEye.y;
  vec2 uv = vUv;
  float line = 0.;
  if (close) {
    // Water climbs the glass a little where the surface touches it, and bends the picture there.
    float pixel = length(vec2(dFdx(wet), dFdy(wet)));
    float s = wet / max(pixel * uSize.y, 1e-5);
    line = exp(-pow(s * 95., 2.));
    uv.y += (s > 0. ? -1. : 1.) * exp(-abs(s) * 60.) * .02;
  }
  vec3 c = texture2D(uPicture, uv).rgb;
  if (wet > 0.) {
    float reach = min(distanceAt(texture2D(uDepth, uv).r) * length(ray), 46.);
    vec3 slant = vec3(uSun.x * .55, 1., uSun.z * .55);
    float sum = 0., jitter = grain(gl_FragCoord.xy + fract(uTime) * 61.);
    for (int i = 0; i < 18; i++) {
      float s = (float(i) + jitter) / 18.;
      vec3 p = uEye + d * reach * s * s;
      float w = 2. * s;
      vec2 q = (p.xz - slant.xz * p.y) * .021;
      sum += w * smoothstep(.1, 1.1, texture2D(uNet, q).r) * exp(p.y * .1 - reach * s * s * .03);
    }
    c += uGlow * uSunLight * vec3(.34, .8, .9) * sum / 18. * reach * .02;
  }
  c = mix(c, c * .55 + uGlow * .05, line);
  c += texture2D(uBloom, uv).rgb * .16;
  vec2 m = vUv - .5;
  c *= 1. - dot(m, m) * .42;
  c = tone(c);
  c = mix(c * 12.92, 1.055 * pow(max(c, 0.), vec3(1. / 2.4)) - .055, step(.0031308, c));
  c += (grain(gl_FragCoord.xy + fract(uTime * 7.) * 113.) - .5) * .018;
  gl_FragColor = vec4(c * uShown, 1.);
}`, {
    ...u, uPicture: { value: picture.texture }, uDepth: { value: picture.depthTexture }, uBloom: { value: grown[0].texture }, uShown: { value: 1 },
  });

  // ---- State the page controls.
  let weather = 0, weatherTo = 0, dawn = 0, dawnTo = 0, dive = 0, diveTo = 0, last = 0, frame = 0, clock = 0, ratio = 1, aspect = 2;
  let width = 1, height = 1, detail = quality, stale = true;
  /** Pixels on the right that a panel covers. The word and its weights keep to what is left. */
  let aside = 0, asideTo = 0;
  /** The light hurries while somebody thinks, and stays at one stack when that is what they look at. */
  let busy = 0, busyTo = 0, phase = 0, watched: number | null = null;
  const pointer = { x: 0, y: 0, moved: 0, on: false, wx: 0, wz: 0, vx: 0, vz: 0 };
  let look: Look = DUSK;

  function resize() {
    const box = canvas.getBoundingClientRect();
    width = Math.max(1, box.width); height = Math.max(1, box.height);
    aspect = width / height;
    ratio = Math.min(window.devicePixelRatio || 1, 1.5) * detail;
    const w = Math.round(width * ratio), h = Math.round(height * ratio);
    renderer.setPixelRatio(1);
    renderer.setSize(w, h, false);
    picture.setSize(w, h);
    for (const t of [seen, mirror]) t.setSize(Math.ceil(w * 0.6), Math.ceil(h * 0.6));
    let bw = w, bh = h;
    steps.forEach((t, i) => {
      bw = Math.max(2, bw >> 1); bh = Math.max(2, bh >> 1);
      t.setSize(bw, bh);
      if (i < 4) grown[i].setSize(bw, bh);
    });
    frameUp();
    stale = true;
  }

  function frameUp() {
    if (aside < 0.5) {
      camera.clearViewOffset();
      camera.aspect = aspect;
      camera.updateProjectionMatrix();
    } else camera.setViewOffset(width, height, aside / 2, 0, width, height);
    LAMP.x = 0.905 * Math.tan((camera.fov * Math.PI) / 360) * aspect * (fitted() - LAMP.z);
    tower.position.x = beams.position.x = LAMP.x;
  }

  /** How far back the camera stands for the word to fill most of the width. */
  const fitted = () => 10.9 / (Math.tan((camera.fov * Math.PI) / 360) * Math.max((width - aside) / height, 0.4));

  /** Where the camera is for each stage of the dive. */
  function aim() {
    // On a very wide window the deepest stack decides how far back the camera has to be.
    const fit = fitted(), below = Math.max(fit * 1.12, 21.5);
    const keys: [at: number, y: number, z: number, look: number][] = [
      [0, 2.35, fit, 0.62], [0.42, 0.62, fit * 0.98, 0.42], [0.58, -0.62, fit * 0.98, -0.5], [1, -5.65, below, -5], [2, -17, below, -17.5], [3, -24, below, -25],
    ];
    let i = 0;
    while (i < keys.length - 2 && dive > keys[i + 1][0]) i++;
    const a = keys[i], b = keys[i + 1];
    const t = clamp((dive - a[0]) / (b[0] - a[0]));
    const k = i === 1 ? t : ease(t);
    const at = (n: 1 | 2 | 3) => a[n] + (b[n] - a[n]) * k;
    const sway = 0.12 * (1 + weather * 2.2);
    camera.position.set(Math.sin(clock * 0.21) * sway + pointer.x * 0.35, at(1) + Math.sin(clock * 0.33) * sway * 0.35, at(2));
    camera.lookAt(pointer.x * 0.1, at(3), 0);
    camera.rotateZ(Math.sin(clock * 0.27) * 0.004 * (1 + weather * 3));
    camera.updateMatrixWorld();
    u.uUnproject.value.copy(camera.projectionMatrixInverse);
    u.uTurn.value.copy(camera.matrixWorld);
  }

  function paint(next: Look) {
    look = next;
    for (const [name, value] of [["uZenith", look.zenith], ["uMid", look.mid], ["uLow", look.low], ["uHorizon", look.horizon], ["uCloudLit", look.cloudLit], ["uCloudShade", look.cloudShade], ["uSunLight", look.sunLight], ["uWater", look.water], ["uGlow", look.glow], ["uSea", look.sea], ["uBeamLight", look.beam]] as const) u[name].value.setRGB(...value);
    u.uCloud.value = look.cloud; u.uStars.value = look.stars; u.uSwell.value = look.swell; u.uFine.value = look.fine;
    u.uSun.value.set(...look.sun).normalize();
    beamPaint.uniforms.uStrength.value = look.beamSeen;
  }

  /** Buoyancy: each letter follows the water under it and is pulled back upright by its weight. */
  function float(dt: number) {
    const t = u.uTime.value;
    bodies.forEach((b, i) => {
      const half = b.width / 2;
      const l = waterAt(b.x - half * 0.7, 0, t, look.swell), r = waterAt(b.x + half * 0.7, 0, t, look.swell), m = waterAt(b.x, 0, t, look.swell);
      const start = 0.35 + [3, 1, 4, 0, 5, 2, 6][i] * 0.13;
      const free = clock > start;
      const level = (l.height + r.height + m.height) / 3;
      const before = b.vy;
      if (free) {
        b.vy += ((level - b.y) * 17 - b.vy * 2.1) * dt;
        b.y += b.vy * dt;
      }
      const lean = Math.atan2(r.height - l.height, half * 1.4) * 0.75;
      b.vroll += ((lean - b.roll) * 11 - b.vroll * 1.5) * dt;
      b.roll += b.vroll * dt;
      b.vpitch += ((-m.dz * 0.55 - b.pitch) * 12 - b.vpitch * 1.7) * dt;
      b.pitch += b.vpitch * dt;
      b.roll = clamp(b.roll, -0.9, 0.9);
      b.group.position.set(b.x, b.y, 0);
      b.group.rotation.set(b.pitch, 0, b.roll);
      const splash = free && b.y > -2 && b.y < 0.5 ? clamp((b.vy + before) / 2, -2.5, 2.5) * -0.0011 : 0;
      pushes[i].set(b.x, half * 0.8, splash + b.vroll * 0.0004, 0);

      const w = rods[i];
      w.depth += (w.toDepth - w.depth) * (1 - Math.exp(-dt * 2.2));
      w.vsway += ((b.roll * 0.4 - w.sway) * 2.6 - w.vsway * 0.7) * dt;
      w.sway += w.vsway * dt;
      w.group.position.set(b.x, b.y - DRAFT + 0.05, 0);
      w.group.rotation.set(b.pitch * 0.35, 0, w.sway);
      w.line.scale.set(1, w.depth, 1);
      w.foot.position.y = -w.depth;
      w.group.updateMatrixWorld();
    });
    stack(dt);
    roam(dt);
    guide(dt);
  }

  /** The whale keeps to its course. When the page jumps, it swims after. */
  function roam(dt: number) {
    const at = dawnTo > 0 ? 6 - dive : dive;
    const met = at > COURSE[0][0] && at < COURSE[COURSE.length - 1][0];
    let moved = 0;
    course.now = course.now.map((v, i) => {
      const to = line(COURSE, i + 1, at), next = met && course.met ? v + (to - v) * (1 - Math.exp(-dt * 1.9)) : to;
      if (i < 3) moved += Math.abs(next - v);
      return next;
    });
    course.met = met;
    if (!met) return;
    stroke.value += dt * 1.15 + Math.min(moved * 0.12, dt * 2.6);
    const [x, y, z, heading, nose, roll] = course.now;
    whale.position.set(x + Math.sin(clock * 0.13) * 0.5, camera.position.y + y + Math.sin(clock * 0.19) * 0.35, z);
    whale.rotation.set(roll + Math.sin(clock * 0.17) * 0.05, heading + Math.sin(clock * 0.11) * 0.05, nose + Math.sin(stroke.value + 1) * 0.012);
    whale.updateMatrixWorld();
  }

  const spin = new Matrix4(), goal = new Vector3(), grow1 = new Vector3();
  /** Discs sit on the foot of their rod. One that changes rods slides up, crosses under the letters and slides down. */
  function stack(dt: number) {
    pile = pile.filter((p) => !(p.leaving && p.went >= 1));
    pile.forEach((p, i) => {
      const w = rods[p.rod];
      goal.set(0, -w.depth + 0.07 + PITCH * (p.slot + 0.5), 0).applyMatrix4(w.group.matrixWorld);
      if (p.wait > 0) p.wait -= dt;
      else if (p.went < 1) p.went = Math.min(1, p.went + dt / 1.7);
      if (p.from) {
        const t = p.went, lane = -1.15;
        const up = ease(t / 0.36), over = ease((t - 0.24) / 0.5), down = ease((t - 0.62) / 0.38);
        const start = p.from;
        p.place.set(start.x + (goal.x - start.x) * over, 0, Math.sin(over * Math.PI) * 0.9);
        p.place.y = t < 0.5 ? start.y + (lane - start.y) * up : lane + (goal.y - lane) * down;
        if (p.leaving) { p.place.set(start.x, start.y + (lane - start.y) * up + t * t * 2.2, start.z + t * 1.5); p.size = 1 - ease((t - 0.55) / 0.45); }
        if (t >= 1) p.from = null;
      } else p.place.lerp(goal, 1 - Math.exp(-dt * 16));
      if (!p.leaving) p.size = Math.min(1, p.size + dt * 3);
      spin.extractRotation(w.group.matrixWorld);
      spin.scale(grow1.setScalar(Math.max(p.size, 0.001)));
      spin.setPosition(p.place);
      discs.setMatrixAt(i, spin);
      discs.setColorAt(i, p.colour);
    });
    discs.count = pile.length;
    discs.instanceMatrix.needsUpdate = true;
    if (discs.instanceColor) discs.instanceColor.needsUpdate = true;
  }

  /** The light looks at one stack after another, and flies ahead of the money when some moves. */
  function guide(dt: number) {
    const moving = pile.find((p) => p.from && p.wait <= 0 && p.went < 0.9);
    if (moving) pilot.to.copy(moving.place).add(grow1.set(0, 0.5, 1.1));
    // In the deep it looks the whale over.
    else if (course.met) whale.localToWorld(pilot.to.set(0.26 + 0.17 * Math.sin(clock * 0.31), 0.03 + 0.03 * Math.sin(clock * 0.5), Math.sign(Math.cos(whale.rotation.y)) * 0.15));
    else {
      phase = (phase + dt * (0.16 + busy * 0.8)) % rods.length;
      const i = watched ?? Math.floor(phase), w = rods[i];
      const y = -w.depth + 0.3 + (0.5 + 0.5 * Math.sin(clock * 0.9)) * Math.max(w.count * PITCH, 0.8);
      pilot.to.set(bodies[i].x + 1.05 + Math.sin(clock * 0.7) * 0.25, y, 1.3 + Math.cos(clock * 0.6) * 0.5);
    }
    busy += (busyTo - busy) * (1 - Math.exp(-dt * 3));
    u.uPilotLight.value.copy(LIGHT).multiplyScalar(1.6 + busy * (1.7 + 0.5 * Math.sin(clock * 7)));
    pilot.v.addScaledVector(grow1.copy(pilot.to).sub(pilot.place), dt * (moving ? 26 : 5 + busy * 14)).multiplyScalar(Math.exp(-dt * (moving ? 7 : 3.4 + busy * 2)));
    pilot.place.addScaledVector(pilot.v, dt);
    u.uPilot.value.copy(pilot.place);
    wake.unshift(wake.pop()!.copy(pilot.place));
    const at = spark.attributes.position;
    wake.forEach((p, i) => at.setXYZ(i, p.x, p.y - i * 0.004, p.z));
    at.needsUpdate = true;
  }

  /** Moves discs from rods that lost some to rods that gained, so money is seen to go somewhere. */
  function arrange(list: Stack[]) {
    const want = rods.map((_, i) => Math.max(0, Math.round(list[i]?.count ?? 0)));
    // A tall stack needs a long rod, or it would stick out of the water.
    list.forEach((s, i) => { if (rods[i]) { rods[i].toDepth = Math.max(s.depth, s.count * PITCH + 1.1); rods[i].colour.set(s.colour); } });
    const first = pile.length === 0;
    const free: Disc[] = [];
    rods.forEach((w, i) => {
      const mine = pile.filter((p) => p.rod === i && !p.leaving).sort((x, y) => x.slot - y.slot);
      free.push(...mine.slice(want[i]).reverse());
      w.count = want[i];
    });
    let order = 0;
    rods.forEach((w, i) => {
      for (let slot = pile.filter((p) => p.rod === i && !p.leaving && !free.includes(p)).length; slot < want[i] && pile.length < MOST; slot++) {
        const moved = free.shift();
        if (moved) Object.assign(moved, { rod: i, slot, from: moved.place.clone(), went: 0, wait: order++ * 0.09, colour: w.colour });
        else pile.push({
          rod: i, slot, from: first ? null : new Vector3(bodies[i].x, -0.9, 0.6), went: first ? 1 : 0, wait: first ? 0 : order++ * 0.09,
          size: first ? 1 : 0, leaving: false, colour: w.colour, place: new Vector3(bodies[i].x, -w.toDepth + PITCH * (slot + 0.5) - 5, 0),
        });
      }
    });
    for (const p of free) Object.assign(p, { from: p.place.clone(), went: 0, wait: order++ * 0.09, leaving: true });
  }

  function touch(dt: number) {
    const p = ripplePass.uniforms.uTouch.value as Vector4;
    p.z = 0;
    if (!pointer.on || camera.position.y < 0.2) return;
    const ray = new Vector3(pointer.x, pointer.y, 0.5).unproject(camera).sub(camera.position).normalize();
    // The plane of the letters first, then the water in front of it.
    const front = (THICK / 2 - camera.position.z) / ray.z;
    const hx = camera.position.x + ray.x * front, hy = camera.position.y + ray.y * front;
    let x = hx, z = THICK / 2;
    if (hy < 0 && ray.y < 0) {
      const down = -camera.position.y / ray.y;
      x = camera.position.x + ray.x * down;
      z = camera.position.z + ray.z * down;
    }
    const vx = clamp((x - pointer.wx) / Math.max(dt, 0.008), -40, 40), vz = clamp((z - pointer.wz) / Math.max(dt, 0.008), -40, 40);
    pointer.wx = x; pointer.wz = z;
    const speed = Math.min(Math.hypot(vx, vz), 24);
    if (hy < 0.1) p.set(x, z, speed * 0.0016, 0);
    if (hy > 0 && hy < 2.1) for (const b of bodies) if (Math.abs(hx - b.x) < b.width / 2 + 0.1) {
      b.vroll += clamp(-vx * hy * 0.021, -0.6, 0.6);
      b.vpitch += speed * hy * 0.0025;
    }
  }

  let rippleDebt = 0, resting = false;

  // Whether the machine keeps up, looked at a second at a time.
  let spent = 0, drawn = 0, behind = 0, crawling = 0;
  function keepUp(gap: number) {
    // One long gap is a hidden tab or a shader being compiled. Six in a row are a machine that cannot do this.
    if (gap > 0.25) {
      if (++crawling === 6) stand();
      return;
    }
    crawling = 0;
    spent += gap;
    if (++drawn < 8 || spent < 1) return;
    const pace = spent / drawn;
    spent = drawn = 0;
    if (pace < 1 / 42) behind = 0;
    else if (++behind > 1) { // a single slow second is the page loading
      behind = 0;
      if (detail > 0.45) {
        detail = Math.max(0.45, detail * Math.max(0.6, Math.sqrt(1 / 55 / pace)));
        resize();
      } else if (pace > 1 / 15) stand();
    }
  }
  /** Gives up on motion. From here on the sea is a picture that changes when the page asks for another one. */
  function stand() {
    still = stale = true;
    tired?.();
  }

  function render(now: number) {
    frame = requestAnimationFrame(render);
    const gap = (now - (last || now)) / 1000, dt = Math.min(gap, 0.05);
    last = now;
    if (resting || (still && !stale)) return;
    if (still) {
      stale = false;
      jump(5);
      return;
    }
    step(dt);
    draw();
    keepUp(gap);
  }

  /** Moves time on without drawing it, then draws once. */
  function jump(seconds: number, to = diveTo) {
    dive = diveTo = to;
    weather = weatherTo;
    dawn = dawnTo;
    aside = asideTo;
    frameUp();
    for (let t = 0; t < seconds; t += 1 / 60) step(1 / 60);
    draw();
  }

  function step(dt: number) {
    clock += dt;
    weather += (weatherTo - weather) * (1 - Math.exp(-dt * 1.1));
    dawn += (dawnTo - dawn) * (1 - Math.exp(-dt * 1.6));
    dive += (diveTo - dive) * (1 - Math.exp(-dt * 7));
    if (Math.abs(asideTo - aside) > 0.5) {
      aside += (asideTo - aside) * (1 - Math.exp(-dt * 4));
      frameUp();
    }
    u.uTime.value += dt * (1 + weather * 0.35);
    paint(mixLook(mixLook(DUSK, STORM, weather), DAWN, dawn));
    const turn = clock * 0.42 + 2.2;
    u.uBeam.value.set(Math.cos(turn), 0, Math.sin(turn));
    beams.rotation.y = -turn;
    aim();
    touch(dt);
    float(dt);
    rippleDebt = Math.min(rippleDebt + dt * 60, 3);
    while (rippleDebt >= 1) {
      ripplePass.uniforms.uLast.value = ripples[0].texture;
      run(ripplePass, ripples[1]);
      ripples.reverse();
      rippleDebt--;
    }
    u.uRipples.value = ripples[0].texture;
  }

  const FLIP = new Matrix4().makeScale(1, -1, 1);
  const twin = new PerspectiveCamera();
  twin.matrixAutoUpdate = false;
  function draw() {
    if (renderer.getContext().isContextLost()) return;
    run(netPass, net);

    const show = (extras: boolean) => { sky.visible = water.visible = dust.visible = beams.visible = sparks.visible = extras; whale.visible = extras && course.met; };
    tower.visible = camera.position.y > -1.5;
    show(false);
    renderer.setClearColor(0x000000, 0);
    // Mirrored in the surface. A picture of the world turned upside down lines up with the screen.
    u.uPass.value = 1;
    twin.projectionMatrix.copy(camera.projectionMatrix);
    twin.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
    twin.matrixWorld.multiplyMatrices(FLIP, camera.matrixWorld);
    twin.matrixWorldInverse.copy(twin.matrixWorld).invert();
    twin.matrixWorldAutoUpdate = false;
    renderer.setRenderTarget(mirror);
    renderer.clear();
    renderer.render(scene, twin);
    // What lies behind the surface.
    u.uPass.value = 2;
    renderer.setRenderTarget(seen);
    renderer.clear();
    renderer.render(scene, camera);
    // The picture.
    show(true);
    u.uPass.value = 0;
    u.uSize.value.set(picture.width, picture.height);
    renderer.setRenderTarget(picture);
    renderer.clear();
    renderer.render(scene, camera);

    let from: WebGLRenderTarget = picture;
    steps.forEach((t, i) => {
      shrink.uniforms.uFrom.value = from.texture;
      shrink.uniforms.uPixel.value.set(1 / from.width, 1 / from.height);
      shrink.uniforms.uCut.value = i === 0 ? 1 : 0;
      run(shrink, t);
      from = t;
    });
    for (let i = 3; i >= 0; i--) {
      const small = i === 3 ? steps[4] : grown[i + 1];
      grow.uniforms.uFrom.value = small.texture;
      grow.uniforms.uPixel.value.set(1 / small.width, 1 / small.height);
      grow.uniforms.uOver.value = steps[i].texture;
      run(grow, grown[i]);
    }
    run(develop, null);
  }

  const onMove = (e: PointerEvent) => {
    pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
    pointer.y = 1 - (e.clientY / window.innerHeight) * 2;
    pointer.on = true;
  };
  const onLeave = () => { pointer.on = false; };
  window.addEventListener("pointermove", onMove, { passive: true });
  document.addEventListener("pointerleave", onLeave);
  const watcher = new ResizeObserver(resize);
  watcher.observe(canvas);
  resize();

  const flatZero = new DataTexture(new Float32Array([0]), 1, 1, RedFormat, FloatType);
  u.uRipples.value = flatZero;
  frame = requestAnimationFrame(render);

  const spot = new Vector3();
  return {
    dive: (v: number) => { stale ||= v !== diveTo; diveTo = v; },
    weather: (v: number) => { stale ||= v !== weatherTo; weatherTo = v; },
    dawn: (v: number) => { stale ||= v !== dawnTo; dawnTo = v; },
    stacks: (list: Stack[]) => { stale = true; arrange(list); },
    aside: (px: number) => { stale ||= px !== asideTo; asideTo = px; },
    think: (on: boolean, stack: number | null = null) => { busyTo = on ? 1 : 0; watched = stack; },
    /** Stops drawing while something covers the scene. */
    rest: (v: boolean) => { resting = v; },
    /** Where the foot of a rod is on the page, in CSS pixels. */
    place: (i: number): Place => {
      rods[i].foot.getWorldPosition(spot).project(camera);
      return { x: (spot.x * 0.5 + 0.5) * width, y: (0.5 - spot.y * 0.5) * height };
    },
    /** Where there is room under the whale for its name. Null while it is not around. */
    whale: (): Place | null => {
      if (!course.met) return null;
      whale.localToWorld(spot.set(-0.28, -0.14, 0)).project(camera);
      return { x: (spot.x * 0.5 + 0.5) * width, y: (0.5 - spot.y * 0.5) * height };
    },
    jump,
    size: () => ({ width, height }),
    dispose: () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerleave", onLeave);
      watcher.disconnect();
      scene.traverse((o) => { if (o instanceof Mesh || o instanceof Points) { o.geometry.dispose(); (o.material as ShaderMaterial).dispose(); } });
      for (const t of [picture, seen, mirror, net, ...ripples, ...steps, ...grown]) { t.depthTexture?.dispose(); t.dispose(); }
      for (const m of [netPass, ripplePass, shrink, grow, develop]) m.dispose();
      flatZero.dispose();
      triangle.dispose();
      renderer.dispose();
    },
  };
}
