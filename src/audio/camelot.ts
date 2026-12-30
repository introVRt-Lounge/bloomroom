/**
 * Harmonic mixing in Camelot wheel notation (#270): "8A" is A minor, "8B" its
 * relative C major, and neighbouring numbers are a fifth apart.
 *
 * The wheel positions are the ones the set order already scores with. This adds
 * the A/B letter, so a relation can be named. Browser-safe apart from the
 * import below, which the client should not pull in.
 */

import { camelotOf } from "./djAnalyze";

export type KeyRelation = "same" | "relative" | "adjacent" | "diagonal" | "boost" | "clash";

/** Relations a DJ picks from on purpose, best first. */
export const MIXABLE_RELATIONS: KeyRelation[] = ["same", "relative", "adjacent"];

/** Every key the analyser can report. */
export const ALL_KEYS: string[] = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"].flatMap(
    (tonic) => [`${tonic} major`, `${tonic} minor`],
);

export function camelotCode(key: string | null | undefined): string | null {
    const number = camelotOf(key);
    if (number == null) return null;
    return `${number}${key!.trim().endsWith("minor") ? "A" : "B"}`;
}

/** Null when either key is unknown, which is not a clash. */
export function keyRelation(a: string | null | undefined, b: string | null | undefined): KeyRelation | null {
    const left = camelotOf(a);
    const right = camelotOf(b);
    if (left == null || right == null) return null;
    const steps = Math.min((left - right + 12) % 12, (right - left + 12) % 12);
    const sameMode = a!.trim().endsWith("minor") === b!.trim().endsWith("minor");
    if (steps === 0) return sameMode ? "same" : "relative";
    // One step and a mode change still scores as compatible in the set order.
    if (steps === 1) return sameMode ? "adjacent" : "diagonal";
    if (steps === 2) return "boost";
    return "clash";
}

/** The chosen key and the keys that mix with it, best first. */
export function compatibleKeys(key: string): Array<{ key: string; code: string; relation: KeyRelation }> {
    return ALL_KEYS.map((other) => ({ key: other, code: camelotCode(other)!, relation: keyRelation(key, other)! }))
        .filter((row) => MIXABLE_RELATIONS.includes(row.relation))
        .sort((x, y) => MIXABLE_RELATIONS.indexOf(x.relation) - MIXABLE_RELATIONS.indexOf(y.relation));
}
