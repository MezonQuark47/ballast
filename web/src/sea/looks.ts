// Colours of the sky and the water for each kind of day.
import { Color } from "three";

type Rgb = [number, number, number];
export type Look = {
  zenith: Rgb; mid: Rgb; low: Rgb; horizon: Rgb;
  cloudLit: Rgb; cloudShade: Rgb; cloud: number; stars: number;
  /** Direction towards the sun, and its light. */
  sun: Rgb; sunLight: Rgb;
  /** The water seen from above, the light that reaches it, and its colour from inside. */
  water: Rgb; glow: Rgb; sea: Rgb;
  beam: Rgb; beamSeen: number;
  /** Height of the waves, and how rough the small ones on top are. */
  swell: number; fine: number;
};

const rgb = (hex: string, strength = 1): Rgb => {
  const c = new Color(hex);
  return [c.r * strength, c.g * strength, c.b * strength];
};

export const DUSK: Look = {
  zenith: rgb("#4f74b8"), mid: rgb("#a598d6"), low: rgb("#f6aeb0"), horizon: rgb("#ffd0a6"),
  cloudLit: rgb("#ffd9c9", 1.05), cloudShade: rgb("#a689bd"), cloud: 0.5, stars: 0,
  sun: [-0.78, 0.36, 0.6], sunLight: rgb("#ffcf9a", 1.5),
  water: rgb("#0b6f7c", 0.42), glow: rgb("#bfe9ee", 1.0), sea: rgb("#12a0ae", 0.95),
  beam: rgb("#ffe7bd", 1.0), beamSeen: 0.16, swell: 0.62, fine: 0.5,
};

export const STORM: Look = {
  zenith: rgb("#1b2a4a"), mid: rgb("#33456b"), low: rgb("#5f6f8d"), horizon: rgb("#93a0ad"),
  cloudLit: rgb("#8796ad"), cloudShade: rgb("#243049"), cloud: 1, stars: 0,
  sun: [-0.62, 0.5, 0.72], sunLight: rgb("#c9d6ea", 0.5),
  water: rgb("#08505c", 0.3), glow: rgb("#a8d2da", 0.7), sea: rgb("#117c8c", 0.9),
  beam: rgb("#fff0c8", 2.4), beamSeen: 0.55, swell: 2.3, fine: 0.95,
};

export const DAWN: Look = {
  zenith: rgb("#3f8fd0"), mid: rgb("#8fc6e8"), low: rgb("#ffd8a8"), horizon: rgb("#fff0c4"),
  cloudLit: rgb("#fff4dc", 1.1), cloudShade: rgb("#e0a9a4"), cloud: 0.42, stars: 0,
  sun: [0.42, 0.3, 0.78], sunLight: rgb("#fff0cf", 1.4),
  water: rgb("#0e8794", 0.5), glow: rgb("#d8f6f4", 1.1), sea: rgb("#1fb4bb", 1),
  beam: rgb("#ffe7bd", 0.6), beamSeen: 0.05, swell: 0.45, fine: 0.42,
};

const mixed = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

export function mixLook(a: Look, b: Look, t: number): Look {
  if (t <= 0) return a;
  if (t >= 1) return b;
  const out = {} as Record<string, unknown>;
  for (const key of Object.keys(a) as (keyof Look)[]) {
    const x = a[key], y = b[key];
    out[key] = Array.isArray(x) ? mixed(x, y as Rgb, t) : (x as number) + ((y as number) - (x as number)) * t;
  }
  return out as Look;
}
