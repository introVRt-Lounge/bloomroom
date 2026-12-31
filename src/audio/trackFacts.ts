/**
 * Tempo and key per analysed track, for the Build a mix filters and columns
 * (#270).
 *
 * The tempo is the one the file-tag export computes (#258), not the raw median
 * beat interval. Deriving it means parsing each track's beats, so results are
 * kept and only new or re-analysed rows are computed.
 */

import { fitFileGrid, intervalTempo } from "./analysisExport";
import { camelotCode } from "./camelot";
import { evenOctave } from "./beatOctave";
import { acceptedGridRows, gridStamps } from "./djGridStore";

export type TrackFact = { bpm: number | null; key: string | null; camelot: string | null };

const cache = new Map<string, TrackFact & { analyzedAt: string }>();
const BATCH = 250;
let generation = 0;

/** Changes whenever any fact does, so cached searches know to run again. */
export function factsGeneration(): number {
    return generation;
}

function compute(ids: string[]): void {
    for (const row of acceptedGridRows(ids)) {
        let bpm: number | null = null;
        try {
            const { beats, barPositions: bars } = evenOctave({
                beats: JSON.parse(row.beats) as number[],
                barPositions: JSON.parse(row.barPositions) as number[],
            });
            const tempo = fitFileGrid(beats, bars)?.bpm ?? intervalTempo(beats)?.bpm;
            bpm = tempo ? Math.round(tempo * 10) / 10 : null;
        } catch {
            // A corrupt row is a miss, not a crash.
        }
        const key = camelotCode(row.musicalKey) ? row.musicalKey!.trim() : null;
        cache.set(row.itemId, { bpm, key, camelot: camelotCode(key), analyzedAt: row.analyzedAt });
        generation += 1;
    }
}

function staleIds(): string[] {
    return gridStamps()
        .filter((row) => cache.get(row.itemId)?.analyzedAt !== row.analyzedAt)
        .map((row) => row.itemId);
}

export function trackFacts(): Map<string, TrackFact> {
    const ids = staleIds();
    for (let i = 0; i < ids.length; i += BATCH) compute(ids.slice(i, i + BATCH));
    return cache;
}

/** The same work in slices, so a cold start does not stall every request. */
export async function warmTrackFacts(): Promise<void> {
    const ids = staleIds();
    for (let i = 0; i < ids.length; i += BATCH) {
        compute(ids.slice(i, i + BATCH));
        await new Promise((resolve) => setImmediate(resolve));
    }
}
