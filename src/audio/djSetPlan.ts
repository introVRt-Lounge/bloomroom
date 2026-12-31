/**
 * Turn per-track analyser reports into a continuous set (#201).
 *
 * The arithmetic that matters: fit each track's grid locally around its cue
 * point, stretch each incoming track so its fitted period equals the one
 * already playing, and place its cue-in downbeat on the outgoing cue-out
 * downbeat. Equal periods plus a shared downbeat means the grids coincide for
 * the whole transition, so misalignment is bounded by the fit residual rather
 * than accumulating across the phrase.
 */

import {
    FIT_SPAN_BEATS,
    MAX_STRETCH,
    TRANSITION_BEATS,
    cuePoints,
    fitBeatGrid,
    gridTimeSec,
    joinGrid,
    keysCompatible,
    stretchRate,

    type BeatGrid,
    type DjCuePoints,
    type DjTrackReport,
} from "./djAnalyze";
import { keyScore } from "./djSetOrder";
import type { JoinMove } from "./djTransitions";
import { sectionCuePoints, type TrackSections } from "./djSections";

export type DjSetTrack = {
    /** Cue-in offset in source time, before any stretch. */
    cueInMs: number;
    /** Playable length from the cue-in point, in source time. */
    playMs: number;
    /** Rubber Band factor applied to this track. */
    tempoRatio: number;
};

export type DjSetJoin = {
    /** Transition length in output time. */
    overlapMs: number;
    /** True when both tracks sit on the same or an adjacent Camelot position. */
    keysCompatible: boolean;
    /**
     * True when the two keys are more than a lift apart. Two steps round the
     * wheel is the recognised energy-boost move rather than a clash, so only a
     * genuine clash is worth flagging in the log.
     */
    keysClash: boolean;
    /** How the join is made, on a mix that keeps every track (#377). */
    move?: JoinMove;
};

export type DjSetRow = {
    /** What placed the cue points: a section model's name, or `cuePoints`. */
    cueSource?: string;
    track: DjSetTrack | null;
    cues: DjCuePoints | null;
    /** Local fit at cue-out; the outgoing join is built on it. */
    grid: BeatGrid | null;
    /** Local fit at cue-in; the incoming join is built on it. */
    entryGrid: BeatGrid | null;
    /** Tempo this track plays at after its stretch. */
    playedBpm: number | null;
    key: string;
};

export type DjSetPlan = {
    rows: DjSetRow[];
    joins: DjSetJoin[];
    /** Worst local fit residual across the set, in milliseconds. */
    worstFitResidualMs: number;
};

/**
 * A grid this loose means the tracker followed something that will not hold a
 * lock, so the track keeps its own tempo rather than being stretched onto a
 * guess.
 */
export const MAX_FIT_RESIDUAL_MS = 30;

/**
 * Below this, a track is a pacing cost rather than a set member - cut in
 * before the listener has anywhere to settle. The operator's figure, from
 * listening: a 52 s window out of an 8 minute track broke the set (#242).
 */
export const MIN_PLAYABLE_MS = 120_000;

/**
 * Above this, a cue search has reached past where its own grid can still be
 * trusted for a fit this local - not a pacing preference, a search boundary
 * (#242: Orbital's "Belfast" cued out at 483 s of 489 s, long past where its
 * tracked tempo had already drifted).
 */
export const MAX_PLAYABLE_MS = 240_000;

