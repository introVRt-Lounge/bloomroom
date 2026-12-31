/**
 * Beat, tempo and key analysis for DJ joins (#201).
 *
 * The analysis itself is not ours: madmom's RNN + DBN downbeat tracker and
 * librosa run behind a LAN service (`scripts/dj-analyze-server.py`), the same
 * shape as the lumibake visual baker. An in-house autocorrelation search read
 * two tracks 2.1 BPM apart as identical, which puts the kicks over 200 ms apart
 * by the end of a transition.
 *
 * What lives here is the arithmetic on top: fitting a uniform grid to the
 * tracked beats, choosing phrase-aligned cue points, and deciding the stretch
 * that makes two tracks share a tempo.
 */

import { readFile } from "fs/promises";
import path from "path";

/** Dance music is 4/4; a phrase is four bars. */
export const PHRASE_BARS = 4;
/** One phrase, the transition length measured in real DJ mixes (arXiv:2008.10267). */
export const TRANSITION_BEATS = 32;
/** Stretch past this and the track changes character. */
export const MAX_STRETCH = 0.08;
/**
 * Beats this far from the fitted grid mean the tracker is following something
 * loose, which drifts against a steady track even when both "track fine".
 */
export const GRID_TOLERANCE_MS = 25;
/** Beats either side of a cue point used to fit the grid locally. */
export const FIT_SPAN_BEATS = 96;

/**
 * Analysers whose grids are served, newest default first. A stored grid is
 * labelled with the one that made it, and the label is written into files as
 * provenance, so it has to be the analyser's own word and not ours (#265).
 */
export const ACCEPTED_ANALYZERS = [
    "madmom-dbn-downbeat+madmom-cnnkey/1",
    "beat-this-dbn+madmom-cnnkey/1",
    // Same beat grids with the weaker librosa key (#277): still served, and
    // replaced key by key.
    "madmom-dbn-downbeat+librosa/1",
    "beat-this-dbn+librosa/1",
];

export type DjTrackReport = {
    /** Which analyser made this, as one of ACCEPTED_ANALYZERS. */
    analyzerVersion?: string;
    /** Beat times in seconds, on madmom's 10 ms reporting grid. */
    beats: number[];
    /** Position of each beat in its bar, 1 being the downbeat. */
    barPositions: number[];
    beatsPerBar: number;
    medianBpm: number | null;
    key: string;
    /** Per-beat loudness, normalised to the track's loud sections. */
    beatLoudness: number[];
    durationSec: number;
};

export type BeatGrid = {
    offsetSec: number;
    periodSec: number;
    bpm: number;
    /** How far the tracked beats sit from this uniform grid. */
    residualRmsMs: number;
    residualMaxMs: number;
    fitBeats: number;
};

/**
 * Least-squares fit of beat index to time. madmom reports on a 10 ms grid, so
 * raw intervals alternate around the true period and a median cannot tell two
 * close tempos apart; the fit recovers the period to a fraction of a
 * millisecond, and a uniform grid is what a deck plays anyway.
 */
export function fitBeatGrid(
    beats: number[],
    /** `from`/`to` (exclusive) fit exactly that run; `around` fits either side of a beat. */
    opts: { around?: number; span?: number; from?: number; to?: number; min?: number } = {},
): BeatGrid | null {
    let from = Math.max(0, Math.round(opts.from ?? 0));
    let to = Math.min(beats.length, Math.round(opts.to ?? beats.length));
    if (opts.around != null) {
        const span = opts.span ?? FIT_SPAN_BEATS;
        const low = Math.max(0, Math.round(opts.around) - span);
        const high = Math.min(beats.length, Math.round(opts.around) + span);
        if (high - low >= 16) {
            from = low;
            to = high;
        }
    }
    const count = to - from;
    if (count < (opts.min ?? 8)) return null;
    let sumIndex = 0;
    let sumTime = 0;
    for (let i = from; i < to; i += 1) {
        sumIndex += i;
        sumTime += beats[i];
    }
    const meanIndex = sumIndex / count;
    const meanTime = sumTime / count;
    let covariance = 0;
    let variance = 0;
    for (let i = from; i < to; i += 1) {
        covariance += (i - meanIndex) * (beats[i] - meanTime);
        variance += (i - meanIndex) * (i - meanIndex);
    }
    if (!(variance > 0)) return null;
    const periodSec = covariance / variance;
    if (!(periodSec > 0)) return null;
    const offsetSec = meanTime - periodSec * meanIndex;
    let squared = 0;
    let worst = 0;
    for (let i = from; i < to; i += 1) {
        const error = Math.abs(beats[i] - (offsetSec + periodSec * i));
        squared += error * error;
        worst = Math.max(worst, error);
    }
    return {
        offsetSec,
        periodSec,
        bpm: 60 / periodSec,
        residualRmsMs: Math.sqrt(squared / count) * 1000,
        residualMaxMs: worst * 1000,
        fitBeats: count,
    };
}

