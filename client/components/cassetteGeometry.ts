/**
 * A compact cassette, in millimetres from the shell's top-left corner (#417).
 *
 * Sources, so each figure can be checked:
 * - QUOTED: the figures commonly quoted for IEC 60094-7. No primary source for
 *   them was found, and the standard's drawings are paywalled. The NONAME
 *   drawing, made independently, agrees within 1% on the shell's ratio and
 *   within 2% on the hub spacing.
 * - NONAME: measured from the CC0 drawing "Noname compact cassette, black
 *   shell.svg" on Wikimedia Commons, scaled to the quoted shell. That drawing
 *   alone is 100.4 x 64.5, so heights are scaled by 63.8 / 64.5.
 * - AGFA: measured from the CC0 drawing "AGFA SR-S-90 Compact Cassette
 *   (1989).svg" on Wikimedia Commons.
 * - UNVERIFIED: placed by eye.
 */

export const SHELL = { w: 100.4, h: 63.8 }; // QUOTED
export const CENTRE = SHELL.w / 2;
export const HUB_SPACING = 42.5; // QUOTED
export const HUB = {
  left: CENTRE - HUB_SPACING / 2,
  right: CENTRE + HUB_SPACING / 2,
  y: 29.6, // NONAME
  ring: 5.75, // NONAME, radius
  hole: 4.6, // NONAME, radius
};
/**
 * The tape wound on each reel, radius in mm. UNVERIFIED: the commonly quoted
 * 22 mm hub, and a full pack of about 50 mm across (a C90's 135 m of 12 um tape
 * on that hub works out to the same).
 */
export const REEL = { core: 11, full: 25 };
/** Playing speed of a compact cassette, mm per second. QUOTED */
export const TAPE_SPEED = 47.6;

/** Tape takes up area, so a reel holding `fraction` of a full pack has this radius. */
export function packRadius(fraction: number, full: number = REEL.full): number {
  const held = Math.min(1, Math.max(0, fraction));
  return Math.sqrt(REEL.core ** 2 + held * (full ** 2 - REEL.core ** 2));
}

export const LABEL ={ x: 5.1, y: 4.75, w: 90.6, h: 41.5 }; // NONAME
export const WINDOW = { x: 14.1, y: 21.75, w: 71.4, h: 14.85 }; // NONAME
export const TAPE_WINDOW = { x: 39.2, y: 23.9, w: 21.9, h: 10.5 }; // NONAME
/** The raised bottom edge that holds the head and capstan openings. */
export const TRAPEZOID = { y: 48.9, topHalf: 30.8, bottomHalf: 33.95 }; // NONAME
export const CAPSTAN = { dx: 24.15, y: 59.8, r: 2.3 }; // NONAME
export const GUIDE = { dx: 14.05, y: 58.4, size: 3.8 }; // NONAME
export const LIP = { y: 42.2, h: 16.2, out: 0.8 }; // NONAME
export const CORNER = 2.6; // NONAME
export const SCREWS = [
  { x: 6.3, y: 49.9 }, // AGFA
  { x: SHELL.w - 6.3, y: 49.9 }, // AGFA
  { x: 2.7, y: 2.6 }, // UNVERIFIED
  { x: SHELL.w - 2.7, y: 2.6 }, // UNVERIFIED
  { x: CENTRE, y: 58.6 }, // UNVERIFIED
];
