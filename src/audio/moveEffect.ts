/**
 * What a change of running order does to the joins (#360), from the planner's
 * answer for the order as it is and as it would be.
 */

import type { PreviewJoin, SetPreview } from "./setPreview";

export type JoinTally = { smooth: number; workable: number; risky: number };

export type MoveEffect = {
    before: JoinTally;
    after: JoinTally;
    /** Pairs that would newly meet, in play order. */
    joins: PreviewJoin[];
    /** Tracks the mix would have to leave off that it keeps now. */
    lost: string[];
    worse: boolean;
};

export function joinTally(joins: PreviewJoin[]): JoinTally {
    const count = (verdict: PreviewJoin["verdict"]) => joins.filter((j) => j.verdict === verdict).length;
    return { smooth: count("smooth"), workable: count("workable"), risky: count("clash") };
}

export function moveEffect(before: SetPreview, after: SetPreview): MoveEffect {
    const pairs = new Set(before.joins.map((j) => `${j.fromId}>${j.toId}`));
    const kept = new Set(after.tracks.map((t) => t.itemId));
    const lost = before.tracks.filter((t) => !kept.has(t.itemId)).map((t) => t.itemId);
    const was = joinTally(before.joins);
    const now = joinTally(after.joins);
    return {
        before: was,
        after: now,
        joins: after.joins.filter((j) => !pairs.has(`${j.fromId}>${j.toId}`)),
        lost,
        worse: lost.length > 0 || now.risky > was.risky || (now.risky === was.risky && now.smooth < was.smooth),
    };
}

export function tallyWords({ smooth, workable, risky }: JoinTally): string {
    return [`${smooth} smooth`, workable ? `${workable} workable` : "", `${risky} risky`].filter(Boolean).join(", ");
}

/** Why the order is what it is, and what changing it risks, in a listener's words. */
export function orderStory(joins: PreviewJoin[], chosenByMix: boolean): string[] {
    const tally = joinTally(joins);
    const story = chosenByMix
        ? [
              "The mix chose this order. Across the whole set it puts neighbours together that match in key " +
                  "(which counts most), then tempo and loudness, and keeps one artist from playing twice running.",
          ]
        : ["This is your order. The mix plays it as it stands, so each move changes which tracks have to blend."];
    story.push(`Joins now: ${tallyWords(tally)}.`);
    if (tally.risky) {
        story.push(
            chosenByMix
                ? "Even the best order has a risky join, so these tracks cannot all blend: swap or remove one of the pair."
                : "The best order may have fewer risky joins; you can try it and undo.",
        );
    } else {
        story.push("Reorder if you want a different journey; you will be warned before a move makes a join worse.");
    }
    return story;
}