export function gridTimeSec(grid: BeatGrid, beatIndex: number): number {
    return grid.offsetSec + grid.periodSec * beatIndex;
}

/** A beat interval this far from its neighbours' is a skipped or doubled beat. */
const BEAT_BREAK = 0.2;
/** A grid fitted on a join alone must run at the track's own tempo, within this. */
const JOIN_TEMPO_TOLERANCE = 0.03;

function medianInterval(beats: number[], from: number, to: number): number {
    const gaps: number[] = [];
    for (let i = Math.max(1, from); i < Math.min(to, beats.length); i += 1) gaps.push(beats[i] - beats[i - 1]);
    gaps.sort((a, b) => a - b);
    return gaps[Math.floor(gaps.length / 2)] ?? 0;
}

/** Furthest any beat of the join sits from the grid, in milliseconds. */
function joinErrorMs(grid: BeatGrid, beats: number[], start: number, length: number): number {
    let worst = 0;
    for (let i = start; i <= start + length && i < beats.length; i += 1) {
        worst = Math.max(worst, Math.abs(beats[i] - gridTimeSec(grid, i)) * 1000);
    }
    return worst;
}

/**
 * The grid of the join that starts at `start`, fitted on the evenly spaced
 * beats around it within `from`..`to` (exclusive). Beats are numbered by count,
 * so one skipped or doubled beat shifts every number after it, and a fit that
 * crosses it fails a join that is itself steady (#376).
 */
export function joinGrid(
    beats: number[],
    start: number,
    lengthBeats = TRANSITION_BEATS,
    from = start - FIT_SPAN_BEATS,
    to = start + FIT_SPAN_BEATS,
): BeatGrid | null {
    const low = Math.max(0, from);
    const high = Math.min(beats.length, to);
    const period = medianInterval(beats, start + 1, start + lengthBeats + 1);
    if (!(period > 0)) return fitBeatGrid(beats, { from: low, to: high });
    const even = (i: number) => Math.abs(beats[i] - beats[i - 1] - period) <= BEAT_BREAK * period;
    let first = Math.max(low, start);
    while (first > low && even(first)) first -= 1;
    let end = Math.min(high, start + lengthBeats + 1);
    while (end < high && even(end)) end += 1;
    const wide = fitBeatGrid(beats, { from: first, to: end });
    // The planner's gate reads the whole fit's residual, so a wide fit has to hold as a whole too.
    if (wide && wide.residualRmsMs <= GRID_TOLERANCE_MS && joinErrorMs(wide, beats, start, lengthBeats) <= GRID_TOLERANCE_MS) {
        return wide;
    }
    // The tempo moves somewhere in that run: the join only needs its own beats.
    // A single bar is five beats, which is enough to place a bar loop.
    const narrow = fitBeatGrid(beats, {
        from: start,
        to: Math.min(high, start + lengthBeats + 1),
        min: Math.min(8, lengthBeats + 1),
    });
    const usual = medianInterval(beats, 1, beats.length);
    if (
        narrow &&
        joinErrorMs(narrow, beats, start, lengthBeats) <= GRID_TOLERANCE_MS &&
        Math.abs(narrow.periodSec - usual) <= JOIN_TEMPO_TOLERANCE * usual
    ) {
        return narrow;
    }
    return fitBeatGrid(beats, { from: low, to: high });
}

/** Downbeats that begin a phrase, as beat indexes. */
export function phraseStarts(report: DjTrackReport, phraseBars = PHRASE_BARS): number[] {
    const downbeats: number[] = [];
    for (let i = 0; i < report.barPositions.length; i += 1) {
        if (report.barPositions[i] === 1) downbeats.push(i);
    }
    return downbeats.filter((_, i) => i % phraseBars === 0);
}

/**
 * Does the tracked grid follow its fitted line here? Measured against the fit
 * rather than neighbouring intervals, so 10 ms reporting noise does not read as
 * wobble while a genuinely loose intro does.
 */
export function gridSteady(
    report: DjTrackReport,
    startBeat: number,
    lengthBeats = TRANSITION_BEATS,
): boolean {
    if (startBeat < 0 || startBeat + lengthBeats >= report.beats.length) return false;
    const grid = joinGrid(report.beats, startBeat, lengthBeats);
    return grid != null && joinErrorMs(grid, report.beats, startBeat, lengthBeats) <= GRID_TOLERANCE_MS;
}

