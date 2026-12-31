/**
 * How each join of a hand-built mix is made (#377).
 *
 * Someone who picked the tracks expects all of them on the tape, so a join that
 * will not take a full blend changes technique instead of losing a track. In
 * order: the full 32-beat blend, a shorter one, a looped bar, an echo out, and
 * a clean cut. Beats are only matched where both grids hold at the join.
 *
 * The same ladder is what auto-mix tools do: Mixxx shortens its crossfade to
 * the shorter of outro and intro, and VirtualDJ's automix falls back from a
 * tempo mix to a cut or fade when the tempos are too far apart.
 */

import {
    TRANSITION_BEATS,
    gridSteady,
    gridTimeSec,
    joinGrid,
    phraseStarts,
    stretchRate,
    type BeatGrid,
    type DjTrackReport,
} from "./djAnalyze";
import type { DjSetPlan, DjSetRow } from "./djSetPlan";

export type Technique = "blend" | "short-blend" | "loop" | "echo" | "cut";

/** Audio repeated onto one end of a track, in source seconds. */
export type Repeat = { kind: "loop" | "echo"; sec: number; times: number };

export type JoinMove = {
    technique: Technique;
    /** Why this technique and not the one before it, for the review screen. */
    why: string;
    /** Added after the outgoing track's last beat. */
    tail?: Repeat;
    /** Added before the incoming track's first beat. */
    head?: Repeat;
};

const BAR_BEATS = 4;
const ECHO_BEATS = 4;
/** Long enough to be a clean edge rather than a click. */
export const CUT_MS = 15;
/** Grid residual a matched join may have; the planner's own gate. */
const MAX_RESIDUAL_MS = 30;
/** Tempos this close after the stretch are locked. */
const LOCKED = 0.005;
/** A track should be heard this long, or most of what is left of it. */
const HEARD_SEC = 120;
const HEARD_SHARE = 0.6;
/** Past this a track has had its turn (#242). */
const CAP_SEC = 240;
/** An incoming track may skip this much of itself to start on a phrase. */
const ENTRY_WINDOW_SEC = 30;
const LOUD = 0.6;
const AUDIBLE = 0.4;

type Side = { beat: number; grid: BeatGrid };

/**
 * A tracker that lost the track altogether still finds short runs that look
 * steady, and their tempo cannot be believed. With this share of its beat
 * intervals irregular, a track is never matched.
 */
const LOST_SHARE = 1 / 3;

function lostGrid(report: DjTrackReport): boolean {
    const gaps = report.beats.slice(1).map((at, i) => at - report.beats[i]);
    const usual = [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)] ?? 0;
    const odd = gaps.filter((gap) => Math.abs(gap - usual) > 0.1 * usual).length;
    return odd > LOST_SHARE * gaps.length;
}

function hold(report: DjTrackReport, beat: number, length: number): Side | null {
    if (!gridSteady(report, beat, length)) return null;
    const grid = joinGrid(report.beats, beat, length);
    return grid && grid.residualRmsMs <= MAX_RESIDUAL_MS ? { beat, grid } : null;
}

/** Latest a track may leave from and still be heard for long enough. */
function longEnough(report: DjTrackReport, fromSec: number, toSec: number): boolean {
    return toSec - fromSec >= Math.min(HEARD_SEC, HEARD_SHARE * (report.durationSec - fromSec));
}

/** Where to start a matched exit of `length` beats: the planner's own choice if it holds. */
function exitSide(
    report: DjTrackReport,
    fromSec: number,
    length: number,
    preferred: number | undefined,
): Side | null {
    const usable = (b: number) =>
        b + length < report.beats.length &&
        report.beats[b + length] - fromSec <= CAP_SEC &&
        longEnough(report, fromSec, report.beats[b + length]);
    if (preferred != null && usable(preferred)) {
        const side = hold(report, preferred, length);
        if (side) return side;
    }
    const starts = phraseStarts(report).filter(usable);
    for (let i = starts.length - 1; i >= 0; i -= 1) {
        const side = hold(report, starts[i], length);
        if (side) return side;
    }
    return null;
}

/** Where to start a matched entry of `length` beats: the planner's own choice if it holds. */
function entrySide(report: DjTrackReport, length: number, preferred: number | undefined): Side | null {
    if (preferred != null && report.beats[preferred] <= ENTRY_WINDOW_SEC + 60) {
        const side = hold(report, preferred, length);
        if (side) return side;
    }
    for (const b of phraseStarts(report)) {
        if (report.beats[b] > ENTRY_WINDOW_SEC) break;
        const side = hold(report, b, length);
        if (side) return side;
    }
    return null;
}

