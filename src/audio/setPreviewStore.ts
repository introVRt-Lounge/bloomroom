/** Everything stored about a track that the set preview plans with. */

import { readGrid, readMeasurement, sourceStamp } from "./djGridStore";
import { readSections } from "./djSections";
import type { PreviewInput } from "./setPreview";

export function previewInput(track: {
    itemId: string;
    name: string | null;
    artist: string | null;
    albumId?: string | null;
    runtimeTicks?: number | null;
}): PreviewInput {
    const stamp = sourceStamp(track);
    const grid = readGrid(track.itemId, stamp);
    const measured = readMeasurement(track.itemId, stamp);
    return {
        itemId: track.itemId,
        name: track.name,
        artist: track.artist,
        albumId: track.albumId ?? null,
        runtimeTicks: track.runtimeTicks ?? null,
        report: grid ? { ...grid, sections: readSections(track.itemId, stamp) } : null,
        loudnessLufs: measured?.integratedLufs ?? null,
        headSilenceMs: measured?.headSilenceMs ?? null,
        tailSilenceMs: measured?.tailSilenceMs ?? null,
    };
}