export type DjCuePoints = {
    /** Beat index where the track enters the mix. */
    cueInBeat: number;
    /** Beat where the fade-in completes: the first section that stands alone. */
    dropBeat: number;
    /** Beat index where the transition out begins. */
    cueOutBeat: number;
    /** True when both ends came from a solid phrase rather than a fallback. */
    found: boolean;
};

/**
 * Enter one phrase before the first section that holds up on its own. Leave on
 * the last phrase boundary that still has core either side of it, else on the
 * last steady one; either way, not before the window is worth playing.
 */
export function cuePoints(
    report: DjTrackReport,
    opts: {
        keepIntro?: boolean;
        keepOutro?: boolean;
        transitionBeats?: number;
        minLoud?: number;
        /** Longest a cue-in to cue-out span may run, in seconds (#242). */
        maxPlayableSec?: number;
        /** An exit that leaves a shorter window is taken only when there is no other. */
        minPlayableSec?: number;
    } = {},
): DjCuePoints {
    const transitionBeats = opts.transitionBeats ?? TRANSITION_BEATS;
    const minLoud = opts.minLoud ?? 0.6;
    const beats = report.beats.length;
    const starts = phraseStarts(report).filter((b) => b + transitionBeats < beats);

    const solid = (start: number): boolean => {
        if (start < 0 || start + transitionBeats > report.beatLoudness.length) return false;
        let loudBeats = 0;
        for (let i = start; i < start + transitionBeats; i += 1) {
            if (report.beatLoudness[i] >= minLoud) loudBeats += 1;
        }
        return loudBeats / transitionBeats >= 0.9 && gridSteady(report, start, transitionBeats);
    };

    const steady = (start: number): boolean => gridSteady(report, start, transitionBeats);
    const dropBeat = starts.find(solid) ?? starts.find(steady) ?? starts[0] ?? 0;
    let cueInBeat = dropBeat;
    let foundIn = starts.some(solid);
    if (opts.keepIntro) {
        cueInBeat = starts.find((b) => gridSteady(report, b, transitionBeats)) ?? starts[0] ?? 0;
    } else {
        // Enter one phrase early so the fade completes as the drop lands. That
        // phrase is usually the drums-only intro, so it only has to sit on a
        // steady grid - requiring it to stand on its own would defeat the point.
        const earlier = starts.filter(
            (b) => b <= Math.max(0, dropBeat - transitionBeats) && gridSteady(report, b, transitionBeats),
        );
        if (earlier.length) cueInBeat = earlier[earlier.length - 1];
    }

    // A candidate past the cap is not a later option to fall back to - it is
    // not an option at all, so it is filtered out before either the fallback
    // or the search sees it. Without this a track whose only solid phrases
    // sit far from its own intro (#242: Orbital's "Belfast", cued out at 483 s
    // of a 489 s track) plays nearly whole, long after its grid has drifted.
    //
    // The actual exit time a caller computes runs transitionBeats past this
    // cue point (the join itself), so the cap has to leave room for that tail
    // or the real span still overshoots it.
    // Cue-in to the end of the exit join. An opener plays from the top of the
    // file, so its intro counts too.
    const windowSec = (b: number): number =>
        report.beats[Math.min(b + transitionBeats, beats - 1)] - (opts.keepIntro ? 0 : report.beats[cueInBeat]);
    const cappedStarts =
        opts.maxPlayableSec != null
            ? starts.filter((b) => b <= cueInBeat || windowSec(b) <= opts.maxPlayableSec!)
            : starts;
    const exits = cappedStarts.filter((b) => b > cueInBeat && steady(b));
    const longEnough = exits.filter((b) => windowSec(b) >= (opts.minPlayableSec ?? 0));
    const core = [...longEnough].reverse().find((b) => solid(b) && solid(b - transitionBeats));
    const chosen = core ?? longEnough[longEnough.length - 1] ?? exits[exits.length - 1];
    const cueOutBeat =
        chosen ?? (cappedStarts.length ? cappedStarts[cappedStarts.length - 1] : (starts[starts.length - 1] ?? 0));
    const foundOut = chosen != null;
    return {
        cueInBeat,
        dropBeat,
        cueOutBeat,
        found: foundIn && (foundOut || Boolean(opts.keepOutro)),
    };
}