/**
 * Where an unmatched exit ends: the latest phrase start after a beat loud
 * enough to ring, else the end of the file, else the latest phrase start.
 */
function freeExit(report: DjTrackReport, fromSec: number): { sec: number; beatSec: number | null } {
    const starts = phraseStarts(report).filter((b) => b > 0 && report.beats[b] - fromSec <= CAP_SEC);
    for (let i = starts.length - 1; i >= 0; i -= 1) {
        const b = starts[i];
        if (!longEnough(report, fromSec, report.beats[b])) break;
        if (report.beatLoudness[b - 1] >= LOUD) {
            const beatSec = report.beats[b] - report.beats[b - 1];
            // A tracker that has lost the plot reports beats no music has.
            if (beatSec >= 0.25 && beatSec <= 1.2) return { sec: report.beats[b], beatSec };
        }
    }
    if (report.durationSec - fromSec <= CAP_SEC) return { sec: report.durationSec, beatSec: null };
    const last = starts.length ? report.beats[starts[starts.length - 1]] : fromSec + CAP_SEC;
    return { sec: last, beatSec: null };
}

/**
 * An unmatched entry starts on the first phrase that can be heard: nothing
 * covers for a near-silent intro after an echo or a cut. Else the top.
 */
function freeEntry(report: DjTrackReport): number {
    const audible = (b: number) => {
        const run = report.beatLoudness.slice(b, b + 2 * BAR_BEATS);
        return run.length > 0 && run.reduce((sum, x) => sum + x, 0) / run.length >= AUDIBLE;
    };
    const starts = phraseStarts(report).filter((b) => report.beats[b] <= ENTRY_WINDOW_SEC);
    const first = starts.find(audible) ?? starts[0];
    return first == null ? 0 : report.beats[first];
}

type Matched = {
    move: JoinMove;
    beats: number;
    out: Side;
    into: Side;
    /** Beats of the outgoing track actually played past `out.beat`. */
    played: number;
    ratio: number;
};

function lockRatio(out: Side, outRatio: number, into: Side): number | null {
    const playing = out.grid.periodSec / outRatio;
    const ratio = stretchRate(playing, into.grid.periodSec);
    const incoming = into.grid.periodSec / ratio;
    const locked = [1, 2, 0.5].some((k) => Math.abs((incoming * k) / playing - 1) <= LOCKED);
    return locked ? ratio : null;
}

function matchedMove(
    from: DjTrackReport,
    to: DjTrackReport,
    fromSec: number,
    outRatio: number,
    preferredOut: number | undefined,
    preferredIn: number | undefined,
): Matched | Apart | null {
    for (const beats of [TRANSITION_BEATS, TRANSITION_BEATS / 2, TRANSITION_BEATS / 4]) {
        const out = exitSide(from, fromSec, beats, preferredOut);
        const into = out && entrySide(to, beats, preferredIn);
        if (!out || !into) continue;
        const ratio = lockRatio(out, outRatio, into);
        if (ratio == null) return { playing: out.grid.bpm * outRatio, incoming: into.grid.bpm };
        const move: JoinMove =
            beats === TRANSITION_BEATS
                ? { technique: "blend", why: "Both beat grids hold and the tempos match." }
                : {
                      technique: "short-blend",
                      why: `The beat does not hold for ${TRANSITION_BEATS} beats here, so the tracks overlap for ${beats}.`,
                  };
        return { move, beats, out, into, played: beats, ratio };
    }
    const out = exitSide(from, fromSec, BAR_BEATS, preferredOut);
    const into = out && entrySide(to, BAR_BEATS, preferredIn);
    const ratio = out && into ? lockRatio(out, outRatio, into) : null;
    if (!out || !into) return null;
    if (ratio == null) return { playing: out.grid.bpm * outRatio, incoming: into.grid.bpm };
    const bar = (side: Side): Repeat => ({ kind: "loop", sec: BAR_BEATS * side.grid.periodSec, times: 1 });
    return {
        move: {
            technique: "loop",
            why: "Only one bar holds the beat here, so it is looped to make room for the blend.",
            tail: bar(out),
            head: bar(into),
        },
        beats: 2 * BAR_BEATS,
        out,
        into,
        played: BAR_BEATS,
        ratio,
    };
}

/** Tempos at the join that no stretch brings together: what is playing, and what comes in. */
type Apart = { playing: number; incoming: number };