export function planDjSet(
    reports: Array<(DjTrackReport & { sections?: TrackSections | null }) | null>,
    opts: { transitionBeats?: number; maxStretch?: number; cues?: boolean; maxPlayableMs?: number } = {},
): DjSetPlan {
    const transitionBeats = opts.transitionBeats ?? TRANSITION_BEATS;
    // Beatmatch alone joins track edges, so there is no downbeat to cue to: it
    // takes the stretch and leaves the silence trim in place.
    const wantCues = opts.cues !== false;
    const maxStretch = opts.maxStretch ?? MAX_STRETCH;
    const maxPlayableMs = opts.maxPlayableMs ?? MAX_PLAYABLE_MS;
    const last = reports.length - 1;
    const rows: DjSetRow[] = [];
    const joins: DjSetJoin[] = [];
    let playingPeriodSec: number | null = null;
    let worstFitResidualMs = 0;

    for (let i = 0; i < reports.length; i += 1) {
        const report = reports[i];
        if (!report || report.beats.length < transitionBeats * 2) {
            rows.push({ track: null, cues: null, grid: null, entryGrid: null, playedBpm: null, key: report?.key ?? "" });
            if (i < last) joins.push({ overlapMs: 0, keysCompatible: false, keysClash: false });
            playingPeriodSec = null;
            continue;
        }

        let cues = wantCues
            ? cuePoints(report, {
                transitionBeats,
                keepIntro: i === 0,
                keepOutro: i === last,
                maxPlayableSec: maxPlayableMs / 1000,
                minPlayableSec: MIN_PLAYABLE_MS / 1000,
            })
            : null;
        let cueSource = cues ? "cuePoints" : undefined;
        // A lone track has no join for its sections to place.
        if (cues && report.sections && last > 0) {
            const fromSections = sectionCuePoints(report, report.sections.sections, {
                transitionBeats,
                minPlayableSec: MIN_PLAYABLE_MS / 1000,
                maxPlayableSec: maxPlayableMs / 1000 - (i === 0 ? report.beats[cues.cueInBeat] : 0),
                fixedCueInBeat: i === 0 ? cues.cueInBeat : undefined,
                keepOutro: i === last,
                holds: (cueInBeat, cueOutBeat) => {
                    const fits = fitEnds(report, cueInBeat, cueOutBeat ?? cues!.cueOutBeat, transitionBeats, i === last);
                    return fits != null && joinResidualMs(fits, i === 0, i === last) <= MAX_FIT_RESIDUAL_MS;
                },
            });
            if (fromSections) {
                cues = {
                    ...fromSections,
                    cueOutBeat: i === last ? Math.max(cues.cueOutBeat, fromSections.cueInBeat) : fromSections.cueOutBeat,
                    found: true,
                };
                cueSource = report.sections.model;
            }
        }
        const fits = cues
            ? fitEnds(report, cues.cueInBeat, cues.cueOutBeat, transitionBeats, i === last)
            : null;
        const whole = cues ? null : fitBeatGrid(report.beats);
        const grid = cues ? (fits?.grid ?? null) : whole;
        const entryGrid = cues ? (fits?.entryGrid ?? null) : whole;
        if (!grid || !entryGrid) {
            rows.push({ track: null, cues, grid: null, entryGrid: null, playedBpm: null, key: report.key });
            if (i < last) joins.push({ overlapMs: 0, keysCompatible: false, keysClash: false });
            playingPeriodSec = null;
            continue;
        }
        const residualMs = joinResidualMs({ grid, entryGrid }, i === 0, i === last);
        worstFitResidualMs = Math.max(worstFitResidualMs, residualMs);

        const steady = residualMs <= MAX_FIT_RESIDUAL_MS;
        const tempoRatio: number =
            playingPeriodSec != null && steady
                ? stretchRate(playingPeriodSec, entryGrid.periodSec, maxStretch)
                : 1;

        // Cue-in is read off the entry grid, cue-out off the exit grid: a long
        // track can drift between them and each end should use its own fit.
        // Nothing leads into the opener, so it starts where the file does; the
        // render trims its leading silence.
        const cueInSec = !cues || i === 0 ? 0 : gridTimeSec(entryGrid, cues.cueInBeat);
        const cueInMs = Math.max(0, cueInSec * 1000);
        const exitMs = cues ? gridTimeSec(grid, cues.cueOutBeat + transitionBeats) * 1000 : 0;
        const playMs = !cues
            ? 0
            : i === last
              ? Math.max(0, report.durationSec * 1000 - cueInMs)
              : Math.max(0, exitMs - cueInMs);

        rows.push({
            track: cues
                ? { cueInMs: Math.round(cueInMs), playMs: Math.round(playMs), tempoRatio }
                : { cueInMs: 0, playMs: 0, tempoRatio },
            cues,
            cueSource,
            grid,
            entryGrid,
            // Rubber Band tempo above 1 plays faster, so the played tempo is the
            // fitted tempo times the ratio, not divided by it.
            playedBpm: Math.round((i === last ? entryGrid : grid).bpm * tempoRatio * 1000) / 1000,
            key: report.key,
        });

        // The transition out of this track runs one phrase of its played beats.
        if (i < last) {
            const overlapSec = (transitionBeats * grid.periodSec) / tempoRatio;
            const next = reports[i + 1];
            joins.push({
                overlapMs: Math.round(overlapSec * 1000),
                keysCompatible: keysCompatible(report.key, next?.key),
                keysClash: keyScore(report.key, next?.key ?? null) === 0,
            });
        }
        // The next track meets this one at cue-out, so match the tempo there.
        playingPeriodSec = grid.periodSec / tempoRatio;
    }

    return { rows, joins, worstFitResidualMs: Math.round(worstFitResidualMs * 10) / 10 };
}

