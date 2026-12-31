/**
 * What a bake actually put on tape: running order, cue points, tempo, where
 * each join sits on the output clock, and what was left out (#248).
 *
 * Built from the same `DjMixPlan` that drives ffmpeg, so it cannot disagree
 * with the audio. A CUE sheet is the interchange view of it, and the join
 * windows are what transition-only audio is cut from.
 */

import { spawn } from "child_process";
import { ffmpegBinary } from "./albumBake";
import { stretchedMs, type DjMixPlan } from "./crossfade";

export type TimelineTrack = {
    itemId: string;
    name: string | null;
    artist: string | null;
    /** Where this track first sounds on the baked file. */
    startMs: number;
    /** Cue points in source time, before any stretch. */
    cueInMs: number;
    cueOutMs: number;
    tempoRatio: number;
    /** Semitones the pitch was moved by (#289); `key` is the key as heard. */
    keyShift?: number;
    gainDb: number;
    playedBpm: number | null;
    key: string | null;
    /** What placed the cue points; absent when the bake did not cue. */
    cueSource?: string;
};

export type TimelineJoin = {
    /** Where the incoming track starts, on the baked file's clock. */
    startMs: number;
    /** 0 for a hard cut. */
    overlapMs: number;
};

export type TimelineDrop = {
    itemId: string;
    name: string | null;
    artist: string | null;
    reason: string;
};

export type MixTimeline = {
    totalMs: number;
    /** In played order. */
    tracks: TimelineTrack[];
    /** `joins[i]` hands `tracks[i]` over to `tracks[i + 1]`. */
    joins: TimelineJoin[];
    dropped: TimelineDrop[];
};

export function buildMixTimeline(opts: {
    tracks: Array<{ itemId: string; name: string | null; artist: string | null }>;
    /** Null for a hard-cut bake, which simply butts the tracks together. */
    plan: DjMixPlan | null;
    durationsMs: number[];
    rows?: Array<{ playedBpm: number | null; key: string; cueSource?: string }>;
    dropped: TimelineDrop[];
}): MixTimeline {
    const { plan } = opts;
    const tracks: TimelineTrack[] = [];
    const joins: TimelineJoin[] = [];
    let clock = 0;
    opts.tracks.forEach((track, i) => {
        const input = plan?.inputs[i];
        const cueInMs = input?.startMs ?? 0;
        const sourceMs = input?.durationMs ?? opts.durationsMs[i];
        const playedMs = input ? stretchedMs(input) : sourceMs;
        const before = i > 0 ? (plan?.overlapsMs[i - 1] ?? 0) : 0;
        const startMs = Math.max(0, clock - before);
        if (i > 0) joins.push({ startMs, overlapMs: before });
        tracks.push({
            itemId: track.itemId,
            name: track.name,
            artist: track.artist,
            startMs,
            cueInMs,
            cueOutMs: cueInMs + sourceMs,
            tempoRatio: input?.tempoRatio ?? 1,
            ...(input?.keyShift ? { keyShift: input.keyShift } : {}),
            gainDb: input?.gainDb ?? 0,
            playedBpm: opts.rows?.[i]?.playedBpm ?? null,
            key: opts.rows?.[i]?.key || null,
            cueSource: opts.rows?.[i]?.cueSource,
        });
        clock = startMs + playedMs;
    });
    return { totalMs: clock, tracks, joins, dropped: opts.dropped };
}

/** CUE time is mm:ss:ff at 75 frames a second. */
function cueTime(ms: number): string {
    const frames = Math.round((ms * 75) / 1000);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${pad(Math.floor(frames / 4500))}:${pad(Math.floor(frames / 75) % 60)}:${pad(frames % 75)}`;
}

function cueString(value: string): string {
    return `"${value.replace(/"/g, "'").replace(/[\r\n]+/g, " ")}"`;
}

/**
 * The timeline as a CUE sheet. For each joined track, INDEX 00 (pre-gap) is
 * where it starts coming in and INDEX 01 is where it has the floor to itself,
 * so the gap between the two is the overlap.
 */
export function timelineCueSheet(timeline: MixTimeline, fileName: string, title: string): string {
    const lines = [`TITLE ${cueString(title)}`, `FILE ${cueString(fileName)} WAVE`];
    timeline.tracks.forEach((track, i) => {
        lines.push(`  TRACK ${String(i + 1).padStart(2, "0")} AUDIO`);
        lines.push(`    TITLE ${cueString(track.name || "Untitled")}`);
        if (track.artist) lines.push(`    PERFORMER ${cueString(track.artist)}`);
        const join = timeline.joins[i - 1];
        const clear = track.startMs + (join?.overlapMs ?? 0);
        if (join && cueTime(clear) !== cueTime(track.startMs)) {
            lines.push(`    INDEX 00 ${cueTime(track.startMs)}`);
        }
        lines.push(`    INDEX 01 ${cueTime(clear)}`);
    });
    return `${lines.join("\r\n")}\r\n`;
}

export const TRANSITION_CONTEXT_DEFAULT_SEC = 5;
export const TRANSITION_CONTEXT_MAX_SEC = 30;

/**
 * The slice of the baked file that holds join `number` (1-based: join 1 leads
 * into track 2), with a little of each track alone either side.
 */
export function transitionWindow(
    timeline: MixTimeline,
    number: number,
    contextSec: number = TRANSITION_CONTEXT_DEFAULT_SEC,
): { startMs: number; durationMs: number } | null {
    const join = Number.isInteger(number) ? timeline.joins[number - 1] : undefined;
    if (!join) return null;
    const wanted = Number.isFinite(contextSec) ? contextSec : TRANSITION_CONTEXT_DEFAULT_SEC;
    const contextMs = Math.round(Math.min(TRANSITION_CONTEXT_MAX_SEC, Math.max(0, wanted)) * 1000);
    const startMs = Math.max(0, join.startMs - contextMs);
    const endMs = Math.min(timeline.totalMs, join.startMs + join.overlapMs + contextMs);
    return endMs > startMs ? { startMs, durationMs: endMs - startMs } : null;
}

/** Cut a window out of a finished bake. FLAC, so the audition adds no second lossy pass. */
export function cutAudio(
    inputPath: string,
    window: { startMs: number; durationMs: number },
    outputPath: string,
): Promise<void> {
    const args = [
        "-y",
        "-ss", String(window.startMs / 1000),
        "-t", String(window.durationMs / 1000),
        "-i", inputPath,
        "-vn",
        "-c:a", "flac",
        outputPath,
    ];
    return new Promise((resolve, reject) => {
        const child = spawn(ffmpegBinary(), args, { stdio: ["ignore", "ignore", "pipe"] });
        let stderr = "";
        child.stderr?.on("data", (chunk: Buffer) => {
            stderr = (stderr + chunk.toString("utf8")).slice(-2000);
        });
        child.on("error", reject);
        child.on("close", (code) => {
            if (code === 0) resolve();
            else reject(new Error(`Transition cut failed: ffmpeg exited ${code}: ${stderr.trim()}`));
        });
    });
}
