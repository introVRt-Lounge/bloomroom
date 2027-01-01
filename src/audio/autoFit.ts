/**
 * Make a running order work without asking the listener to choose how.
 *
 * The planner already picks each join's technique (blend, short blend, echo,
 * cut). What is left is a key clash a one-semitone shift can remove, and a
 * track sitting where nothing rescues its join, which is moved. Every track
 * stays in: a straight cut always plays.
 */

import type { JoinShift } from "./joinShifts";
import { joinTally } from "./moveEffect";
import { previewSet, type PreviewInput, type PreviewOptions, type SetPreview } from "./setPreview";

/** Moves per pass; each one is planned in full. */
const MAX_MOVES = 3;

export type FitMove = { itemId: string; from: number; to: number };

export type Fit = {
    order: string[];
    /** Joins to key shift, including any that were already asked for. */
    shifts: JoinShift[];
    moves: FitMove[];
};

/** On a long mix a track is only tried this far from where it is, and at both ends. */
const REACH = 10;

const risky = (set: SetPreview) => joinTally(set.joins).risky;

type Plan = { order: PreviewInput[]; shifts: JoinShift[]; set: SetPreview };

export function autoFit(inputs: PreviewInput[], options: PreviewOptions, fixed: ReadonlySet<string> = new Set()): Fit {
    const opts = { ...options, keepOrder: true };
    const planned = (order: PreviewInput[], joinShifts: JoinShift[]) => previewSet(order, { ...opts, joinShifts });
    const matched = opts.continuous || opts.beatmatch;

    /** The order with every key clash one semitone removes shifted. */
    const shifted = (order: PreviewInput[], asked: JoinShift[]): Plan => {
        let shifts = asked;
        let set = planned(order, shifts);
        if (matched && !opts.keyShift) {
            for (const join of set.joins) {
                if (join.verdict !== "clash" || join.keyRelation !== "clash") continue;
                if (shifts.some((s) => s.from === join.fromId && s.to === join.toId)) continue;
                const next = [...shifts, { from: join.fromId, to: join.toId, keyShift: true }];
                const after = planned(order, next);
                if (risky(after) < risky(set)) {
                    shifts = next;
                    set = after;
                }
            }
        }
        return { order, shifts, set };
    };

    /** The single move that leaves the fewest rough joins, if any leaves fewer. */
    const bestMove = (now: Plan): (Plan & FitMove) | null => {
        const rough = new Set(now.set.joins.filter((j) => j.verdict === "clash").flatMap((j) => [j.toId, j.fromId]));
        const last = now.order.length - 1;
        let best: (Plan & FitMove) | null = null;
        const better = (a: Plan & FitMove, b: Plan & FitMove) =>
            risky(a.set) - risky(b.set) ||
            joinTally(b.set.joins).smooth - joinTally(a.set.joins).smooth ||
            Math.abs(a.to - a.from) - Math.abs(b.to - b.from);
        for (const itemId of rough) {
            const from = now.order.findIndex((t) => t.itemId === itemId);
            if (from < 0 || fixed.has(itemId)) continue;
            for (let to = 0; to <= last; to += 1) {
                if (to === from || (Math.abs(to - from) > REACH && to !== 0 && to !== last)) continue;
                const order = now.order.slice();
                order.splice(to, 0, ...order.splice(from, 1));
                // Moving a neighbour must not shift a fixed track out of its place.
                if (now.order.some((t, i) => fixed.has(t.itemId) && order[i] !== t)) continue;
                const found = { ...shifted(order, now.shifts), itemId, from, to };
                if (risky(found.set) >= risky(now.set)) continue;
                if (!best || better(found, best) < 0) best = found;
            }
        }
        return best;
    };

    // An order the mix chose can still strand a track, so start from it and move from there.
    const byInput = new Map(inputs.map((t) => [t.itemId, t]));
    const start = options.keepOrder
        ? inputs
        : previewSet(inputs, options).tracks.map((t) => byInput.get(t.itemId)!);
    let now = shifted(start, options.joinShifts ?? []);
    const moves: FitMove[] = [];
    while (moves.length < MAX_MOVES) {
        const next = bestMove(now);
        if (!next) break;
        moves.push({ itemId: next.itemId, from: next.from, to: next.to });
        now = next;
    }

    // A move can part a pair that was shifted.
    const ids = now.order.map((t) => t.itemId);
    return { order: ids, shifts: now.shifts.filter((s) => ids[ids.indexOf(s.from) + 1] === s.to), moves };
}