/**
 * The local fits a join is built on. Each end is fitted only on beats the
 * listener hears: audio before cue-in or past the exit transition cannot make
 * a join drift (#254).
 */
function fitEnds(
    report: DjTrackReport,
    cueInBeat: number,
    cueOutBeat: number,
    transitionBeats: number,
    isLast: boolean,
): { grid: BeatGrid; entryGrid: BeatGrid } | null {
    const exitEnd = cueOutBeat + transitionBeats;
    const grid = joinGrid(
        report.beats,
        cueOutBeat,
        transitionBeats,
        Math.max(Math.min(cueInBeat, cueOutBeat), cueOutBeat - FIT_SPAN_BEATS),
        exitEnd + 1,
    );
    const entryGrid =
        joinGrid(
            report.beats,
            cueInBeat,
            transitionBeats,
            cueInBeat,
            // The last track has no exit; it plays on to its end.
            Math.min(cueInBeat + FIT_SPAN_BEATS, isLast ? report.beats.length : exitEnd) + 1,
        ) || grid;
    if (!grid || !entryGrid) return null;
    return {
        grid: holdTransition(grid, report.beats, cueOutBeat, transitionBeats),
        entryGrid: holdTransition(entryGrid, report.beats, cueInBeat, transitionBeats),
    };
}

/**
 * A long fit can average away a bad stretch exactly where two tracks overlap,
 * so the residual the gate reads is never better than the overlap's own.
 */
function holdTransition(grid: BeatGrid, beats: number[], from: number, length: number): BeatGrid {
    const run = beats.slice(from, from + length + 1);
    if (!run.length) return grid;
    const squared = run.reduce((sum, at, i) => sum + (at - gridTimeSec(grid, from + i)) ** 2, 0);
    const overlapMs = Math.sqrt(squared / run.length) * 1000;
    return { ...grid, residualRmsMs: Math.max(grid.residualRmsMs, overlapMs) };
}

/**
 * Worst fit that a join actually depends on. Nothing leads into the first track
 * and nothing follows the last, so the opener's cue-in fit and the closer's exit
 * fit are deliberately not counted.
 */
function joinResidualMs(row: Pick<DjSetRow, "grid" | "entryGrid">, isFirst: boolean, isLast: boolean): number {
    return Math.max(
        isFirst ? 0 : (row.entryGrid?.residualRmsMs ?? 0),
        isLast ? 0 : (row.grid?.residualRmsMs ?? 0),
    );
}

/** The deliberate exceptions to the fit gate, worded for the bake log. */
export function describeExemptFit(plan: DjSetPlan): string | null {
    const notes: string[] = [];
    const opener = plan.rows[0]?.entryGrid?.residualRmsMs ?? 0;
    if (opener > MAX_FIT_RESIDUAL_MS) {
        notes.push(`first track cue-in fit ${opener.toFixed(1)}ms ignored: nothing leads into it`);
    }
    const closer = plan.rows[plan.rows.length - 1]?.grid?.residualRmsMs ?? 0;
    if (closer > MAX_FIT_RESIDUAL_MS) {
        notes.push(`last track exit fit ${closer.toFixed(1)}ms ignored: nothing follows it`);
    }
    return notes.length ? notes.join("; ") : null;
}

