/**
 * The set a cart will bake into, before it is baked (#305).
 *
 * Runs the bake's own steps (`arrangeSet`, `planDjMix`, `buildMixTimeline`) on
 * what is already stored: beat grids, section maps and loudness. It reads no
 * audio, so asking is free. Anything not stored is reported as not known.
 */

import { camelotCode, transposeKey } from "./camelot";
import { shiftAfter, type JoinShift } from "./joinShifts";
import { planDjMix, stretchedMs, targetLufs, type DjMixPlan, type DjTrackAnalysis } from "./crossfade";
import { arrangeSet, type ArrangeReport, type ArrangeResult } from "./djArrange";
import { judgeJoin, type BuddyJoin, type BuddyTrack } from "./mixBuddy";
import type { Technique } from "./djTransitions";
import { buildMixTimeline, type MixTimeline, type TimelineDrop } from "./mixTimeline";

export type PreviewInput = {
    itemId: string;
    name: string | null;
    artist: string | null;
    albumId: string | null;
    runtimeTicks: number | null;
    report: ArrangeReport | null;
    loudnessLufs: number | null;
    headSilenceMs: number | null;
    tailSilenceMs: number | null;
};

export type PreviewOptions = {
    /** 0 is a hard-cut bake. */
    crossfadeMs: number;
    beatmatch: boolean;
    continuous: boolean;
    keepOrder: boolean;
    keyShift?: boolean;
    /** Joins to key shift on their own. */
    joinShifts?: JoinShift[];
};

/** A labelled stretch of a track, on the set's clock. */
export type PreviewSection = { startMs: number; endMs: number; label: string };

export type PreviewTrack = {
    itemId: string;
    name: string | null;
    artist: string | null;
    albumId: string | null;
    startMs: number;
    endMs: number;
    /** Cue points in the track's own time. */
    cueInMs: number;
    cueOutMs: number;
    /** Full length of the source file. */
    runtimeMs: number;
    tempoRatio: number;
    playedBpm: number | null;
    /** R128 loudness of the master; null when nobody has measured it. */
    loudnessLufs: number | null;
    /** As heard, after any key shift. */
    camelot: string | null;
    /** Semitones the pitch is moved by, tempo unchanged. */
    keyShift: number;
    analysed: boolean;
    /** Empty when no section model has read this track. */
    sections: PreviewSection[];
    /** The section the mix enters on and the one it leaves from. */
    enterSection: string | null;
    leaveSection: string | null;
};

export type PreviewJoin = {
    fromId: string;
    toId: string;
    startMs: number;
    overlapMs: number;
    /** Length of the overlap in the outgoing track's beats; null without a grid. */
    overlapBeats: number | null;
    bassSwap: boolean;
    fromCamelot: string | null;
    toCamelot: string | null;
    keyRelation: BuddyJoin["keyRelation"];
    /** Tempo difference between the two tracks as recorded, in percent. */
    tempoGapPct: number | null;
    /** What each side plays at during the join, and what the incoming track is at untouched. */
    fromBpm: number | null;
    toBpm: number | null;
    toSourceBpm: number | null;
    /** How far the incoming track is sped up (+) or slowed (-), in percent. */
    stretchPct: number;
    verdict: BuddyJoin["verdict"] | "cut";
    summary: string;
    warnings: string[];
    /** How the join is made (#377), and why; absent on a plain crossfade or cut bake. */
    technique?: Technique;
    techniqueWhy?: string;
    /** The listener's last word on this pair, when they gave one. */
    vote?: 1 | -1;
};

export type SetPreview = {
    totalMs: number;
    tracks: PreviewTrack[];
    joins: PreviewJoin[];
    dropped: TimelineDrop[];
    /** Kept tracks the analyser has not heard; the bake analyses them first. */
    unanalysed: string[];
    /** Kept tracks whose loudness is measured only at record time. */
    unmeasured: string[];
};

function sectionAt(report: ArrangeReport | null, sec: number): string | null {
    const found = report?.sections?.sections.find((s) => sec >= s.start - 0.05 && sec < s.end - 0.05);
    return found?.label ?? null;
}

