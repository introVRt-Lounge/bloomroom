/**
 * "Find a better spot" (#367): move one track of a weak join to where the set
 * blends better, without dropping anything.
 */

import { judgeJoin, type BuddyTrack } from "./mixBuddy";
import { joinTally, moveEffect } from "./moveEffect";
import { previewSet, type PreviewInput, type PreviewOptions, type SetPreview } from "./setPreview";

export type BetterSpot = {
    itemId: string;
    /** The whole running order with that track moved. */
    order: string[];
    preview: SetPreview;
};

/** How many promising positions are planned in full before giving up. */
const VERIFY = 8;

/** Fewer risky joins first, then more smooth ones. */
function compare(a: SetPreview, b: SetPreview): number {
    const x = joinTally(a.joins);
    const y = joinTally(b.joins);
    return x.risky - y.risky || y.smooth - x.smooth;
}

const unread = (set: SetPreview) => set.joins.filter((j) => j.verdict === "unknown").length;

export function betterSpot(inputs: PreviewInput[], opts: PreviewOptions, join: number): BetterSpot | null {
    const plan = (order: PreviewInput[]) => previewSet(order, { ...opts, keepOrder: true });
    const now = plan(inputs);
    const weak = now.joins[join];
    if (!weak) return null;

    // A quick pairwise look first: planning every position in full is slow.
    const cache = new Map<string, number>();
    const cost = (a: PreviewInput, b: PreviewInput) => {
        const key = `${a.itemId}>${b.itemId}`;
        let found = cache.get(key);
        if (found === undefined) {
            const buddy = (t: PreviewInput): BuddyTrack => ({ itemId: t.itemId, name: t.name, artist: t.artist, report: t.report });
            const { verdict } = judgeJoin(buddy(a), buddy(b));
            found = verdict === "clash" ? 1000 : verdict === "smooth" ? 0 : 1;
            cache.set(key, found);
        }
        return found;
    };
    const total = (order: PreviewInput[]) => order.slice(1).reduce((sum, t, i) => sum + cost(order[i], t), 0);

    const current = total(inputs);
    const candidates: Array<{ itemId: string; order: PreviewInput[]; cost: number; distance: number }> = [];
    for (const itemId of [weak.toId, weak.fromId]) {
        const from = inputs.findIndex((t) => t.itemId === itemId);
        for (let to = 0; from >= 0 && to < inputs.length; to += 1) {
            if (to === from) continue;
            const order = inputs.slice();
            order.splice(to, 0, ...order.splice(from, 1));
            const worth = total(order);
            if (worth < current) candidates.push({ itemId, order, cost: worth, distance: Math.abs(to - from) });
        }
    }
    candidates.sort((a, b) => a.cost - b.cost || a.distance - b.distance);

    let best: BetterSpot | null = null;
    for (const { itemId, order } of candidates.slice(0, VERIFY)) {
        const preview = plan(order);
        if (moveEffect(now, preview).lost.length || unread(preview) > unread(now)) continue;
        if (compare(preview, best?.preview ?? now) < 0) {
            best = { itemId, order: order.map((t) => t.itemId), preview };
        }
    }
    return best;
}
