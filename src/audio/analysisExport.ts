/**
 * Analysis results as JAMS (https://jams.readthedocs.io), one object per line,
 * so another tool can write them into the music files (#241). Later kinds of
 * analysis, such as section maps (#256), are further annotations in the same
 * object.
 *
 * The beat grid also travels as Serato BeatGrid markers. A file's grid is read
 * from start to end, unlike a mix join, so it is checked against every tracked
 * beat and a track that fails is not exported at all.
 */

import { fitBeatGrid, GRID_TOLERANCE_MS, MAX_STRETCH } from "./djAnalyze";
import type { StoredGrid } from "./djGridStore";

/** Beats per marker, on average, below which the tracker is just being chased. */
const MIN_BEATS_PER_MARKER = 32;

/** The marker shapes of serato-tools' TrackBeatgrid; the last one is terminal. */
export type SeratoMarker =
    | { position: number; beats_till_next_marker: number }
    | { position: number; bpm: number };

export type FileGrid = {
    markers: SeratoMarker[];
    /** Tempo of the longest stretch. */
    bpm: number;
};

function median(values: number[]): number {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[sorted.length >> 1];
}

/**
 * A constant-tempo grid if one holds for the whole file, else one marker per
 * tempo stretch, on downbeats. Null when neither stays within tolerance of
 * every beat.
 */
export function fitFileGrid(beats: number[], barPositions: number[]): FileGrid | null {
    const tolerance = GRID_TOLERANCE_MS / 1000;
    const count = beats.length;
    // Serato counts bars from the first marker.
    const first = barPositions.indexOf(1);
    if (first < 0 || count - first < MIN_BEATS_PER_MARKER) return null;

    // A dropped or doubled beat breaks the beat count every marker relies on.
    const intervals = beats.slice(1).map((at, i) => at - beats[i]);
    const typical = median(intervals);
    if (intervals.some((gap) => gap > typical * 1.5 || gap < typical * 0.5)) return null;

    const whole = fitBeatGrid(beats);
    if (!whole) return null;
    if (beats.every((at, i) => Math.abs(at - (whole.offsetSec + whole.periodSec * i)) <= tolerance)) {
        const position = Math.max(0, whole.offsetSec + whole.periodSec * first);
        return { markers: [{ position, bpm: whole.bpm }], bpm: whole.bpm };
    }

    /** Segments as [start beat, start time, period, beats covered]. */
    const segments: Array<{ position: number; period: number; length: number }> = [];
    let start = first;
    let position = beats[first];
    for (;;) {
        // Narrow the range of periods that keeps each further beat in tolerance,
        // remembering the last downbeat whose own chord is inside that range.
        let low = -Infinity;
        let high = Infinity;
        let end = -1;
        let i = start + 1;
        for (; i < count; i += 1) {
            const steps = i - start;
            const chord = (beats[i] - position) / steps;
            if (barPositions[i] === 1 && chord >= low && chord <= high) end = i;
            low = Math.max(low, (beats[i] - tolerance - position) / steps);
            high = Math.min(high, (beats[i] + tolerance - position) / steps);
            if (low > high) break;
        }
        if (i === count) {
            // Everything left fits one tempo: least squares through the anchor.
            let product = 0;
            let square = 0;
            for (let j = start + 1; j < count; j += 1) {
                product += (j - start) * (beats[j] - position);
                square += (j - start) * (j - start);
            }
            const period = square ? Math.min(high, Math.max(low, product / square)) : typical;
            segments.push({ position, period, length: count - start });
            break;
        }
        if (end < 0) return null;
        segments.push({ position, period: (beats[end] - position) / (end - start), length: end - start });
        start = end;
        position = beats[end];
    }

    if (segments.length > (count - first) / MIN_BEATS_PER_MARKER) return null;
    if (segments.some((s) => Math.abs(s.period / typical - 1) > MAX_STRETCH)) return null;

    // Beats before the first downbeat are read backwards off the first segment.
    for (let i = 0; i < first; i += 1) {
        const predicted = segments[0].position - segments[0].period * (first - i);
        if (Math.abs(beats[i] - predicted) > tolerance) return null;
    }

    const last = segments[segments.length - 1];
    const longest = segments.reduce((a, b) => (b.length > a.length ? b : a));
    return {
        markers: [
            ...segments.slice(0, -1).map((s) => ({ position: s.position, beats_till_next_marker: s.length })),
            { position: last.position, bpm: 60 / last.period },
        ],
        bpm: 60 / longest.period,
    };
}

/** "G# minor" as JAMS "G#:minor" and as an ID3 TKEY value "G#m". */
export function keyNotations(key: string): { jams: string; tkey: string } | null {
    const match = /^([A-G][b#]?) (major|minor)$/.exec(key.trim());
    if (!match) return null;
    const [, tonic, mode] = match;
    return { jams: `${tonic}:${mode}`, tkey: mode === "minor" ? `${tonic}m` : tonic };
}

/** One track as a JAMS object, or null if its grid is not fit to be written. */
export function toJams(grid: StoredGrid, filePath: string): object | null {
    const fitted = fitFileGrid(grid.beats, grid.barPositions);
    if (!fitted || !(grid.durationSec > 0)) return null;

    const duration = grid.durationSec;
    const annotation = (namespace: string, data: object[], sandbox: object = {}) => ({
        namespace,
        annotation_metadata: {
            annotation_tools: grid.analyzerVersion,
            version: grid.analyzerVersion,
            data_source: "program",
        },
        data,
        sandbox: { analyzed_at: grid.analyzedAt, ...sandbox },
        time: 0,
        duration,
    });
    const whole = (value: unknown, confidence: number | null = null) => [
        { time: 0, duration, value, confidence },
    ];
    const key = keyNotations(grid.key);

    return {
        file_metadata: {
            duration,
            identifiers: { path: filePath, jellyfin_item_id: grid.itemId },
        },
        annotations: [
            // JAMS requires a number here; the grid it comes from passed the check.
            annotation("tempo", whole(fitted.bpm, 1)),
            ...(key ? [annotation("key_mode", whole(key.jams), { tkey: key.tkey })] : []),
            annotation(
                "beat",
                grid.beats.map((time, i) => ({
                    time,
                    duration: 0,
                    value: grid.barPositions[i],
                    confidence: null,
                })),
                { serato_beatgrid: { markers: fitted.markers } },
            ),
        ],
        sandbox: {},
    };
}
