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
const PITCHES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

export const ALL_KEYS: string[] = PITCHES.flatMap((tonic) => [`${tonic} major`, `${tonic} minor`]);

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

/** The key this becomes when played that many semitones higher or lower. */
export function transposeKey(key: string, semitones: number): string {
    const [tonic, mode] = key.trim().split(" ");
    const at = PITCHES.indexOf(tonic);
    return at < 0 ? key : `${PITCHES[(at + semitones + 12) % 12]} ${mode}`;
}

/**
 * Key shift (#289): how far to move each track of a running order, in
 * semitones. A track moves one semitone at most, only when it clashes with the
 * track before it (as that one is played) and the move makes them mixable, and
 * never at the price of a new clash with the track after it.
 */
export function planKeyShifts(
    keys: Array<string | null | undefined>,
    /** Which positions may move at all; every one by default (#369). */
    allowed: (index: number) => boolean = () => true,
): number[] {
    const shifts = keys.map(() => 0);
    let playing = keys[0];
    for (let i = 1; i < keys.length; i += 1) {
        const key = keys[i];
        let played = key;
        if (key && allowed(i) && keyRelation(playing, key) === "clash") {
            const next = keys[i + 1];
            const options = [-1, 1]
                .map((shift) => ({ shift, key: transposeKey(key, shift) }))
                .map((o) => ({ ...o, rank: MIXABLE_RELATIONS.indexOf(keyRelation(playing, o.key)!) }))
                .filter((o) => o.rank >= 0)
                .filter((o) => keyRelation(key, next) === "clash" || keyRelation(o.key, next) !== "clash")
                .sort((a, b) => a.rank - b.rank);
            if (options.length) {
                shifts[i] = options[0].shift;
                played = options[0].key;
            }
        }
        playing = played;
    }
    return shifts;
}

const KEY_SHIFT_SUFFIX = ":ks1";

export function wantKeyShift(value: unknown): boolean {
    return value === true || value === "true";
}

export function withKeyShiftBakeKey(bakeKey: string, keyShift: boolean): string {
    const stripped = stripKeyShiftBakeKey(bakeKey).bakeKey;
    return keyShift ? `${stripped}${KEY_SHIFT_SUFFIX}` : stripped;
}

export function stripKeyShiftBakeKey(bakeKey: string): { bakeKey: string; keyShift: boolean } {
    return bakeKey.endsWith(KEY_SHIFT_SUFFIX)
        ? { bakeKey: bakeKey.slice(0, -KEY_SHIFT_SUFFIX.length), keyShift: true }
        : { bakeKey, keyShift: false };
}
