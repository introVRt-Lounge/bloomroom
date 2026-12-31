/**
 * What a DJ bake does to a list of tracks before it renders anything: drop what
 * cannot mix, arrange the rest, and plan the joins (#203, #242, #305).
 *
 * The bake, the review screen and Mix Buddy all call this, so what the screen
 * promises is what goes on tape. It reads no audio and writes nothing.
 */

import type { DjTrackReport } from "./djAnalyze";
import { TRANSITION_BEATS } from "./djAnalyze";
import { planKeyShifts, transposeKey } from "./camelot";
import { chooseTransitions } from "./djTransitions";
import { chooseSetOrder, selectIncompatibleTracks, type OrderableTrack } from "./djSetOrder";
import { describeUnfitReason, planDjSet, planUntilFit, type DjSetPlan } from "./djSetPlan";
import type { TrackSections } from "./djSections";

export type ArrangeReport = DjTrackReport & { sections?: TrackSections | null };

export type ArrangeItem = {
    id?: string;
    /** Shift this track's key if it follows one of these ids, even with key shift off (#369). */
    shiftAfter?: string[];
    /** Null when the track has not been analysed. */
    report: ArrangeReport | null;
    /** R128 integrated loudness; null when nobody has measured it. */
    loudnessLufs: number | null;
    artist: string | null;
    name: string | null;
    song?: string | null;
};

export type ArrangeOptions = {
    /** A continuous mix drops, reorders and cues; anything else plays as handed. */
    continuous: boolean;
    keepOrder: boolean;
    /** A hand-built mix: nothing is dropped, and joins change technique instead (#377). */
    keepAll?: boolean;
    /** Beatmatched without being continuous still needs tempo ratios. */
    beatmatch?: boolean;
    /** Move a clashing track one semitone, once order and drops are settled (#289). */
    keyShift?: boolean;
};

export type ArrangeResult = {
    /** Indexes into the input, in the order they are played. */
    order: number[];
    /** Indexes into the input that are left off, in the order they were dropped. */
    dropped: Array<{ index: number; reason: string }>;
    /** The join plan over `order`; null when the bake would not make one. */
    set: DjSetPlan | null;
    /** Semitones each track of `order` is moved; all zero without key shift. */
    shifts: number[];
    /** The running-order decisions, for the bake log. */
    notes: string[];
};

/**
 * Order by the median beat interval, not by a fitted grid. A least-squares fit
 * over a whole track reads low wherever the tracker dropped beats (10% of the
 * library by more than 5%); the median ignores them. Joins fit locally instead.
 */
export function orderableFor(item: ArrangeItem): OrderableTrack {
    return {
        bpm: item.report?.medianBpm ?? null,
        key: item.report?.key ?? null,
        loudnessLufs: item.loudnessLufs,
        artist: item.artist,
        name: item.name,
        song: item.song,
    };
}

export function arrangeSet(items: ArrangeItem[], opts: ArrangeOptions): ArrangeResult {
    let order = items.map((_, i) => i);
    const dropped: ArrangeResult["dropped"] = [];
    const notes: string[] = [];
    const analysed = opts.continuous || Boolean(opts.beatmatch);

    const reorder = () => {
        if (!opts.continuous || opts.keepOrder || order.length <= 2) return;
        const chosen = chooseSetOrder(order.map((at) => orderableFor(items[at])));
        if (chosen.changed) order = chosen.order.map((at) => order[at]);
        notes.push(
            chosen.changed
                ? `order ${chosen.scoreBefore}->${chosen.scoreAfter}${chosen.exact ? "" : " (heuristic)"}`
                : `order kept (score ${chosen.scoreBefore})`,
        );
    };

    // A tempo nothing else can reach is not something ordering can place better.
    if (opts.continuous && !opts.keepAll && order.length > 2) {
        const out = new Set(selectIncompatibleTracks(items.map((item) => ({ bpm: item.report?.medianBpm ?? null }))));
        for (const at of out) {
            dropped.push({
                index: at,
                reason: `tempo (${items[at].report?.medianBpm ?? "?"} BPM) does not bridge to any other track in the pool`,
            });
        }
        order = order.filter((at) => !out.has(at));
    }
    reorder();

    const plan = () =>
        analysed && order.length > 1
            ? planDjSet(
                  order.map((at) => items[at].report),
                  { transitionBeats: TRANSITION_BEATS, cues: opts.continuous },
              )
            : null;
    const keepAll = opts.continuous && Boolean(opts.keepAll);
    let set = !opts.continuous || keepAll
        ? plan()
        : planUntilFit(plan, (indexes, unfit) => {
              const out = new Set(indexes);
              for (const i of indexes) {
                  dropped.push({
                      index: order[i],
                      reason: describeUnfitReason(unfit.rows[i], i === unfit.rows.length - 1, i === 0),
                  });
              }
              order = order.filter((_, i) => !out.has(i));
              // The survivors may now sit beside tracks they were never ordered against.
              reorder();
          });
    // A shift only ever answers the neighbour a track ends up with.
    let shifts = order.map(() => 0);
    if (set && (opts.keyShift || order.some((at) => items[at].shiftAfter?.length))) {
        shifts = planKeyShifts(
            order.map((at) => items[at].report?.key),
            (i) => Boolean(opts.keyShift) || Boolean(items[order[i]].shiftAfter?.includes(items[order[i - 1]].id!)),
        );
        if (shifts.some(Boolean)) {
            // Joins judge keys, so plan again on the keys as they will sound.
            set = planDjSet(
                order.map((at, i) => {
                    const report = items[at].report;
                    return report && shifts[i] ? { ...report, key: transposeKey(report.key, shifts[i]) } : report;
                }),
                { transitionBeats: TRANSITION_BEATS, cues: opts.continuous },
            );
        }
    }
    if (set && keepAll) {
        set = chooseTransitions(
            set,
            order.map((at) => items[at].report),
            order.map((at) => items[at].name),
        );
    }
    return { order, dropped, set, shifts, notes };
}
