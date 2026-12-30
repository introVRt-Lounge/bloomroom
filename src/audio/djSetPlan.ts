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
    MAX_STRETCH,
    TRANSITION_BEATS,
    cuePoints,
    fitBeatGrid,
    gridTimeSec,
    keysCompatible,
    stretchRate,

    type BeatGrid,
    type DjCuePoints,
    type DjTrackReport,
} from "./djAnalyze";
import { keyScore } from "./djSetOrder";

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
};

export type DjSetRow = {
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
    reports: Array<DjTrackReport | null>,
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

        const cues = wantCues
            ? cuePoints(report, {
                transitionBeats,
                keepIntro: i === 0,
                keepOutro: i === last,
                maxPlayableSec: maxPlayableMs / 1000,
            })
            : null;
        const grid = cues
            ? fitBeatGrid(report.beats, { around: cues.cueOutBeat })
            : fitBeatGrid(report.beats);
        const entryGrid = (cues ? fitBeatGrid(report.beats, { around: cues.cueInBeat }) : grid) || grid;
        if (!grid || !entryGrid) {
            rows.push({ track: null, cues, grid: null, entryGrid: null, playedBpm: null, key: report.key });
            if (i < last) joins.push({ overlapMs: 0, keysCompatible: false, keysClash: false });
            playingPeriodSec = null;
            continue;
        }
        const residualMs = joinResidualMs({ grid, entryGrid }, i === last);
        worstFitResidualMs = Math.max(worstFitResidualMs, residualMs);

        const steady = residualMs <= MAX_FIT_RESIDUAL_MS;
        const tempoRatio: number =
            playingPeriodSec != null && steady
                ? stretchRate(playingPeriodSec, entryGrid.periodSec, maxStretch)
                : 1;

        // Cue-in is read off the entry grid, cue-out off the exit grid: a long
        // track can drift between them and each end should use its own fit.
        const cueInMs = cues ? Math.max(0, gridTimeSec(entryGrid, cues.cueInBeat) * 1000) : 0;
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
 * Worst fit that a join actually depends on. Nothing follows the last track, so
 * its exit fit - usually a beatless outro - is deliberately not counted.
 */
function joinResidualMs(row: Pick<DjSetRow, "grid" | "entryGrid">, isLast: boolean): number {
    return Math.max(row.entryGrid?.residualRmsMs ?? 0, isLast ? 0 : (row.grid?.residualRmsMs ?? 0));
}

/** The one deliberate exception to the fit gate, worded for the bake log. */
export function describeExemptFit(plan: DjSetPlan): string | null {
    const residualMs = plan.rows[plan.rows.length - 1]?.grid?.residualRmsMs ?? 0;
    if (residualMs <= MAX_FIT_RESIDUAL_MS) return null;
    return `last track exit fit ${residualMs.toFixed(1)}ms ignored: nothing follows it`;
}

/**
 * Plan, drop what does not fit, and check again: a shorter lineup is cued and
 * stretched afresh, so it can hold rows that passed the first time. `drop`
 * removes those indexes from whatever `plan` reads.
 */
export async function planUntilFit(
    plan: () => DjSetPlan | null,
    drop: (indexes: number[], set: DjSetPlan) => Promise<void>,
): Promise<DjSetPlan | null> {
    let set = plan();
    while (set) {
        const indexes = selectUnfitRows(set);
        if (!indexes.length) break;
        if (indexes.length === set.rows.length) {
            console.warn("DJ drop: no track in the set fits; keeping them rather than baking nothing");
            break;
        }
        await drop(indexes, set);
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
        const tooUnsteady = joinResidualMs(row, i === last) > MAX_FIT_RESIDUAL_MS;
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
export function describeUnfitReason(row: DjSetRow, isLast = false): string {
    const residualMs = joinResidualMs(row, isLast);
    if (residualMs > MAX_FIT_RESIDUAL_MS) {
        const end = residualMs === row.entryGrid?.residualRmsMs ? "cue-in" : "cue-out";
        return `grid unreliable at ${end} (${residualMs.toFixed(1)}ms residual > ${MAX_FIT_RESIDUAL_MS}ms)`;
    }
    if (row.track && row.track.playMs < MIN_PLAYABLE_MS) {
        return `cue window too short (${Math.round(row.track.playMs / 1000)}s < ${Math.round(MIN_PLAYABLE_MS / 1000)}s)`;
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
                `${keyNote}`
            );
        })
        .join(" ");
}