/** Why beats cannot be matched, naming the side at fault. */
function whyUnmatched(
    from: DjTrackReport | null,
    to: DjTrackReport | null,
    fromSec: number,
    names: [string, string],
    apart: Apart | null,
): string {
    if (!from) return `${names[0]} has no beat analysis`;
    if (!to) return `${names[1]} has no beat analysis`;
    if (!exitSide(from, fromSec, BAR_BEATS, undefined)) return `The beat of ${names[0]} is not steady where it would leave`;
    if (!entrySide(to, BAR_BEATS, undefined)) return `The beat of ${names[1]} is not steady where it would come in`;
    // A track can change tempo, so these are the tempos at the join, not the tracks' usual ones.
    return apart
        ? `The tempos are too far apart here (${Math.round(apart.playing)} BPM into ${Math.round(apart.incoming)})`
        : "The tempos do not match";
}

/**
 * Re-cue a planned set so that every track stays, choosing each join's
 * technique. The first track starts at its top and the last plays to its end.
 */
export function chooseTransitions(
    plan: DjSetPlan,
    reports: Array<DjTrackReport | null>,
    names: Array<string | null> = [],
): DjSetPlan {
    const rows: DjSetRow[] = plan.rows.map((row) => ({ ...row }));
    const joins = plan.joins.map((join) => ({ ...join }));
    /** Where the current track came in, its stretch, and its beat there. */
    let fromSec = 0;
    let ratio = 1;

    for (let i = 0; i < joins.length; i += 1) {
        const from = reports[i];
        const to = reports[i + 1];
        const pair: [string, string] = [names[i] || "this track", names[i + 1] || "the next track"];
        const lost = [from, to].findIndex((report) => report != null && lostGrid(report));
        const found =
            from && to && lost < 0
                ? matchedMove(from, to, fromSec, ratio, rows[i].cues?.cueOutBeat, rows[i + 1].cues?.cueInBeat)
                : null;
        const matched = found && "move" in found ? found : null;

        let toSec = 0;
        let nextRatio = 1;
        if (matched && from) {
            const { out, into, beats, played, move } = matched;
            const exitSec = gridTimeSec(out.grid, out.beat + played);
            toSec = Math.max(0, gridTimeSec(into.grid, into.beat));
            nextRatio = matched.ratio;
            const playMs = Math.round((exitSec - fromSec) * 1000);
            rows[i] = {
                ...rows[i],
                track: { cueInMs: Math.round(fromSec * 1000), playMs, tempoRatio: ratio },
                grid: out.grid,
                playedBpm: Math.round(out.grid.bpm * ratio * 1000) / 1000,
            };
            rows[i + 1] = {
                ...rows[i + 1],
                entryGrid: into.grid,
                playedBpm: Math.round(into.grid.bpm * nextRatio * 1000) / 1000,
            };
            const overlapMs = Math.round((beats * out.grid.periodSec * 1000) / ratio);
            joins[i] = { ...joins[i], overlapMs, move };
        } else {
            const why =
                lost >= 0
                    ? `The beat tracker could not follow ${pair[lost]}`
                    : whyUnmatched(from, to, fromSec, pair, found && !("move" in found) ? found : null);
            const exit = from ? freeExit(from, fromSec) : null;
            toSec = to ? freeEntry(to) : 0;
            const echo = exit?.beatSec;
            const move: JoinMove = echo
                ? {
                      technique: "echo",
                      why: `${why}, so the last beat rings out while the next track comes in.`,
                      tail: { kind: "echo", sec: echo, times: ECHO_BEATS },
                  }
                : { technique: "cut", why: `${why}, and there is no loud beat to echo, so it is a clean cut.` };
            if (from && exit) {
                rows[i] = {
                    ...rows[i],
                    track: {
                        cueInMs: Math.round(fromSec * 1000),
                        playMs: Math.round((exit.sec - fromSec) * 1000),
                        tempoRatio: ratio,
                    },
                };
            }
            joins[i] = { ...joins[i], overlapMs: echo ? Math.round((ECHO_BEATS * echo * 1000) / ratio) : CUT_MS, move };
        }
        fromSec = toSec;
        ratio = nextRatio;
    }

    const last = rows.length - 1;
    const closer = reports[last];
    if (closer && last > 0) {
        rows[last] = {
            ...rows[last],
            track: {
                cueInMs: Math.round(fromSec * 1000),
                playMs: Math.max(0, Math.round((closer.durationSec - fromSec) * 1000)),
                tempoRatio: ratio,
            },
        };
    }
    // A row without cue points still has to carry them for the render to use.
    rows.forEach((row, i) => {
        const report = reports[i];
        if (!row.track || row.cues || !report) return;
        row.cues = { cueInBeat: 0, dropBeat: 0, cueOutBeat: 0, found: false };
    });
    return { ...plan, rows, joins };
}
