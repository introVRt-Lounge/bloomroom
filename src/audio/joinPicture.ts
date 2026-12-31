/**
 * One join as data to draw (#331): what each track sounds like, what the mixer
 * does to it, and where its beats and sections fall, all on the audition's own
 * clock.
 *
 * Waveforms come from the render that made the audio (after cue, gain, stretch
 * and pitch), and the envelopes from the functions the filter graph is built
 * from. No drawing here, so the video bake can use the same data later.
 *
 * Types and arithmetic only: the browser imports the types.
 */

import {
    ECHO_DECAY,
    bassGainAt,
    bassWindowSec,
    fadeInGain,
    stretchedMs,
    TAP_RATE,
    type DjInput,
    type DjMixPlan,
} from "./crossfade";
import type { PreviewSection, SetPreview } from "./setPreview";

/** 50 points a second. */
const SAMPLES_PER_PIXEL = 441;
const BANDS = 3;

/**
 * BBC audiowaveform's JSON format, version 2, which peaks.js and wavesurfer.js
 * also read. Its channels here are the low, mid and high bands.
 */
export type Waveform = {
    version: 2;
    channels: number;
    sample_rate: number;
    samples_per_pixel: number;
    bits: 8;
    length: number;
    /** Min then max, per channel, per point. */
    data: number[];
};

/** Interleaved s16le, one channel per band, to peaks. */
export function waveformFromPcm(pcm: Buffer): Waveform {
    const frames = Math.floor(pcm.length / (2 * BANDS));
    const length = Math.ceil(frames / SAMPLES_PER_PIXEL);
    const data: number[] = [];
    for (let point = 0; point < length; point += 1) {
        const end = Math.min(frames, (point + 1) * SAMPLES_PER_PIXEL);
        for (let band = 0; band < BANDS; band += 1) {
            let min = 0;
            let max = 0;
            for (let frame = point * SAMPLES_PER_PIXEL; frame < end; frame += 1) {
                const value = pcm.readInt16LE((frame * BANDS + band) * 2);
                if (value < min) min = value;
                if (value > max) max = value;
            }
            data.push(min >> 8, max >> 8);
        }
    }
    return {
        version: 2,
        channels: BANDS,
        sample_rate: TAP_RATE,
        samples_per_pixel: SAMPLES_PER_PIXEL,
        bits: 8,
        length,
        data,
    };
}

export type PictureDeck = {
    name: string | null;
    artist: string | null;
    /** Where this track starts and how long it plays, on the audition's clock. */
    offsetMs: number;
    lengthMs: number;
    bpm: number | null;
    tempoRatio: number;
    keyShift: number;
    camelot: string | null;
    gainDb: number;
    /** Starts at `offsetMs`, before the fade and bass swap. */
    waveform: Waveform;
    /** The mixer's gain at each waveform point, 0 to 1: mids and highs, then lows. */
    level: number[];
    bass: number[];
    /** On the audition's clock. */
    beatsMs: number[];
    downbeatsMs: number[];
    sections: PreviewSection[];
};

export type JoinPicture = {
    durationMs: number;
    overlap: { startMs: number; endMs: number };
    /** Where the low end changes hands; null without a bass swap. */
    bassSwapMs: number | null;
    /** Outgoing, then incoming. */
    decks: PictureDeck[];
};

type Beats = { beats: number[]; barPositions: number[] } | null;

/**
 * Where a source time is heard, in milliseconds from the track's start: once,
 * or again in a looped bar or an echo.
 */
function heardAt(input: DjInput, sec: number): number[] {
    const ratio = input.tempoRatio || 1;
    const own = sec * 1000 - input.startMs;
    if (own < 0 || own > input.durationMs) return [];
    const head = input.head;
    const lead = head ? head.sec * head.times * 1000 : 0;
    const times = [lead + own];
    if (head && own < head.sec * 1000) {
        for (let n = 0; n < head.times; n += 1) times.push(n * head.sec * 1000 + own);
    }
    const tail = input.tail;
    if (tail && own >= input.durationMs - tail.sec * 1000) {
        for (let n = 1; n <= tail.times; n += 1) times.push(lead + own + n * tail.sec * 1000);
    }
    return times.sort((a, b) => a - b).map((ms) => ms / ratio);
}

export function joinPicture(opts: {
    /** The plan `joinWindow` made and the render played. */
    window: DjMixPlan;
    bassSwap: boolean;
    waveforms: Waveform[];
    preview: SetPreview;
    index: number;
    /** Beat grids of the preview's tracks, in its order. */
    reports: Beats[];
}): JoinPicture {
    const { window, preview, index } = opts;
    const overlapMs = window.overlapsMs[0];
    const overlapStartMs = stretchedMs(window.inputs[0]) - overlapMs;
    /** The set's clock at the audition's zero: both put the incoming track at the overlap's start. */
    const zeroMs = preview.joins[index].startMs - overlapStartMs;

    const decks = window.inputs.map((input, i): PictureDeck => {
        const track = preview.tracks[index + i];
        const offsetMs = i === 0 ? 0 : overlapStartMs;
        const lengthMs = stretchedMs(input);
        const waveform = opts.waveforms[i];
        const stepMs = (waveform.samples_per_pixel / waveform.sample_rate) * 1000;
        const lows = bassWindowSec(window.inputs, window.overlapsMs, i);

        const level: number[] = [];
        const bass: number[] = [];
        for (let point = 0; point < waveform.length; point += 1) {
            const own = (point + 0.5) * stepMs;
            // An echo or a cut has no fader move: the echoes decay, the next track is just in.
            const echoAt = i === 0 && input.tail?.kind === "echo" ? own - (lengthMs - overlapMs) : -1;
            const faded = (i === 0 ? input.hardOut : input.hardIn)
                ? echoAt < 0
                    ? 1
                    : ECHO_DECAY ** Math.floor(echoAt / (overlapMs / input.tail!.times))
                : i === 0
                  ? fadeInGain((lengthMs - own) / overlapMs)
                  : fadeInGain(own / overlapMs);
            level.push(Math.round(faded * 1000) / 1000);
            bass.push(opts.bassSwap ? Math.round(bassGainAt(lows, own / 1000) * 1000) / 1000 : level[point]);
        }

        const beatsMs: number[] = [];
        const downbeatsMs: number[] = [];
        const grid = opts.reports[index + i];
        grid?.beats.forEach((sec, beat) => {
            for (const own of heardAt(input, sec)) {
                const at = Math.round(offsetMs + own);
                beatsMs.push(at);
                if (grid.barPositions[beat] === 1) downbeatsMs.push(at);
            }
        });

        const sections = track.sections
            .map((s) => ({
                label: s.label,
                startMs: Math.max(offsetMs, s.startMs - zeroMs),
                endMs: Math.min(offsetMs + lengthMs, s.endMs - zeroMs),
            }))
            .filter((s) => s.endMs > s.startMs);

        return {
            name: track.name,
            artist: track.artist,
            offsetMs,
            lengthMs,
            bpm: i === 0 ? preview.joins[index].fromBpm : preview.joins[index].toBpm,
            tempoRatio: input.tempoRatio,
            keyShift: input.keyShift ?? 0,
            camelot: track.camelot,
            gainDb: input.gainDb,
            waveform,
            level,
            bass,
            beatsMs,
            downbeatsMs,
            sections,
        };
    });

    return {
        durationMs: window.totalMs,
        overlap: { startMs: overlapStartMs, endMs: overlapStartMs + overlapMs },
        bassSwapMs: opts.bassSwap && !window.inputs[1].hardIn ? overlapStartMs + Math.round(overlapMs / 2) : null,
        decks,
    };
}
