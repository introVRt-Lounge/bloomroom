/**
 * The tempo and key filters of Build a mix (#270), from query parameters.
 */

import { compatibleKeys, keyRelation, type KeyRelation } from "./camelot";
import { factsGeneration, trackFacts, type TrackFact } from "./trackFacts";

/** `?bpm=120-124,128-` - each range includes its start and excludes its end. */
export function parseBpmRanges(raw: unknown): Array<[number, number]> {
    if (typeof raw !== "string") return [];
    return raw
        .split(",")
        .map((part) => /^(\d*)-(\d*)$/.exec(part.trim()))
        .filter((m): m is RegExpExecArray => Boolean(m && (m[1] || m[2])))
        .map((m) => [Number(m[1] || 0), m[2] ? Number(m[2]) : Infinity]);
}

export function factMatches(fact: TrackFact, ranges: Array<[number, number]>, keys: Set<string> | null): boolean {
    if (ranges.length && !ranges.some(([low, high]) => fact.bpm != null && fact.bpm >= low && fact.bpm < high)) {
        return false;
    }
    return !keys || (fact.key != null && keys.has(fact.key));
}

/** The `only` option for a track search, or undefined when neither filter is set. */
export function factFilter(bpm: unknown, key: unknown, known?: Map<string, TrackFact>) {
    const ranges = parseBpmRanges(bpm);
    const list = typeof key === "string" ? compatibleKeys(key) : [];
    const keys = list.length ? new Set(list.map((row) => row.key)) : null;
    if (!ranges.length && !keys) return undefined;
    const facts = known ?? trackFacts();
    return {
        signature: JSON.stringify([ranges, key ?? "", factsGeneration()]),
        ids: () => [...facts].filter(([, fact]) => factMatches(fact, ranges, keys)).map(([id]) => id),
    };
}

/**
 * Add tempo and key to result rows, naming each key's relation to the chosen one.
 *
 * `trackFacts()` checks every stored grid for changes (about 70 ms on 40,000
 * tracks), so a request that calls this more than once passes `facts` in (#358).
 */
export function withFacts<T extends { itemId: string }>(
    rows: T[],
    chosenKey: unknown,
    facts: Map<string, TrackFact> = trackFacts(),
): Array<T & TrackFact & { keyRelation: KeyRelation | null }> {
    return rows.map((row) => {
        const fact = facts.get(row.itemId);
        return {
            ...row,
            bpm: fact?.bpm ?? null,
            key: fact?.key ?? null,
            camelot: fact?.camelot ?? null,
            keyRelation: typeof chosenKey === "string" ? keyRelation(chosenKey, fact?.key) : null,
        };
    });
}
