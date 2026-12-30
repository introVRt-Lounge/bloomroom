/**
 * Cue points from music-structure analysis (#256).
 *
 * `scripts/songformer-analyze.py` runs offline, on a host that can afford it,
 * and writes one JAMS file per track (namespace `segment_open`). A bake only
 * reads those files; it never runs a model. The reader takes whichever model
 * wrote the record and reports its name, so another analyser can fill the same
 * cache. A track without a usable record keeps the `cuePoints` search.
 *
 * The models label sections; turning labels into cue points is our rule, and it
 * is the one the operator preferred by ear in #247.
 */

import { readFileSync } from "fs";
import path from "path";
import { TRANSITION_BEATS, fitBeatGrid, type DjTrackReport } from "./djAnalyze";
import { djGridStorePath } from "./djGridStore";

export type TrackSection = { start: number; end: number; label: string };

export type TrackSections = {
    model: string;
    version: string;
    sections: TrackSection[];
};

export function djSectionsDir(): string {
    const configured = (process.env.DJ_SECTIONS_DIR || "").trim();
    return configured || path.join(path.dirname(djGridStorePath()), "dj-sections");
}

/** The record for one JAMS document, or null if it is not for this file. */
export function parseSectionsJams(doc: unknown, stamp: string): TrackSections | null {
    const root = doc as {
        file_metadata?: { identifiers?: { jellyfin_runtime_ticks?: unknown } };
        annotations?: Array<{
            namespace?: string;
            annotation_metadata?: { annotation_tools?: string; version?: string };
            data?: Array<{ time?: number; duration?: number; value?: unknown }>;
        }>;
    } | null;
    // Same staleness rule as beat grids: a different runtime is a different file.
    if (String(root?.file_metadata?.identifiers?.jellyfin_runtime_ticks ?? "") !== stamp) return null;
    const annotation = root?.annotations?.find((a) => a?.namespace === "segment_open");
    const model = annotation?.annotation_metadata?.annotation_tools;
    const version = annotation?.annotation_metadata?.version;
    if (!model || !version || !Array.isArray(annotation?.data)) return null;
    const sections: TrackSection[] = [];
    for (const row of annotation.data) {
        const start = Number(row?.time);
        const end = start + Number(row?.duration);
        if (!Number.isFinite(end) || typeof row.value !== "string") return null;
        sections.push({ start, end, label: row.value });
    }
    sections.sort((a, b) => a.start - b.start);
    return sections.length ? { model, version, sections } : null;
}

export function readSections(itemId: string, stamp: string): TrackSections | null {
    if (!/^[A-Za-z0-9-]+$/.test(itemId)) return null;
    try {
        const text = readFileSync(path.join(djSectionsDir(), `${itemId}.jams`), "utf8");
        return parseSectionsJams(JSON.parse(text), stamp);
    } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
            console.warn(`Ignoring unreadable sections for ${itemId}:`, err instanceof Error ? err.message : err);
        }
        return null;
    }
}

/** Labels that are lead-in rather than the track getting going. */
const LEAD_IN = new Set(["silence", "intro", "end"]);

export type SectionCues = { cueInBeat: number; dropBeat: number; cueOutBeat: number };

/**
 * Enter 32 beats before the first section that is not intro. Leave at the start
 * of the outro, else where a chorus ends, else at the latest section boundary -
 * always inside the playable window, on a downbeat, on a grid the planner
 * will accept (`holds`).
 *
 * Null means the sections offer nothing usable and the caller should fall back.
 */
export function sectionCuePoints(
    report: DjTrackReport,
    sections: TrackSection[],
    opts: {
        minPlayableSec: number;
        maxPlayableSec: number;
        /**
         * The planner's own grid gate, so a section cue is never chosen only to
         * have the track dropped for it. `cueOutBeat` is null when there is no exit.
         */
        holds: (cueInBeat: number, cueOutBeat: number | null) => boolean;
        transitionBeats?: number;
        /** The opener's cue-in is already decided: keep it. */
        fixedCueInBeat?: number;
        /** The closer plays to its end: only the cue-in is wanted. */
        keepOutro?: boolean;
    },
): SectionCues | null {
    const length = opts.transitionBeats ?? TRANSITION_BEATS;
    const downbeats: number[] = [];
    report.barPositions.forEach((position, i) => {
        if (position === 1) downbeats.push(i);
    });
    const body = sections.find((s) => !LEAD_IN.has(s.label));
    if (!body || !downbeats.length) return null;
    const nearest = (sec: number): number =>
        downbeats.reduce((best, beat) =>
            Math.abs(report.beats[beat] - sec) < Math.abs(report.beats[best] - sec) ? beat : best,
        );

    const dropBeat = nearest(body.start);
    let cueInBeat = opts.fixedCueInBeat ?? -1;
    if (cueInBeat < 0) {
        const local = fitBeatGrid(report.beats, { around: dropBeat });
        if (!local) return null;
        cueInBeat = nearest(report.beats[dropBeat] - length * local.periodSec);
    }
    if (opts.keepOutro) {
        return opts.holds(cueInBeat, null) ? { cueInBeat, dropBeat, cueOutBeat: -1 } : null;
    }

    let best: { beat: number; rank: number } | null = null;
    for (let i = 0; i < sections.length; i += 1) {
        const beat = nearest(sections[i].start);
        if (beat <= cueInBeat || beat + length >= report.beats.length) continue;
        const span = report.beats[beat + length] - report.beats[cueInBeat];
        // A missing span (NaN) fails both comparisons, so test for the pass.
        if (!(span >= opts.minPlayableSec && span <= opts.maxPlayableSec)) continue;
        if (!opts.holds(cueInBeat, beat)) continue;
        const afterChorus = i > 0 && sections[i - 1].label === "chorus" && sections[i].label !== "chorus";
        const rank = sections[i].label === "outro" ? 2 : afterChorus ? 1 : 0;
        // Sections are in time order, so an equal rank later on wins.
        if (!best || rank >= best.rank) best = { beat, rank };
    }
    return best ? { cueInBeat, dropBeat, cueOutBeat: best.beat } : null;
}
