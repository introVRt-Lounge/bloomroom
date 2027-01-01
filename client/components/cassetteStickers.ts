/**
 * Where the profile stickers go on a cassette (#425). Looks haphazard, but is
 * worked out from the tape and the person, so nothing moves on reload and a
 * newcomer never shifts anyone already stuck on. No imports.
 */

import type { Person } from '../../src/audio/tapeContributors';

/**
 * Parts of the shell with no writing on them, as sticker centres in millimetres:
 * beside the window, the bottom corners and along the top.
 */
export const SPOTS = [
  { x: 92.5, y: 30 },
  { x: 8.5, y: 55 },
  { x: 91.5, y: 55 },
  { x: 7.5, y: 30 },
  { x: 89, y: 4 },
  { x: 71, y: 3 },
];

/** FNV-1a, with a final mix so that neighbouring names do not land together. */
function hash(text: string): number {
  let h = 2166136261;
  for (const char of text) h = Math.imul(h ^ char.codePointAt(0)!, 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  return (h ^ (h >>> 13)) >>> 0;
}

/** A Discord picture's address carries the user ID, which outlives a name or avatar change. */
function personKey(person: Person): string {
  return /\/(?:avatars|users)\/(\d+)\//.exec(person.picture || '')?.[1] ?? person.name;
}

export type Sticker = { x: number; y: number; tilt: number };

/** One place for each key, in order. At most as many as there are spots. */
function place(tapeId: string, keys: string[]): Sticker[] {
  const free = SPOTS.map((_, i) => i);
  return keys.slice(0, SPOTS.length).map((key) => {
    const seed = hash(`${tapeId}|${key}`);
    const [spot] = free.splice(seed % free.length, 1);
    // Separate bits for each wobble: up to 1.2mm either way and 16 degrees.
    const wobble = (shift: number, range: number) => (((seed >>> shift) % 201) / 100 - 1) * range;
    return { x: SPOTS[spot].x + wobble(3, 1.2), y: SPOTS[spot].y + wobble(11, 1.2), tilt: wobble(19, 16) };
  });
}

/** The people who get a sticker, where it goes, and how many are left for a "+N". */
export function stickers(tapeId: string, people: Person[]) {
  const shown = people.length > SPOTS.length ? people.slice(0, SPOTS.length - 1) : people;
  const rest = people.length - shown.length;
  const places = place(tapeId, [...shown.map(personKey), ...(rest ? ['+'] : [])]);
  return {
    shown: shown.map((person, i) => ({ person, ...places[i] })),
    more: rest ? { count: rest, ...places[shown.length] } : null,
  };
}
