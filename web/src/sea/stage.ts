// The page and the scene meet here. The scene loads late and lives as long as the site is open, so parts of the page
// leave their wishes and get called once it is there.
import type { Sea } from "./sea";

let sea: Sea | null = null;
const waiting = new Set<(sea: Sea) => void>();
/** How bad the weather is, 0 to 1. The page needs it to keep its text readable against the sky. */
export const mood = { weather: 0 };

/** Whether the visitor asked for less motion. */
export const calm = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export const theSea = () => sea;

export function setSea(next: Sea | null) {
  sea = next;
  if (next) for (const tell of waiting) tell(next);
}

/** Calls back now if the scene is there, and again whenever a new one starts. Returns a way to stop. */
export function withSea(tell: (sea: Sea) => void): () => void {
  waiting.add(tell);
  if (sea) tell(sea);
  return () => { waiting.delete(tell); };
}