/** Camelot wheel position; adjacent numbers mix, opposite sides clash. */
const CAMELOT: Record<string, number> = {
    "G# minor": 1, "B major": 1, "D# minor": 2, "F# major": 2, "A# minor": 3, "C# major": 3,
    "F minor": 4, "G# major": 4, "C minor": 5, "D# major": 5, "G minor": 6, "A# major": 6,
    "D minor": 7, "F major": 7, "A minor": 8, "C major": 8, "E minor": 9, "G major": 9,
    "B minor": 10, "D major": 10, "F# minor": 11, "A major": 11, "C# minor": 12, "E major": 12,
};

export function camelotOf(key: string | null | undefined): number | null {
    if (!key) return null;
    return CAMELOT[key.trim()] ?? null;
}

/** Same position or one step around the wheel: what a DJ treats as mixable. */
export function keysCompatible(a: string | null | undefined, b: string | null | undefined): boolean {
    const left = camelotOf(a);
    const right = camelotOf(b);
    if (left == null || right == null) return false;
    if (left === right) return true;
    const distance = Math.min((left - right + 12) % 12, (right - left + 12) % 12);
    return distance === 1;
}

/**
 * Factor to play the incoming track at so its period matches the outgoing one.
 * Half and double time read the same grid, so a track at half tempo needs no
 * stretch at all.
 */
export function stretchRate(targetPeriodSec: number, incomingPeriodSec: number, maxShift = MAX_STRETCH): number {
    if (!(targetPeriodSec > 0) || !(incomingPeriodSec > 0)) return 1;
    let best = 1;
    let bestDistance: number | null = null;
    for (const candidate of [targetPeriodSec, targetPeriodSec * 2, targetPeriodSec / 2]) {
        const rate = incomingPeriodSec / candidate;
        const distance = Math.abs(rate - 1);
        if (distance <= maxShift && (bestDistance == null || distance < bestDistance)) {
            best = rate;
            bestDistance = distance;
        }
    }
    return Math.round(best * 100000) / 100000;
}

export function djAnalyzerUrls(): string[] {
    const ring = (process.env.DJ_ANALYZE_URLS || "")
        .split(",")
        .map((item) => item.trim().replace(/\/$/, ""))
        .filter(Boolean);
    if (ring.length) return ring;
    const single = (process.env.DJ_ANALYZE_URL || "").trim().replace(/\/$/, "");
    return single ? [single] : [];
}

export function djAnalyzerConfigured(): boolean {
    return djAnalyzerUrls().length > 0;
}

export function parseDjReport(payload: unknown): DjTrackReport | null {
    if (!payload || typeof payload !== "object") return null;
    const row = payload as Record<string, unknown>;
    const beats = Array.isArray(row.beats) ? row.beats.map(Number) : [];
    const barPositions = Array.isArray(row.barPositions) ? row.barPositions.map(Number) : [];
    const beatLoudness = Array.isArray(row.beatLoudness) ? row.beatLoudness.map(Number) : [];
    if (beats.length < 8 || barPositions.length !== beats.length) return null;
    if (beats.some((value) => !Number.isFinite(value))) return null;
    // An analyser nobody has vetted is refused rather than stored under a
    // name it did not give.
    const analyzerVersion = typeof row.analyzer === "string" ? `${row.analyzer}/1` : "madmom-dbn-downbeat+librosa/1";
    if (!ACCEPTED_ANALYZERS.includes(analyzerVersion)) return null;
    return {
        analyzerVersion,
        beats,
        barPositions,
        beatsPerBar: Number(row.beatsPerBar) || 4,
        medianBpm: Number.isFinite(Number(row.medianBpm)) ? Number(row.medianBpm) : null,
        key: typeof row.key === "string" ? row.key : "",
        beatLoudness: beatLoudness.length === beats.length ? beatLoudness : beats.map(() => 1),
        durationSec: Number(row.durationSec) || 0,
    };
}

async function analyzeAt(base: string, filePath: string): Promise<DjTrackReport | null> {
    const token = (process.env.DJ_ANALYZE_TOKEN || "").trim();
    const bytes = await readFile(filePath);
    const form = new FormData();
    form.append("audio", new Blob([bytes]), path.basename(filePath));
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetch(`${base}/analyze`, { method: "POST", headers, body: form });
    if (!response.ok) {
        const detail = await response.text().catch(() => "");
        throw new Error(`DJ analyser failed (${response.status})${detail ? `: ${detail.slice(0, 200)}` : ""}`);
    }
    return parseDjReport(await response.json());
}