function buddy(input: PreviewInput): BuddyTrack {
    return { itemId: input.itemId, name: input.name, artist: input.artist, report: input.report };
}

/** The planner's reason, in words a listener can act on. */
function plainReason(reason: string): string {
    const seconds = /\((\d+)s </.exec(reason)?.[1];
    if (reason.startsWith("tempo")) {
        const bpm = /\(([\d.]+) BPM\)/.exec(reason)?.[1];
        return `its tempo${bpm ? ` (${Math.round(Number(bpm))} BPM)` : ""} is too far from every other track to mix`;
    }
    if (reason.startsWith("grid")) return "its beat drifts where a join would fall, so it cannot be locked";
    if (reason.startsWith("cue window too short")) {
        return `only ${seconds ? `${seconds} seconds` : "a short stretch"} of it mixes cleanly`;
    }
    return "it has no good point to mix out of";
}

/** Null when the bake does not match tempos for this join. */
function beatsLocked(join: Omit<PreviewJoin, "summary" | "warnings">): boolean | null {
    if (join.fromBpm == null || join.toBpm == null) return null;
    // Half and double time share a pulse, as the planner matches them.
    return [1, 2, 0.5].some((k) => Math.abs(join.toBpm! * k - join.fromBpm!) < 0.5);
}

function summarise(
    join: Omit<PreviewJoin, "summary" | "warnings">,
    gaps: string[],
    matched: boolean,
): string {
    if (join.verdict === "cut") return "A straight cut: one ends, the next begins.";
    if (join.verdict === "unknown") return `Cannot be judged: ${gaps.join("; ") || "not analysed"}.`;
    const words = {
        same: "same key",
        relative: "the same notes, major to minor",
        adjacent: "neighbouring keys",
        diagonal: "a diagonal key move",
        boost: "a key lift",
        clash: "keys that fight",
    };
    const key = join.keyRelation ? words[join.keyRelation] : "keys unknown";
    const gap = Math.abs(join.tempoGapPct ?? 0);
    // Once the bake matches tempos, say what the join will sound like.
    const tempo =
        matched && beatsLocked(join)
            ? "beats locked"
            : gap < 1
              ? "matching tempo"
              : `tempos ${gap}% apart`;
    const lead = { smooth: "Smooth", workable: "Works", clash: "Risky" }[join.verdict];
    return `${lead}: ${key}, ${tempo}.`;
}

/**
 * The screen records the order it shows, with reordering off, so that order has
 * to survive being planned as handed: a drop can leave a neighbour that no
 * longer fits, and it is found here rather than on tape.
 */
function settle(inputs: PreviewInput[], opts: PreviewOptions): ArrangeResult {
    const analysed = opts.continuous || opts.beatmatch;
    const run = (indexes: number[], keepOrder: boolean, keyShift = false, final = false) =>
        arrangeSet(
            indexes.map((at) => ({
                report: analysed ? inputs[at].report : null,
                loudnessLufs: inputs[at].loudnessLufs,
                artist: inputs[at].artist,
                name: inputs[at].name,
                id: inputs[at].itemId,
                shiftAfter: final ? shiftAfter(opts.joinShifts ?? [], inputs[at].itemId) : undefined,
            })),
            // The cart is hand-built: every track in it is kept (#377).
            { ...opts, keepOrder, keyShift, keepAll: true },
        );
    let result = run(inputs.map((_, i) => i), opts.keepOrder);
    while (opts.continuous) {
        const again = run(result.order, true);
        if (!again.dropped.length) break;
        result = {
            order: again.order.map((at) => result.order[at]),
            dropped: [
                ...result.dropped,
                ...again.dropped.map((d) => ({ index: result.order[d.index], reason: d.reason })),
            ],
            set: again.set,
            shifts: again.shifts,
            notes: result.notes,
        };
    }
    // Planned as it will be recorded: in this order, shifting if asked.
    const final = run(result.order, true, opts.keyShift, true);
    return { ...result, set: final.set, shifts: final.shifts };
}

export function previewSet(inputs: PreviewInput[], opts: PreviewOptions): SetPreview {
    return buildSet(inputs, opts).preview;
}

/** The preview together with the mix it describes, for rendering a join. */
export function buildSet(
    inputs: PreviewInput[],
    opts: PreviewOptions,
): { preview: SetPreview; mix: DjMixPlan | null; reports: Array<ArrangeReport | null> } {
    const analysed = opts.continuous || opts.beatmatch;
    const arranged = settle(inputs, opts);
    // Keys as they will be heard.
    const kept = arranged.order.map((at, i) => {
        const input = inputs[at];
        const shift = arranged.shifts[i];
        return shift && input.report
            ? { ...input, report: { ...input.report, key: transposeKey(input.report.key, shift) } }
            : input;
    });
    const set = arranged.set;

    const durationsMs = kept.map((t) => {
        const tagged = t.runtimeTicks ? Math.round(t.runtimeTicks / 10_000) : 0;
        return tagged || Math.round((t.report?.durationSec ?? 0) * 1000);
    });
    // Built exactly as the bake builds them from its own probes.
    const analysis: DjTrackAnalysis[] = kept.map((t, i) => {
        const row = set?.rows[i];
        const track: DjTrackAnalysis = {
            durationMs: durationsMs[i],
            headSilenceMs: t.headSilenceMs ?? 0,
            tailSilenceMs: t.tailSilenceMs ?? 0,
            integratedLufs: t.loudnessLufs,
        };
        if (arranged.shifts[i]) track.keyShift = arranged.shifts[i];
        if (row?.track) {
            track.tempoRatio = row.track.tempoRatio;
            if (opts.continuous && row.cues && row.track.playMs > 0) {
                track.cueInMs = row.track.cueInMs;
                track.playMs = row.track.playMs;
            }
        }
        return track;
    });
    const plan: DjMixPlan | null =
        opts.crossfadeMs > 0 && kept.length > 1
            ? planDjMix({
                  tracks: analysis,
                  requestedOverlapMs: opts.crossfadeMs,
                  target: targetLufs(),
                  overlapsMs:
                      set && opts.continuous
                          ? set.joins.map((join) => (join.overlapMs > 0 ? join.overlapMs : opts.crossfadeMs))
                          : undefined,
                  moves: set && opts.continuous ? set.joins.map((join) => join.move) : undefined,
              })
            : null;
    const dropped = arranged.dropped.map(({ index, reason }) => ({
        itemId: inputs[index].itemId,
        name: inputs[index].name,
        artist: inputs[index].artist,
        reason: plainReason(reason),
    }));
    const timeline: MixTimeline = buildMixTimeline({ tracks: kept, plan, durationsMs, rows: set?.rows, dropped });

    const tracks: PreviewTrack[] = timeline.tracks.map((line, i) => {
        const input = kept[i];
        const ratio = line.tempoRatio || 1;
        const onSet = (sourceSec: number) => Math.round(line.startMs + (sourceSec * 1000 - line.cueInMs) / ratio);
        // Looped bars and echoes are part of how long the track is heard.
        const endMs = plan ? line.startMs + stretchedMs(plan.inputs[i]) : onSet(line.cueOutMs / 1000);
        const sections = (input.report?.sections?.sections ?? [])
            .map((s) => ({
                startMs: Math.max(line.startMs, onSet(s.start)),
                endMs: Math.min(endMs, onSet(s.end)),
                label: s.label,
            }))
            .filter((s) => s.endMs > s.startMs);
        // An echo or a loop adds its own audio, so the overlap is not all taken from the track.
        const tail = plan?.inputs[i]?.tail;
        const leaving =
            plan && i < kept.length - 1 ? Math.max(0, plan.overlapsMs[i] * ratio - (tail ? tail.sec * tail.times * 1000 : 0)) : 0;
        return {
            itemId: line.itemId,
            name: line.name,
            artist: line.artist,
            albumId: input.albumId,
            startMs: line.startMs,
            endMs,
            cueInMs: line.cueInMs,
            cueOutMs: line.cueOutMs,
            runtimeMs: durationsMs[i],
            tempoRatio: ratio,
            playedBpm: line.playedBpm ?? (input.report?.medianBpm ? Math.round(input.report.medianBpm * 10) / 10 : null),
            camelot: camelotCode(input.report?.key),
            loudnessLufs: input.loudnessLufs,
            keyShift: line.keyShift ?? (arranged.shifts[i] || 0),
            analysed: Boolean(input.report),
            sections,
            enterSection: sectionAt(input.report, line.cueInMs / 1000),
            leaveSection: i < kept.length - 1 ? sectionAt(input.report, (line.cueOutMs - leaving) / 1000) : null,
        };
    });

    const joins: PreviewJoin[] = timeline.joins.map((join, i) => {
        const from = kept[i];
        const to = kept[i + 1];
        const judged = judgeJoin(buddy(from), buddy(to));
        const bpm = tracks[i].playedBpm;
        // The incoming track meets this one on its cue-in grid, not its exit grid.
        const entry = set?.rows[i + 1].entryGrid;
        const entryBpm = entry
            ? Math.round(entry.bpm * tracks[i + 1].tempoRatio * 10) / 10
            : tracks[i + 1].playedBpm;
        const facts: Omit<PreviewJoin, "summary" | "warnings"> = {
            fromId: from.itemId,
            toId: to.itemId,
            startMs: join.startMs,
            overlapMs: join.overlapMs,
            overlapBeats:
                bpm && join.overlapMs && set?.joins[i].move?.technique !== "cut"
                    ? Math.round((join.overlapMs * bpm) / 60_000)
                    : null,
            bassSwap:
                opts.continuous && join.overlapMs > 0 && !plan?.inputs[i + 1].hardIn,
            ...(set?.joins[i].move
                ? { technique: set.joins[i].move!.technique, techniqueWhy: set.joins[i].move!.why }
                : {}),
            fromCamelot: tracks[i].camelot,
            toCamelot: tracks[i + 1].camelot,
            keyRelation: judged.keyRelation,
            tempoGapPct: judged.tempoGapPct,
            stretchPct: Math.round((tracks[i + 1].tempoRatio - 1) * 1000) / 10,
            fromBpm: bpm,
            toBpm: entryBpm,
            toSourceBpm: entryBpm ? Math.round((entryBpm / tracks[i + 1].tempoRatio) * 10) / 10 : null,
            verdict: join.overlapMs > 0 ? judged.verdict : "cut",
        };
        const warnings: string[] = [];
        // An echo or a cut never plays the two tracks' beats together.
        const apart = facts.technique === "echo" || facts.technique === "cut";
        if (facts.verdict !== "cut" && !apart) {
            if (judged.keyRelation === "clash") warnings.push("The keys clash while both tracks are playing.");
            if (opts.continuous && from.report && to.report && !set?.rows[i + 1].cues) {
                warnings.push("No beat-aligned entry for the incoming track.");
            }
            if (!analysed) warnings.push("Tempo is not matched, so the beats may drift.");
            else if (beatsLocked(facts) === false) {
                warnings.push("The tempos are too far apart to lock, so the beats will drift in the overlap.");
            }
        }
        const summary = apart && facts.verdict !== "unknown"
            ? facts.technique === "echo"
                ? "Echo out: the beats are not matched."
                : "Clean cut: the beats are not matched."
            : summarise(facts, judged.gaps, analysed);
        return { ...facts, summary, warnings };
    });

    const preview: SetPreview = {
        totalMs: timeline.totalMs,
        tracks,
        joins,
        dropped,
        unanalysed: kept.filter((t) => !t.report).map((t) => t.itemId),
        unmeasured: opts.crossfadeMs > 0 ? kept.filter((t) => t.loudnessLufs == null).map((t) => t.itemId) : [],
    };
    return { preview, mix: plan, reports: kept.map((t) => t.report) };
}
