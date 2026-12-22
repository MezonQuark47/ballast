// The seven letters of the name as solid shapes. Outlines from Special Gothic Expanded One (SIL Open Font License),
// with the height of a capital set to 1000.
import { ExtrudeGeometry, ShapePath, type BufferGeometry } from "three";
import { toCreasedNormals } from "three/examples/jsm/utils/BufferGeometryUtils.js";

const OUTLINES: Record<string, string> = {
  B: "M685 0L82 0L82 1000L672 1000Q869 1000 977 935Q1086 870 1086 734Q1086 662 1049 604Q1013 546 930 513Q1025 480 1066 425Q1107 370 1107 292Q1107 146 996 73Q886 0 685 0ZM673 796L363 796L363 601L673 601Q814 601 814 693L814 706Q814 796 673 796ZM363 408L363 208L685 208Q830 208 830 306L830 318Q830 408 685 408Z",
  A: "M280 0L-3 0L485 1000L783 1000L1270 0L970 0L861 237L389 237ZM627 744L479 428L773 428Z",
  L: "M963 0L82 0L82 1000L363 1000L363 208L963 208Z",
  S: "M589 -17Q458 -17 345 9Q232 35 149 96Q66 158 21 262L273 337Q301 286 340 254Q379 223 442 208Q506 193 606 193Q728 193 792 220Q855 246 855 289Q855 321 824 344Q793 366 706 376L434 410Q245 434 152 503Q59 572 59 694Q59 803 124 874Q189 945 308 981Q427 1017 586 1017Q701 1017 806 993Q911 969 994 911Q1076 854 1124 749L883 675Q841 754 764 780Q687 807 563 807Q459 807 396 785Q334 763 334 723Q334 687 368 666Q403 645 482 635L780 599Q963 576 1048 504Q1132 432 1132 314Q1132 204 1065 130Q997 56 875 20Q752 -17 589 -17Z",
  T: "M701 0L420 0L420 792L23 792L23 1000L1099 1000L1099 792L701 792Z",
};
/** Left and right edge of each letter, and where it starts in the word. */
const WORD: [letter: string, left: number, right: number, start: number][] = [
  ["B", 82, 1107, 0], ["A", -3, 1270, 1097], ["L", 82, 963, 2365], ["L", 82, 963, 3351], ["A", -3, 1270, 4337], ["S", 21, 1132, 5548], ["T", 23, 1099, 6677],
];
const WORD_RIGHT = 6677 + 1099;
const HEIGHT = 2;
const SCALE = HEIGHT / 1000;
const GAP = 0.3;
export const THICK = 0.74;

export type Letter = { char: string; x: number; width: number; geometry: BufferGeometry };

function shape(outline: string) {
  const path = new ShapePath();
  for (const [, command, rest] of outline.matchAll(/([MLQZ])([^MLQZ]*)/g)) {
    const n = rest.trim().split(/\s+/).map(Number);
    if (command === "M") path.moveTo(n[0], n[1]);
    if (command === "L") path.lineTo(n[0], n[1]);
    if (command === "Q") path.quadraticCurveTo(n[0], n[1], n[2], n[3]);
  }
  return path.toShapes();
}

/** Every letter is centred on its own x, stands on y = 0 and is two units tall. */
export function makeLetters(): Letter[] {
  const solids = new Map<string, BufferGeometry>();
  const middle = (WORD_RIGHT * SCALE + GAP * (WORD.length - 1)) / 2;
  return WORD.map(([char, left, right, start], i) => {
    let geometry = solids.get(char);
    if (!geometry) {
      const bevel = 30;
      const solid = new ExtrudeGeometry(shape(OUTLINES[char]), {
        depth: THICK / SCALE - bevel * 2, curveSegments: 20,
        bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 5,
      });
      solid.translate(-(left + right) / 2, 0, -(THICK / SCALE) / 2 + bevel);
      solid.scale(SCALE, SCALE, SCALE);
      geometry = toCreasedNormals(solid, 0.6);
      solids.set(char, geometry);
    }
    return { char, x: (start + (left + right) / 2) * SCALE + GAP * i - middle, width: (right - left) * SCALE, geometry };
  });
}
