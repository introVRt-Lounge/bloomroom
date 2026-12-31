/**
 * Key shift for single joins (#369). The screen posts
 * `joins: [{ from, to, keyShift }]`, matched by the adjacent pair so that a
 * reorder never moves a choice onto another pair.
 */

export type JoinShift = { from: string; to: string };

/** Accepts the posted array, or the same as JSON in a query string. */
export function parseJoinShifts(raw: unknown): JoinShift[] {
    let list = raw;
    if (typeof raw === "string") {
        try {
            list = JSON.parse(raw);
        } catch {
            return [];
        }
    }
    if (!Array.isArray(list)) return [];
    return list.flatMap((row) =>
        row && row.keyShift === true && typeof row.from === "string" && typeof row.to === "string"
            ? [{ from: row.from, to: row.to }]
            : [],
    );
}

const SUFFIX = /:kj([\d-]+(?:\.[\d-]+)*)$/;

/** Pairs are filed as positions in the cart's own track list, so the key stays short. */
export function withJoinShiftBakeKey(bakeKey: string, trackIds: string[], shifts: JoinShift[]): string {
    const stripped = bakeKey.replace(SUFFIX, "");
    const pairs = shifts
        .map((s) => [trackIds.indexOf(s.from), trackIds.indexOf(s.to)])
        .filter(([from, to]) => from >= 0 && to >= 0)
        .sort((a, b) => a[1] - b[1] || a[0] - b[0])
        .map((pair) => pair.join("-"));
    return pairs.length ? `${stripped}:kj${[...new Set(pairs)].join(".")}` : stripped;
}

export function stripJoinShiftBakeKey(bakeKey: string): { bakeKey: string; pairs: Array<[number, number]> } {
    const found = SUFFIX.exec(bakeKey);
    if (!found) return { bakeKey, pairs: [] };
    return {
        bakeKey: bakeKey.slice(0, found.index),
        pairs: found[1].split(".").map((pair) => pair.split("-").map(Number) as [number, number]),
    };
}

/** For the planner: which track, if it follows which, may be shifted. */
export function shiftAfter(shifts: JoinShift[], itemId: string): string[] {
    return shifts.filter((s) => s.to === itemId).map((s) => s.from);
}