/**
 * Plan, drop what does not fit, and check again: a shorter lineup is cued and
 * stretched afresh, so it can hold rows that passed the first time. `drop`
 * removes those indexes from whatever `plan` reads.
 */
export function planUntilFit(
    plan: () => DjSetPlan | null,
    drop: (indexes: number[], set: DjSetPlan) => void,
): DjSetPlan | null {
    let set = plan();
    while (set) {
        const indexes = selectUnfitRows(set);
        if (!indexes.length) break;
        if (indexes.length === set.rows.length) {
            console.warn("DJ drop: no track in the set fits; keeping them rather than baking nothing");
            break;
        }
        drop(indexes, set);
        set = plan();
    }
    return set;
}

/**
 * Which rows don't belong in a beatmatched set (#242): a grid too loose to
 * trust, or a cue window too short to register as more than a splice. Both
 * numbers are already computed by `planDjSet` for every row; this only reads
 * them. Indexes are into `plan.rows`, caller's responsibility to remove and
 * re-plan - dropping shifts every join after it.
 */
export function selectUnfitRows(plan: DjSetPlan): number[] {
    const indexes: number[] = [];
    const last = plan.rows.length - 1;
    plan.rows.forEach((row, i) => {
        if (!row.track) return;
        const tooUnsteady = joinResidualMs(row, i === 0, i === last) > MAX_FIT_RESIDUAL_MS;
        const tooShort = row.track.playMs > 0 && row.track.playMs < MIN_PLAYABLE_MS;
        // The last track plays out to its natural end by design (there is
        // nothing after it to hand off to) - only an interior track's window
        // is capped, and the cap lives in the cue search itself. This only
        // catches the rare case the search had nothing within the cap at all.
        const tooLong = i !== last && row.track.playMs > MAX_PLAYABLE_MS;
        if (tooUnsteady || tooShort || tooLong) indexes.push(i);
    });
    return indexes;
}

/** Human-readable reason a row was dropped, for the bake log. */
export function describeUnfitReason(row: DjSetRow, isLast = false, isFirst = false): string {
    const residualMs = joinResidualMs(row, isFirst, isLast);
    if (residualMs > MAX_FIT_RESIDUAL_MS) {
        const end = residualMs === row.entryGrid?.residualRmsMs ? "cue-in" : "cue-out";
        return `grid unreliable at ${end} (${residualMs.toFixed(1)}ms residual > ${MAX_FIT_RESIDUAL_MS}ms)`;
    }
    if (row.track && row.track.playMs < MIN_PLAYABLE_MS) {
        return `cue window too short (${Math.floor(row.track.playMs / 1000)}s < ${Math.round(MIN_PLAYABLE_MS / 1000)}s)`;
    }
    if (row.track && row.track.playMs > MAX_PLAYABLE_MS) {
        return `cue window too long with nothing shorter available (${Math.round(row.track.playMs / 1000)}s > ${Math.round(MAX_PLAYABLE_MS / 1000)}s)`;
    }
    return "unfit";
}

/** One line per track for the bake log, so a bad join can be traced after the fact. */
export function describeDjSet(plan: DjSetPlan): string {
    return plan.rows
        .map((row, i) => {
            if (!row.track) return `${i + 1}:none`;
            if (!row.cues) {
                const note = plan.joins[i]?.keysClash ? "!key" : "";
                return `${i + 1}:@${row.playedBpm}bpm${row.track.tempoRatio === 1 ? "" : `x${row.track.tempoRatio}`}${note}`;
            }
            const keyNote = plan.joins[i]?.keysClash ? "!key" : "";
            return (
                `${i + 1}:${Math.round(row.track.cueInMs / 1000)}-` +
                `${Math.round((row.track.cueInMs + row.track.playMs) / 1000)}s` +
                `@${row.playedBpm}bpm` +
                `${row.track.tempoRatio === 1 ? "" : `x${row.track.tempoRatio}`}` +
                `${row.cueSource && row.cueSource !== "cuePoints" ? `~${row.cueSource}` : ""}` +
                `${keyNote}`
            );
        })
        .join(" ");
}
