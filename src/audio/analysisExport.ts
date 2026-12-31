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
import { tempoInDoubt } from "./beatOctave";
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
 *
 * The first fit puts each marker on a tracked beat. Trackers report beats in
 * steps (20 ms for beat-this), so one such beat can be too noisy an anchor; only
 * then is each marker's time left open and settled afterwards (#326).
 */
export function fitFileGrid(beats: number[], barPositions: number[]): FileGrid | null {
    return anchoredGrid(beats, barPositions) ?? floatingGrid(beats, barPositions);
}

/** A stretch: its marker's time, seconds per beat, and beats covered. */
type Stretch = { position: number; period: number; length: number };

/** The first downbeat and usual beat length of a track whose beat count can be relied on. */
function gridStart(beats: number[], barPositions: number[]): { first: number; typical: number } | null {
    // Serato counts bars from the first marker.
    const first = barPositions.indexOf(1);
    if (first < 0 || beats.length - first < MIN_BEATS_PER_MARKER) return null;
    // A dropped or doubled beat breaks the beat count every marker relies on.
    const intervals = beats.slice(1).map((at, i) => at - beats[i]);
    const typical = median(intervals);
    if (intervals.some((gap) => gap > typical * 1.5 || gap < typical * 0.5)) return null;
    return { first, typical };
}

/** Markers for stretches that are few, near the usual tempo and true to the pickup beats. */
function asMarkers(beats: number[], segments: Stretch[], first: number, typical: number): FileGrid | null {
    const tolerance = GRID_TOLERANCE_MS / 1000;
    if (segments.length > (beats.length - first) / MIN_BEATS_PER_MARKER) return null;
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

function anchoredGrid(beats: number[], barPositions: number[]): FileGrid | null {
    const tolerance = GRID_TOLERANCE_MS / 1000;
    const count = beats.length;
    const found = gridStart(beats, barPositions);
    if (!found) return null;
    const { first, typical } = found;

    const whole = fitBeatGrid(beats);
    if (!whole) return null;
    if (beats.every((at, i) => Math.abs(at - (whole.offsetSec + whole.periodSec * i)) <= tolerance)) {
        const position = Math.max(0, whole.offsetSec + whole.periodSec * first);
        return { markers: [{ position, bpm: whole.bpm }], bpm: whole.bpm };
    }

    const segments: Stretch[] = [];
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

    return asMarkers(beats, segments, first, typical);
}

/** The line `[time of the first, seconds per beat]` closest to two or more beat times. */
function leastSquares(times: number[]): [number, number] {
    const meanIndex = (times.length - 1) / 2;
    const meanTime = times.reduce((sum, at) => sum + at, 0) / times.length;
    let product = 0;
    let square = 0;
    times.forEach((at, i) => {
        product += (i - meanIndex) * (at - meanTime);
        square += (i - meanIndex) * (i - meanIndex);
    });
    const period = product / square;
    return [meanTime - period * meanIndex, period];
}

/** Marker time `p` and beat length `d` still possible for a stretch: a convex polygon. */
type Region = Array<[number, number]>;

/** The part of a region where `a * p + b * d <= c`. */
function clip(region: Region, a: number, b: number, c: number): Region {
    const out: Region = [];
    region.forEach((u, i) => {
        const v = region[(i + 1) % region.length];
        const fu = a * u[0] + b * u[1] - c;
        const fv = a * v[0] + b * v[1] - c;
        if (fu <= 1e-12) out.push(u);
        if ((fu < -1e-12 && fv > 1e-12) || (fu > 1e-12 && fv < -1e-12)) {
            const t = fu / (fu - fv);
            out.push([u[0] + t * (v[0] - u[0]), u[1] + t * (v[1] - u[1])]);
        }
    });
    return out;
}

/**
 * Stretches as long as some line keeps every beat in tolerance, then, from the
 * last backwards, the least-squares line among those that remain.
 */
function floatingGrid(beats: number[], barPositions: number[]): FileGrid | null {
    const found = gridStart(beats, barPositions);
    if (!found) return null;
    const { first, typical } = found;
    const count = beats.length;
    // A hair inside the tolerance, so rounding never lands a beat outside it.
    const limit = GRID_TOLERANCE_MS / 1000 - 1e-6;

    const open: Array<{ start: number; end: number; low: number; high: number; region: Region }> = [];
    let start = first;
    // Serato cannot place a marker before the file starts.
    let low = Math.max(0, beats[first] - limit);
    let high = beats[first] + limit;
    while (start < count - 1) {
        let region: Region = [[low, 0.1], [high, 0.1], [high, 3], [low, 3]];
        let reached: { end: number; region: Region } | null = null;
        for (let i = start; i < count; i += 1) {
            const steps = i - start;
            region = clip(clip(region, 1, steps, beats[i] + limit), -1, -steps, limit - beats[i]);
            if (!region.length) break;
            if (steps && (barPositions[i] === 1 || i === count - 1)) reached = { end: i, region };
        }
        if (!reached) return null;
        open.push({ start, end: reached.end, low, high, region: reached.region });
        const ends = reached.region.map(([p, d]) => p + d * (reached!.end - start));
        low = Math.min(...ends);
        high = Math.max(...ends);
        start = reached.end;
    }

    const segments: Stretch[] = [];
    /** Where the following stretch starts, so where this one has to end. */
    let next: number | null = null;
    for (let k = open.length - 1; k >= 0; k -= 1) {
        const s = open[k];
        const length = s.end - s.start;
        if (next == null) {
            // Not fitBeatGrid: a last stretch can be shorter than it accepts.
            let [position, period] = leastSquares(beats.slice(s.start, s.end + 1));
            const holds =
                position >= s.low &&
                position <= s.high &&
                beats.slice(s.start, s.end + 1).every((at, j) => Math.abs(at - position - period * j) <= limit);
            if (!holds) {
                // Outside what keeps every beat: take the nearest corner of what does.
                const gap = ([p, d]: [number, number]): number => Math.hypot(p - position, (d - period) * length);
                [position, period] = s.region.reduce((a, b) => (gap(b) < gap(a) ? b : a));
            }
            segments.unshift({ position, period, length: count - s.start });
            next = position;
            continue;
        }
        let from = s.low;
        let to = s.high;
        let weighted = 0;
        let weights = 0;
        for (let j = 0; j < length; j += 1) {
            const w = j / length;
            const at = beats[s.start + j];
            from = Math.max(from, (at - limit - next * w) / (1 - w));
            to = Math.min(to, (at + limit - next * w) / (1 - w));
            weighted += (1 - w) * (at - next * w);
            weights += (1 - w) * (1 - w);
        }
        if (from > to + 2e-6) return null;
        const position = Math.min(to, Math.max(from, weighted / weights));
        segments.unshift({ position, period: (next - position) / length, length });
        next = position;
    }
    return asMarkers(beats, segments, first, typical);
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
    // A halved tempo written to a file outlives the mistake: say nothing instead.
    const doubt = tempoInDoubt(grid.beats);
    const fitted = doubt ? null : fitFileGrid(grid.beats, grid.barPositions);
    if (!(grid.durationSec > 0)) return null;
    const tempo = fitted ? { bpm: fitted.bpm, agreement: 1 } : doubt ? null : intervalTempo(grid.beats);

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