async function analyzerHealthy(base: string): Promise<boolean> {
    try {
        const response = await fetch(`${base}/healthz`, { signal: AbortSignal.timeout(2000) });
        return response.ok;
    } catch {
        return false;
    }
}

/** Ask the ring for one track's grid, key and per-beat loudness. */
/**
 * Per-host concurrency. Measured on a 12-core host, two at a time moved
 * throughput from 9.0 to 8.3 seconds of wall clock per minute of audio - the
 * RNN already spreads across the cores, so a second job mostly just shares
 * them. The lever that matters is more hosts in the ring, not more threads on
 * one; this stays at two because it hides upload and decode time for free.
 */
const DEFAULT_PER_HOST = 2;
/**
 * Ceiling on in-flight analyses.
 *
 * 12 was right when the ring was one or two CPU analysers at ~100 s a track:
 * past that you were only queueing work behind a saturated host. A GPU ring
 * answers in ~2 s, so twelve hosts hit this ceiling with one request each and
 * the limit became the thing holding the ring back rather than protecting it.
 *
 * Still bounded, because every in-flight analysis also holds a downloaded track
 * in memory on this side; unbounded concurrency would trade an idle GPU for an
 * OOM. Set `DJ_ANALYZE_CONCURRENCY` to tune per deployment.
 */
const MAX_CONCURRENCY = 48;

export function analyzeConcurrency(hostCount: number): number {
    const configured = parseInt(process.env.DJ_ANALYZE_CONCURRENCY || "", 10);
    if (Number.isFinite(configured) && configured > 0) return Math.min(MAX_CONCURRENCY, configured);
    return Math.min(MAX_CONCURRENCY, Math.max(1, hostCount) * DEFAULT_PER_HOST);
}

/** Endpoints that answered /healthz, in ring order. */
export async function healthyAnalyzers(urls = djAnalyzerUrls()): Promise<string[]> {
    const checked = await Promise.all(
        urls.map(async (base) => ((await analyzerHealthy(base)) ? base : null)),
    );
    return checked.filter((base): base is string => base != null);
}

/** Ask the ring for one track's grid, key and per-beat loudness. */
export async function analyzeTrackDj(filePath: string): Promise<DjTrackReport> {
    const urls = djAnalyzerUrls();
    if (!urls.length) throw new Error("DJ analyser is not configured");
    const errors: string[] = [];
    for (const base of urls) {
        if (!(await analyzerHealthy(base))) {
            errors.push(`${base}: unhealthy`);
            continue;
        }
        try {
            const report = await analyzeAt(base, filePath);
            if (report) return report;
            errors.push(`${base}: unusable report`);
        } catch (err) {
            errors.push(`${base}: ${err instanceof Error ? err.message : String(err)}`);
        }
    }
    throw new Error(`DJ analyser ring failed: ${errors.join("; ")}`);
}

/**
 * Analyse a whole set at once, spread across the ring and several at a time.
 * A twenty track mix is two hours of audio; run serially against one host that
 * is roughly twenty minutes before the bake even starts.
 *
 * Work is pulled off a shared queue rather than dealt out in advance, so a slow
 * host simply takes fewer tracks instead of holding up the set. A track whose
 * analysis fails everywhere comes back null and the bake carries on without it.
 */
export async function analyzeTracksDj(
    filePaths: string[],
    opts: { onDone?: (completed: number, total: number) => void } = {},
): Promise<Array<DjTrackReport | null>> {
    const hosts = await healthyAnalyzers();
    if (!hosts.length) throw new Error("DJ analyser is not configured");

    const results: Array<DjTrackReport | null> = new Array(filePaths.length).fill(null);
    const concurrency = Math.min(analyzeConcurrency(hosts.length), filePaths.length);
    let next = 0;
    let completed = 0;

    const worker = async (slot: number): Promise<void> => {
        while (true) {
            const index = next;
            next += 1;
            if (index >= filePaths.length) return;
            // Start each worker on its own host so the ring fills evenly.
            for (let attempt = 0; attempt < hosts.length; attempt += 1) {
                const base = hosts[(slot + index + attempt) % hosts.length];
                try {
                    const report = await analyzeAt(base, filePaths[index]);
                    if (report) {
                        results[index] = report;
                        break;
                    }
                } catch (err) {
                    const detail = err instanceof Error ? err.message : String(err);
                    console.warn(`DJ analysis failed on ${base} for track ${index + 1}: ${detail}`);
                }
            }
            completed += 1;
            opts.onDone?.(completed, filePaths.length);
        }
    };

    await Promise.all(Array.from({ length: Math.max(1, concurrency) }, (_, slot) => worker(slot)));
    return results;
}
