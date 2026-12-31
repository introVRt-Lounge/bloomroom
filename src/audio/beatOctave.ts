/**
 * A tracker may follow a track at full speed and then count only every other
 * beat, or the reverse: its tempo model allows both. One such grid reads as
 * half the tempo, breaks every beat count and looks like a huge tempo jump.
 *
 * The repair follows DJ software, which keeps tempo inside a range: the faster
 * pulse, unless that is too fast to be one. Only a track that shows both is
 * touched, so a slow track stays slow. Stored and raw beats are not changed.
 */

/** Above this the faster pulse is the doubled one. */
const FASTEST_BPM = 185;
/** Share of slow intervals that shows a fast track was also followed fast. */
const MIN_FAST_SHARE = 0.1;
/** How far an interval may sit from a pulse and still belong to it. */
const NEAR = 0.08;

type Tracked = {
    beats: number[];
    barPositions: number[];
    beatLoudness?: number[];
    beatsPerBar?: number;
    medianBpm?: number | null;
};

function median(values: number[]): number {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[sorted.length >> 1];
}

const near = (gap: number, pulse: number): boolean => Math.abs(gap / pulse - 1) <= NEAR;

/** Beat length to hold the whole track to, or null if it is counted one way. */
function pulse(intervals: number[]): { period: number; thin: boolean } | null {
    const typical = median(intervals);
    const share = (length: number): number => intervals.filter((g) => near(g, length)).length / intervals.length;
    let fast = typical;
    if (share(typical / 2) >= MIN_FAST_SHARE) fast = typical / 2;
    const slowShare = share(fast * 2);
    if (60 / fast > FASTEST_BPM) {
        // Too fast to be the beat: hold the slower one, if the track has it.
        return slowShare >= MIN_FAST_SHARE ? { period: fast * 2, thin: true } : null;
    }
    // Slow intervals in a track at this pulse are beats the tracker skipped.
    return slowShare > 0 ? { period: fast, thin: false } : null;
}

/**
 * Whether a slow reading still has a stretch at double speed after `evenOctave`:
 * too little to move it, enough that half the true tempo cannot be ruled out.
 */
export function tempoInDoubt(beats: number[]): boolean {
    const intervals = beats.slice(1).map((at, i) => at - beats[i]);
    if (intervals.length < 15) return false;
    const fast = median(intervals) / 2;
    return 60 / fast <= FASTEST_BPM && intervals.filter((g) => near(g, fast)).length >= intervals.length / 20;
}

export function evenOctave<T extends Tracked>(track: T): T {
    const { beats, barPositions } = track;
    if (beats.length < 16) return track;
    const intervals = beats.slice(1).map((at, i) => at - beats[i]);
    const held = pulse(intervals);
    if (!held) return track;
    const loud = track.beatLoudness ?? [];

    /** `from` is the tracked beat this one is, or -1 where one was filled in. */
    const out: Array<{ at: number; loud: number; from: number }> = [];
    for (let i = 0; i < beats.length; i += 1) {
        if (held.thin && i > 0 && i + 1 < beats.length) {
            // The middle of two fast intervals that together make one beat.
            const before = beats[i] - out[out.length - 1].at;
            if (near(before, held.period / 2) && near(beats[i + 1] - out[out.length - 1].at, held.period)) continue;
        }
        if (!held.thin && i > 0 && near(beats[i] - beats[i - 1], held.period * 2)) {
            out.push({
                at: Math.round((beats[i] + beats[i - 1]) * 500) / 1000,
                loud: (loud[i] + loud[i - 1]) / 2,
                from: -1,
            });
        }
        out.push({ at: beats[i], loud: loud[i], from: i });
    }
    if (out.length === beats.length && out.every((b, i) => b.from === i)) return track;

    // The tracker's bar positions hold where it was already at this pulse;
    // elsewhere it was counting something else, so the count carries on.
    const trusted = (i: number): boolean =>
        i >= 0 &&
        (i === 0 || near(intervals[i - 1], held.period)) &&
        (i === intervals.length || near(intervals[i], held.period));
    const bar = track.beatsPerBar || 4;
    const positions: number[] = out.map((b) => (trusted(b.from) ? barPositions[b.from] : 0));
    let anchor = positions.findIndex((p) => p > 0);
    if (anchor < 0) {
        anchor = 0;
        positions[0] = barPositions[0];
    }
    for (let i = anchor - 1; i >= 0; i -= 1) positions[i] = ((positions[i + 1] + bar - 2) % bar) + 1;
    for (let i = anchor + 1; i < out.length; i += 1) positions[i] ||= (positions[i - 1] % bar) + 1;

    const times = out.map((b) => b.at);
    return {
        ...track,
        beats: times,
        barPositions: positions,
        ...(track.beatLoudness ? { beatLoudness: out.map((b) => b.loud) } : {}),
        ...(track.medianBpm !== undefined
            ? { medianBpm: Math.round(60000 / median(times.slice(1).map((at, i) => at - times[i]))) / 1000 }
            : {}),
    };
}
