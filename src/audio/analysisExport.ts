/**
 * Analysis results as JAMS (https://jams.readthedocs.io), one object per line,
 * so another tool can write them into the music files (#241). Later kinds of
 * analysis, such as section maps (#256), are further annotations in the same
 * object.
 *
 * The beat grid also travels as Serato BeatGrid markers. A file's grid is read
 * from start to end, unlike a mix join, so it is checked against every tracked
 * beat. A track that fails still exports its tempo and key, without beats.
 */

import { fitBeatGrid, GRID_TOLERANCE_MS, MAX_STRETCH } from "./djAnalyze";
import type { StoredGrid } from "./djGridStore";
import { sectionCuePoints, type TrackSections } from "./djSections";

/** Beats per marker, on average, below which the tracker is just being chased. */
const MIN_BEATS_PER_MARKER = 32;
/** Under this share of agreeing beat intervals a tempo is too often wrong to tag. */
const MIN_TEMPO_AGREEMENT = 0.8;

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

/**
 * Tempo without a grid: the mean of the intervals near the median. The median
 * alone lands on madmom's 10 ms reporting steps, about 1 BPM off at dance
 * tempos; the mean averages those out, and gaps fall outside the window.
 */
export function intervalTempo(beats: number[]): { bpm: number; agreement: number } | null {
    const intervals = beats.slice(1).map((at, i) => at - beats[i]);
    if (intervals.length < 8) return null;
    const typical = median(intervals);
    const near = intervals.filter((gap) => Math.abs(gap / typical - 1) <= MAX_STRETCH);
    const agreement = near.length / intervals.length;
    if (!(typical > 0) || agreement < MIN_TEMPO_AGREEMENT) return null;
    return { bpm: (60 * near.length) / near.reduce((sum, gap) => sum + gap, 0), agreement };
}

export type JamsTrack = {
    file_metadata: object;
    annotations: Array<{ namespace: string; [field: string]: unknown }>;
    sandbox: object;
};

/** "G# minor" as JAMS "G#:minor" and as an ID3 TKEY value "G#m". */
export function keyNotations(key: string): { jams: string; tkey: string } | null {
    const match = /^([A-G][b#]?) (major|minor)$/.exec(key.trim());
    if (!match) return null;
    const [, tonic, mode] = match;
    return { jams: `${tonic}:${mode}`, tkey: mode === "minor" ? `${tonic}m` : tonic };
}

/**
 * Where a DJ would mark the track, by the same rule bakes use on its section
 * map (#256): mix in, drop, mix out, each on a downbeat.
 */
export function fileCues(grid: StoredGrid, map: TrackSections): Array<{ label: string; time: number }> {
    const found = sectionCuePoints({ ...grid, key: grid.key }, map.sections, {
        minPlayableSec: 0,
        maxPlayableSec: Infinity,
        holds: () => true,
    });
    if (!found) return [];
    return [
        { label: "mix in", beat: found.cueInBeat },
        { label: "drop", beat: found.dropBeat },
        { label: "mix out", beat: found.cueOutBeat },
    ].map(({ label, beat }) => ({ label, time: grid.beats[beat] }));
}

/** One track as a JAMS object, or null if it has neither a tempo nor a key. */
export function toJams(grid: StoredGrid, filePath: string, map: TrackSections | null = null): JamsTrack | null {
    const fitted = fitFileGrid(grid.beats, grid.barPositions);
    if (!(grid.durationSec > 0)) return null;
    const tempo = fitted ? { bpm: fitted.bpm, agreement: 1 } : intervalTempo(grid.beats);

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
    if (!tempo && !key) return null;
    const cues = map ? fileCues(grid, map) : [];
    const mapMetadata = map && { annotation_tools: map.model, version: map.version, data_source: "program" };

    return {
        file_metadata: {
            duration,
            identifiers: { path: filePath, jellyfin_item_id: grid.itemId },
        },
        annotations: [
            ...(tempo ? [annotation("tempo", whole(tempo.bpm, tempo.agreement))] : []),
            ...(key ? [annotation("key_mode", whole(key.jams), { tkey: key.tkey })] : []),
            ...(fitted
                ? [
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
                  ]
                : []),
            // The section map keeps the name of the model that wrote it.
            ...(map
                ? [
                      {
                          ...annotation(
                              "segment_open",
                              map.sections.map((s) => ({
                                  time: s.start,
                                  duration: s.end - s.start,
                                  value: s.label,
                                  confidence: null,
                              })),
                          ),
                          annotation_metadata: mapMetadata,
                          sandbox: {},
                      },
                  ]
                : []),
            ...(cues.length
                ? [
                      {
                          ...annotation(
                              "tag_open",
                              cues.map((c) => ({ time: c.time, duration: 0, value: c.label, confidence: null })),
                          ),
                          annotation_metadata: mapMetadata,
                          sandbox: { cue_points: true },
                      },
                  ]
                : []),
        ],
        sandbox: {},
    };
}
